mod cues;

use crate::{provenance, query};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, Rows, params};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::hash::{DefaultHasher, Hash, Hasher};

const MIN_SESSIONS: usize = 3;
const RULE_VERSION: u8 = 1;

// Keep prompt text out of continuation requests and persisted feedback.
fn identifier(value: impl Hash) -> String {
    let mut hash = DefaultHasher::new();
    value.hash(&mut hash);
    format!("{:016x}", hash.finish())
}

pub(super) struct Example {
    pub at: usize,
    pub start: usize,
    pub end: usize,
}

pub(super) type Examples = HashMap<String, Vec<Example>>;

#[derive(Default)]
pub(super) struct Analysis {
    pub groups: Vec<Group>,
    pub examples: Examples,
}

#[derive(Hash)]
struct Source {
    revision: String,
    authored: bool,
}

#[derive(Default)]
pub(super) struct Group {
    key: String,
    version: String,
    name: String,
    occurrences: usize,
    sources: BTreeMap<String, Source>,
    independent: usize,
    reason: &'static str,
}

impl Group {
    fn check(&mut self, db: &Connection) -> Result<()> {
        self.version = identifier((RULE_VERSION, &self.key, &self.sources));
        self.independent = self.sources.values().filter(|s| s.authored).count();
        if !self.reason.is_empty() {
            return Ok(());
        }
        if self.independent < MIN_SESSIONS {
            self.reason = "Fewer than three sessions independently gave this instruction.";
            return Ok(());
        }
        // A filter selects evidence, but cannot hide a later withdrawal.
        let mut all = db.prepare_cached("SELECT text FROM messages WHERE key=? AND role='user'")?;
        for key in self.sources.keys() {
            let mut turns = all.query([key])?;
            while let Some(turn) = turns.next()? {
                if cues::conflicts(&self.name, turn.get_ref(0)?.as_str()?) {
                    self.reason = "The sessions contain conflicting instructions.";
                    return Ok(());
                }
            }
        }
        Ok(())
    }

    fn feedback(&self, db: &Connection) -> Result<String> {
        Ok(db
            .prepare_cached("SELECT feedback FROM insight_feedback WHERE version=? LIMIT 1")?
            .query_row([&self.version], |r| r.get(0))
            .optional()?
            .unwrap_or_default())
    }

    pub(super) fn row(&self, db: &Connection) -> Result<Value> {
        let (mut rule, mut feedback) = (String::new(), String::new());
        if self.reason.is_empty() {
            rule.clone_from(&self.name);
            if let Some(first) = rule.get_mut(..1) {
                first.make_ascii_uppercase();
            }
            rule.push('.');
            feedback = self.feedback(db)?;
        }
        Ok(json!({
            "key":self.key, "name":self.name, "version":self.version,
            "occurrences":self.occurrences, "sessions":self.sources.len(),
            "independent":self.independent, "rule":rule, "reason":self.reason,
            "feedback":feedback
        }))
    }

    pub(super) fn matches_rule(&self, req: &Value) -> bool {
        self.reason.is_empty() && req["key"] == self.key && req["version"] == self.version
    }

    pub(super) fn save(&self, db: &Connection, feedback: &str) -> Result<Value> {
        if self.feedback(db)? != feedback {
            db.execute(
                "DELETE FROM insight_feedback WHERE version=?",
                [&self.version],
            )?;
            if !feedback.is_empty() {
                let mut insert = db.prepare("INSERT INTO insight_feedback VALUES(?,?,?,?)")?;
                for (key, source) in &self.sources {
                    insert.execute(params![self.version, key, source.revision, feedback])?;
                }
            }
            provenance::advance_generation(db)?;
        }
        let revision = provenance::generation(db)?.context("missing revision")?;
        Ok(json!({"feedback":feedback,"revision":revision}))
    }
}

pub(super) fn scan(
    db: &Connection,
    mut rows: Rows<'_>,
    view: &str,
    pattern: &str,
) -> Result<Analysis> {
    let mut result = Analysis::default();
    let mut groups = HashMap::new();
    while let Some(row) = rows.next()? {
        let text = row.get_ref("text")?.as_str()?;
        let session = row.get_ref("key")?.as_str()?;
        for cue in cues::extract(text) {
            let key = identifier(&cue.key);
            if view == "examples" {
                if key == pattern {
                    result
                        .examples
                        .entry(session.to_owned())
                        .or_default()
                        .push(Example {
                            at: row.get("at")?,
                            start: cue.start,
                            end: cue.end,
                        });
                }
                continue;
            }
            let group = groups.entry(key.clone()).or_insert_with(|| Group {
                key,
                name: query::excerpt(&cue.key, 0, 0, 0).0,
                ..Group::default()
            });
            group.occurrences += 1;
            let origin = row.get_ref("origin")?.as_str_or_null()?;
            let ambiguous = row.get::<_, bool>("ambiguous")?;
            let revision = row.get_ref("revision")?.as_str()?;
            let source = group
                .sources
                .entry(session.to_owned())
                .or_insert_with(|| Source {
                    revision: revision.to_owned(),
                    authored: false,
                });
            source.authored |= origin == Some(session) && !ambiguous;
            if !cue.instruction || group.name != cue.key {
                group.reason = "Repeated text is not a clear instruction.";
            } else if row.get::<_, bool>("stale")? || !row.get::<_, bool>("ordered")? {
                group.reason = "History is stale or the turn order is uncertain.";
            } else if origin.is_none() || ambiguous {
                group.reason = "The source of a matching turn is uncertain.";
            }
        }
    }
    if view == "examples" {
        if result.examples.len() < MIN_SESSIONS {
            result.examples.clear();
        }
        for turns in result.examples.values_mut() {
            turns.sort_unstable_by_key(|t| t.at);
        }
        return Ok(result);
    }
    for mut group in groups
        .into_values()
        .filter(|g| g.sources.len() >= MIN_SESSIONS)
    {
        group.check(db)?;
        if view == "patterns" || group.reason.is_empty() {
            result.groups.push(group);
        }
    }
    result.groups.sort_unstable_by(|a, b| {
        b.independent
            .cmp(&a.independent)
            .then_with(|| a.key.cmp(&b.key))
    });
    Ok(result)
}
