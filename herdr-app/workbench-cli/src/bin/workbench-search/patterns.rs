mod cues;

use crate::{provenance, query};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, Row, Rows, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

const MIN_SESSIONS: usize = 3;
const RULE_VERSION: u8 = 1;

// Keep prompt text out of continuation requests and persisted feedback.
fn identifier(value: impl Hash) -> String {
    let mut hash = DefaultHasher::new();
    value.hash(&mut hash);
    format!("{:016x}", hash.finish())
}

// Store offsets into the original prompt, never another copy of its text.
#[derive(Deserialize, Serialize)]
struct CachedCue {
    key: String,
    start: usize,
    end: usize,
    instruction: bool,
}

impl CachedCue {
    fn quote<'a>(&self, row: &'a Row<'_>) -> Result<&'a str> {
        row.get_ref("text")?
            .as_str()?
            .get(self.start..self.end)
            .context("invalid pattern range")
    }
}

#[derive(Deserialize, Serialize)]
struct Facts {
    prompts: HashMap<usize, Vec<CachedCue>>,
    blocked: HashSet<String>,
}

// A filter selects evidence, but cannot hide a withdrawal or an opposing
// instruction. Collect conflicts from every prompt in the session.
fn analyze(db: &Connection, key: &str) -> Result<Facts> {
    let mut read = db.prepare_cached("SELECT at,text FROM messages WHERE key=? AND role='user'")?;
    let mut turns = read.query([key])?;
    let mut prompts = HashMap::new();
    let mut instructions = HashSet::new();
    let mut conflicts = cues::Conflicts::default();
    while let Some(turn) = turns.next()? {
        let text = turn.get_ref(1)?.as_str()?;
        conflicts.record(text);
        let mut facts = Vec::new();
        for cue in cues::extract(text) {
            facts.push(CachedCue {
                key: identifier(&cue.key),
                start: cue.start,
                end: cue.end,
                instruction: cue.instruction,
            });
            if cue.instruction {
                instructions.insert(cue.key);
            }
        }
        prompts.insert(turn.get(0)?, facts);
    }
    let blocked = instructions
        .into_iter()
        .filter(|key| conflicts.opposes(key))
        .map(identifier)
        .collect();
    Ok(Facts { prompts, blocked })
}

// Keep this cache additive. Version 3 helpers can update the shared index
// without losing feedback. Their writes also mark only affected facts obsolete.
pub(super) fn refresh(db: &Connection) -> Result<bool> {
    let mut dirty = Vec::new();
    if db.table_exists(None, "insight_patterns")? {
        let mut obsolete =
            db.prepare("SELECT key FROM insight_patterns WHERE version<?1 OR version>?1")?;
        for key in obsolete.query_map([RULE_VERSION], |row| row.get::<_, String>(0))? {
            dirty.push(key?);
        }
    } else {
        db.execute_batch(
            "CREATE TABLE insight_patterns(
                key TEXT PRIMARY KEY, revision TEXT NOT NULL, version INTEGER NOT NULL,
                facts TEXT NOT NULL) WITHOUT ROWID;
             CREATE INDEX insight_rule_version ON insight_patterns(version);
             CREATE TRIGGER pattern_insert AFTER INSERT ON insight_sessions BEGIN
                INSERT INTO insight_patterns VALUES(new.key,new.revision,0,'{}');
             END;
             CREATE TRIGGER pattern_update AFTER UPDATE OF revision ON insight_sessions BEGIN
                UPDATE insight_patterns SET revision=new.revision, version=0 WHERE key=new.key;
             END;
             CREATE TRIGGER pattern_delete AFTER DELETE ON insight_sessions BEGIN
                DELETE FROM insight_patterns WHERE key=old.key;
             END;",
        )?;
        let mut existing = db.prepare("SELECT key FROM insight_sessions")?;
        for key in existing.query_map([], |row| row.get::<_, String>(0))? {
            dirty.push(key?);
        }
    }
    if dirty.is_empty() {
        return Ok(false);
    }
    let mut session = db.prepare("SELECT revision FROM insight_sessions WHERE key=?")?;
    let mut write = db.prepare("INSERT OR REPLACE INTO insight_patterns VALUES(?,?,?,?)")?;
    for key in dirty {
        let revision = session.query_row([&key], |row| row.get::<_, String>(0))?;
        let facts = serde_json::to_string(&analyze(db, &key)?)?;
        write.execute(params![key, revision, RULE_VERSION, facts])?;
    }
    Ok(true)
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
    conflict: bool,
    reason: &'static str,
}

impl Group {
    fn record(
        &mut self,
        row: &Row<'_>,
        session: &str,
        revision: &str,
        cue: &CachedCue,
    ) -> Result<()> {
        self.occurrences += 1;
        let origin = row.get_ref("origin")?.as_str_or_null()?;
        let ambiguous = row.get::<_, bool>("ambiguous")?;
        let source = self
            .sources
            .entry(session.to_owned())
            .or_insert_with(|| Source {
                revision: revision.to_owned(),
                authored: false,
            });
        source.authored |= origin == Some(session) && !ambiguous;
        // Only visible patterns need a display name.
        let mut instruction = cue.instruction;
        if self.name.is_empty() && self.sources.len() == MIN_SESSIONS {
            let name = cues::normalize(cue.quote(row)?);
            self.name = query::excerpt(&name, 0, 0, 0).0;
            instruction &= self.name == name;
        }
        if !instruction {
            self.reason = "Repeated text is not a clear instruction.";
        } else if row.get::<_, bool>("stale")? || !row.get::<_, bool>("ordered")? {
            self.reason = "History is stale or the turn order is uncertain.";
        } else if origin.is_none() || ambiguous {
            self.reason = "The source of a matching turn is uncertain.";
        }
        Ok(())
    }

    fn check(&mut self) {
        self.version = identifier((RULE_VERSION, &self.key, &self.sources));
        self.independent = self.sources.values().filter(|s| s.authored).count();
        if !self.reason.is_empty() {
            return;
        }
        if self.independent < MIN_SESSIONS {
            self.reason = "Fewer than three sessions independently gave this instruction.";
        } else if self.conflict {
            self.reason = "The sessions contain conflicting instructions.";
        }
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
    let mut sessions = HashMap::<String, Facts>::new();
    let mut read = db
        .table_exists(None, "insight_patterns")?
        .then(|| {
            db.prepare(
                "SELECT facts FROM insight_patterns WHERE key=? AND revision=? AND version=?",
            )
        })
        .transpose()?;
    while let Some(row) = rows.next()? {
        let session = row.get_ref("key")?.as_str()?;
        let revision = row.get_ref("revision")?.as_str()?;
        let at = row.get("at")?;
        let facts = if let Some(facts) = sessions.get_mut(session) {
            facts
        } else {
            // A version 3 helper may have written this session since the
            // last refresh. Keep reads independent of the cache upgrade.
            let cached = match &mut read {
                Some(stmt) => stmt
                    .query_row(params![session, revision, RULE_VERSION], |r| {
                        r.get::<_, String>(0)
                    })
                    .optional()?,
                None => None,
            };
            let facts = match cached {
                Some(data) => serde_json::from_str(&data)?,
                None => analyze(db, session)?,
            };
            sessions.entry(session.to_owned()).or_insert(facts)
        };
        for cue in facts.prompts.remove(&at).context("missing pattern facts")? {
            if view == "examples" {
                if cue.key == pattern {
                    cue.quote(row)?;
                    result
                        .examples
                        .entry(session.to_owned())
                        .or_default()
                        .push(Example {
                            at,
                            start: cue.start,
                            end: cue.end,
                        });
                }
                continue;
            }
            let group = groups
                .entry(cue.key.clone())
                .or_insert_with_key(|key| Group {
                    key: key.clone(),
                    ..Group::default()
                });
            group.conflict |= facts.blocked.contains(&group.key);
            group.record(row, session, revision, &cue)?;
        }
        if facts.prompts.is_empty() {
            sessions.remove(session);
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
        group.check();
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
