use crate::{patterns, provenance, query, scoring};
use anyhow::{Context, Result};
use rusqlite::{Connection, Row, Rows, Statement, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

const PAGE_BYTES: usize = 64 * 1024;
const MAX_ROWS: usize = 30;
const FILTER: &str = "(?2='' OR s.tool=?2) AND (?3='' OR s.cwd=?3)
    AND (?4 IS NULL OR s.time>=?4) AND (?5 IS NULL OR s.time<?5)
    AND (s.time<>0 OR (?4 IS NULL AND ?5 IS NULL))";

#[derive(Default, Deserialize, Hash)]
#[serde(default)]
struct Scope<'a> {
    view: &'a str,
    sort: &'a str,
    q: &'a str,
    tool: &'a str,
    project: &'a str,
    pattern: &'a str,
    from: Option<i64>,
    to: Option<i64>,
    limit: Option<usize>,
    ratings: bool,
}

impl Scope<'_> {
    fn grouped(&self) -> bool {
        matches!(self.view, "patterns" | "recommendations")
    }

    fn prompts(&self) -> bool {
        matches!(self.view, "prompts" | "examples")
    }

    fn valid(&self) -> bool {
        let valid_sort = if self.grouped() {
            matches!(self.sort, "" | "independent")
        } else {
            matches!(
                self.view,
                "" | "overview" | "sessions" | "prompts" | "examples"
            ) && matches!(self.sort, "" | "recent")
        };
        valid_sort
            && (self.view == "examples") != self.pattern.is_empty()
            && self.from.zip(self.to).is_none_or(|(from, to)| from < to)
    }

    fn rows<'a>(&self, stmt: &'a mut Statement<'_>, fts: &str) -> rusqlite::Result<Rows<'a>> {
        stmt.query(params![fts, self.tool, self.project, self.from, self.to])
    }

    fn limit(&self) -> usize {
        let cap = match self.view {
            "" | "overview" => 4,
            _ => MAX_ROWS,
        };
        self.limit.unwrap_or(cap).clamp(1, cap)
    }

    // An offset is stable only inside this exact, immutable result set.
    fn cursor(&self, revision: &str, offset: usize) -> Value {
        let mut hash = DefaultHasher::new();
        (self, revision, offset).hash(&mut hash);
        json!({"revision":revision,"offset":offset,"scope":format!("{:x}",hash.finish())})
    }
}

#[derive(Default, Serialize)]
struct Counts {
    prompts: usize,
    sessions: usize,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Coverage {
    stale: usize,
    unordered: usize,
    without_replies: usize,
    title_only: usize,
}

struct Selection {
    session: Value,
    first: usize,
    skip: usize,
    take: usize,
}

#[derive(Default)]
struct Summary {
    counts: Counts,
    tools: BTreeMap<String, Counts>,
    projects: HashSet<String>,
    coverage: Coverage,
    selected: Vec<Selection>,
}

fn matching_turns(fts: &str) -> &'static str {
    if fts.is_empty() {
        ""
    } else {
        "JOIN docs ON docs.rowid=m.rowid AND docs MATCH ?1"
    }
}

fn analyze(db: &Connection, scope: &Scope, fts: &str) -> Result<patterns::Analysis> {
    if !scope.grouped() && scope.view != "examples" || fts.is_empty() && !scope.q.trim().is_empty()
    {
        return Ok(patterns::Analysis::default());
    }
    let filter = matching_turns(fts);
    let mut stmt = db.prepare(&format!(
        "WITH RECURSIVE unavailable(key) AS (
            SELECT key FROM insight_sessions WHERE stale=1
            UNION SELECT s.key FROM insight_sessions s JOIN unavailable u ON s.parent=u.key
         )
         SELECT m.key,m.at,m.text,i.revision,i.key IN unavailable AS stale,i.ordered,t.origin,
                EXISTS (SELECT 1 FROM insight_turns other WHERE other.source_id=t.source_id
                        AND other.origin<>t.origin) AS ambiguous
         FROM messages m JOIN insight_turns t USING(key,at)
         JOIN sessions s USING(key) JOIN insight_sessions i USING(key) {filter}
         WHERE m.role='user' AND {FILTER}"
    ))?;
    patterns::scan(db, scope.rows(&mut stmt, fts)?, scope.view, scope.pattern)
}

fn ratings(
    db: &Connection,
    scope: &Scope,
    fts: &str,
    examples: &patterns::Examples,
) -> Result<Vec<Value>> {
    if fts.is_empty() && !scope.q.trim().is_empty() || !db.table_exists(None, "insight_reviews")? {
        return Ok(Vec::new());
    }
    let filter = matching_turns(fts);
    let mut stmt = db.prepare(&format!(
        "SELECT r.model,r.rubric,r.score,r.key,r.at FROM insight_reviews r
         JOIN insight_sessions i USING(key,revision) JOIN sessions s USING(key)
         JOIN messages m USING(key,at) {filter}
         WHERE r.kind='prompt' AND r.score IS NOT NULL AND i.stale=0 AND i.ordered=1
             AND m.role='user' AND {FILTER}"
    ))?;
    let mut rows = scope.rows(&mut stmt, fts)?;
    let mut histograms = BTreeMap::new();
    while let Some(row) = rows.next()? {
        if scope.view == "examples" {
            let key = row.get_ref("key")?.as_str()?;
            let at = row.get::<_, usize>("at")?;
            if !examples
                .get(key)
                .is_some_and(|items| items.binary_search_by_key(&at, |item| item.at).is_ok())
            {
                continue;
            }
        }
        let version = (
            row.get::<_, String>("model")?,
            row.get::<_, String>("rubric")?,
        );
        let counts = histograms.entry(version).or_insert([0usize; 101]);
        let score = row.get::<_, usize>("score")?;
        *counts.get_mut(score).context("invalid score")? += 1;
    }
    Ok(histograms
        .into_iter()
        .map(|((model, rubric), counts)| {
            let (rated, median) = scoring::median(&counts);
            json!({"model":model,"rubric":rubric,"rated":rated,"median":median})
        })
        .collect())
}

// Stream one total per session. Only the selected range needs turn data.
fn summarize(
    db: &Connection,
    scope: &Scope,
    fts: &str,
    mut skip: usize,
    examples: &patterns::Examples,
) -> Result<Summary> {
    let mut result = Summary::default();
    let mut take = scope.limit();
    let (join, matches) = if fts.is_empty() || scope.view == "examples" {
        if fts.is_empty() && !scope.q.trim().is_empty() {
            return Ok(result);
        }
        ("", "i.prompts AS matched,0 AS first_at")
    } else {
        (
            "JOIN (SELECT m.key,count(*) AS matched,min(m.at) AS first_at
                    FROM docs JOIN messages m ON m.rowid=docs.rowid
                    WHERE docs MATCH ?1 AND m.role='user' GROUP BY m.key) USING(key)",
            "matched,first_at",
        )
    };
    let mut stmt = db.prepare(&format!(
        "SELECT s.key,s.tool,s.profile,s.id,s.cwd,s.name,s.time,i.revision,
                i.prompts,i.messages,i.stale,i.ordered,{matches}
         FROM sessions s JOIN insight_sessions i USING(key) {join}
         WHERE {FILTER}
         ORDER BY s.time=0,s.time DESC,s.key"
    ))?;
    let mut rows = scope.rows(&mut stmt, fts)?;
    while let Some(r) = rows.next()? {
        let tool = r.get_ref("tool")?.as_str()?;
        let cwd = r.get_ref("cwd")?.as_str()?;
        let matched = if scope.view == "examples" {
            let Some(turns) = examples.get(r.get_ref("key")?.as_str()?) else {
                continue;
            };
            turns.len()
        } else {
            r.get::<_, usize>("matched")?
        };
        let prompts = r.get::<_, usize>("prompts")?;
        let messages = r.get::<_, usize>("messages")?;
        let stale = r.get::<_, bool>("stale")?;
        let ordered = r.get::<_, bool>("ordered")?;
        let by_tool = result.tools.entry(tool.to_owned()).or_default();
        by_tool.sessions += 1;
        by_tool.prompts += matched;
        result.counts.sessions += 1;
        result.counts.prompts += matched;
        if !cwd.is_empty() {
            result.projects.insert(cwd.to_owned());
        }
        result.coverage.stale += usize::from(stale);
        result.coverage.unordered += usize::from(!ordered);
        result.coverage.without_replies += usize::from(prompts > 0 && prompts == messages);
        result.coverage.title_only += usize::from(messages == 0);

        if scope.grouped() {
            continue;
        }
        let size = if scope.prompts() { matched } else { 1 };
        if skip >= size {
            skip -= size;
            continue;
        }
        if take == 0 {
            continue;
        }
        let n = take.min(size - skip);
        result.selected.push(Selection {
            session: json!({
                "key":r.get_ref("key")?.as_str()?, "tool":tool, "cwd":cwd,
                "profile":r.get_ref("profile")?.as_str()?, "id":r.get_ref("id")?.as_str()?,
                "name":r.get_ref("name")?.as_str()?, "time":r.get::<_,i64>("time")?,
                "sessionRevision":r.get_ref("revision")?.as_str()?,
                "prompts":prompts, "messages":messages, "stale":stale, "ordered":ordered,
                "matched":matched
            }),
            first: r.get("first_at")?,
            skip,
            take: n,
        });
        take -= n;
        skip = 0;
    }
    Ok(result)
}

fn prompt(
    db: &Connection,
    fts: &str,
    session: &Value,
    row: &Row<'_>,
    example: Option<&patterns::Example>,
) -> Result<Value> {
    let text = row.get_ref("text")?.as_str()?;
    let anchor = query::fingerprint(row)?;
    let byte = if let Some(cue) = example {
        cue.start
    } else if fts.is_empty() {
        0
    } else {
        query::match_byte(db, fts, row.get("rowid")?, text, &anchor)?
    };
    let mut item = session.clone();
    item["role"] = json!("user");
    item["turn"] = json!(row.get_ref("turn")?.as_str()?);
    item["origin"] = json!(row.get::<_, Option<String>>("origin")?);
    item["at"] = json!(row.get::<_, usize>("at")?);
    item["anchor"] = json!(anchor);
    item["byte"] = json!(byte);
    let (text, at) = query::excerpt(text, byte, example.map_or(byte, |e| e.end), 80);
    item["excerpt"] = json!(text);
    item["excerptAt"] = json!(at);
    Ok(item)
}

fn page(
    db: &Connection,
    scope: &Scope,
    revision: &str,
    offset: usize,
    fts: &str,
    analysis: patterns::Analysis,
) -> Result<Value> {
    let summary = summarize(db, scope, fts, offset, &analysis.examples)?;
    let total = if scope.grouped() {
        analysis.groups.len()
    } else if scope.prompts() {
        summary.counts.prompts
    } else {
        summary.counts.sessions
    };
    let coverage = json!(summary.coverage);
    let warnings: Vec<_> = ["stale", "unordered", "withoutReplies", "titleOnly"]
        .into_iter()
        .filter(|k| coverage[k] != 0)
        .collect();
    let mut reply = json!({
        "counts":summary.counts,"tools":summary.tools,"revision":revision,
        "coverage":coverage,"warnings":warnings,"rows":[],"next":null
    });
    reply["counts"]["projects"] = json!(summary.projects.len());
    if scope.grouped() {
        reply["counts"]["patterns"] = json!(total);
    }
    let mut show_scores = false;
    if scope.ratings {
        let versions = ratings(db, scope, fts, &analysis.examples)?;
        show_scores = scope.prompts() && !versions.is_empty();
        reply["ratings"] = Value::Array(versions);
    }
    let mut bytes = serde_json::to_vec(&reply)?.len();
    let mut rows = Vec::new();
    let mut append = |mut item: Value| -> Result<bool> {
        if show_scores && item["stale"] == false && item["ordered"] == true {
            scoring::label(db, &mut item)?;
        }
        let end = offset + rows.len() + 1;
        let next = if end < total {
            scope.cursor(revision, end)
        } else {
            Value::Null
        };
        let extra = serde_json::to_vec(&item)?.len() + usize::from(!rows.is_empty());
        // Metadata includes the four bytes of the initial null cursor.
        if bytes + extra + serde_json::to_vec(&next)?.len() - 4 > PAGE_BYTES {
            return Ok(false);
        }
        bytes += extra;
        reply["next"] = next;
        rows.push(item);
        Ok(true)
    };
    for group in analysis.groups.iter().skip(offset).take(scope.limit()) {
        if !append(group.row(db)?)? {
            break;
        }
    }
    'sessions: for selection in summary.selected {
        if !scope.prompts() && fts.is_empty() {
            if !append(selection.session)? {
                break;
            }
            continue;
        }
        if scope.view == "examples" {
            let key = selection.session["key"]
                .as_str()
                .context("missing session")?;
            let mut stmt = db.prepare_cached(
                "SELECT m.role,m.text,m.rowid,m.at,t.turn,t.origin
                 FROM messages m JOIN insight_turns t USING(key,at)
                 WHERE m.key=? AND m.at=? AND m.role='user'",
            )?;
            for cue in analysis.examples[key]
                .iter()
                .skip(selection.skip)
                .take(selection.take)
            {
                let mut turns = stmt.query(params![key, cue.at])?;
                let row = turns.next()?.context("missing example")?;
                if !append(prompt(db, fts, &selection.session, row, Some(cue))?)? {
                    break 'sessions;
                }
            }
            continue;
        }
        // The grouped result already locates each session's first matching
        // turn. Don't rescan the full hit list for each single-row selection.
        let filter = if fts.is_empty() || selection.take == 1 && selection.skip == 0 {
            ""
        } else {
            "JOIN docs ON docs.rowid=m.rowid AND docs MATCH ?2"
        };
        let mut stmt = db.prepare_cached(&format!(
            "SELECT m.role,m.text,m.rowid,m.at,t.turn,t.origin
             FROM messages m JOIN insight_turns t USING(key,at) {filter}
             WHERE m.key=?1 AND m.role='user' AND m.at>=?5 ORDER BY m.at LIMIT ?3 OFFSET ?4"
        ))?;
        let mut turns = stmt.query(params![
            selection.session["key"].as_str(),
            fts,
            selection.take,
            selection.skip,
            selection.first
        ])?;
        for _ in 0..selection.take {
            let row = turns.next()?.context("missing turn")?;
            if !append(prompt(db, fts, &selection.session, row, None)?)? {
                break 'sessions;
            }
        }
    }
    if rows.is_empty() && (total > offset || bytes > PAGE_BYTES) {
        return Ok(json!({"code":"oversized","error":"This item is too large to display."}));
    }
    reply["rows"] = Value::Array(rows);
    Ok(reply)
}

pub fn query(db: &Connection, req: &Value) -> Result<Value> {
    let Some(revision) = provenance::generation(db)? else {
        return Ok(
            json!({"code":"upgrade","error":"Refresh the saved history to use Prompt Insights."}),
        );
    };
    let invalid = || json!({"code":"invalid","error":"Invalid Prompt Insights request."});
    let Ok(mut scope) = Scope::deserialize(req) else {
        return Ok(invalid());
    };
    scope.ratings &= req["machine"].is_null() || req["machine"] == "";
    let cursor = &req["cursor"];
    let writing = req["op"] == "insight-feedback";
    if !scope.valid()
        || !cursor.is_null() && !cursor["revision"].is_string()
        || (scope.view == "examples" || writing) && !req["revision"].is_string()
        || writing
            && (!scope.grouped()
                || !cursor.is_null()
                || !matches!(req["feedback"].as_str(), Some("useful" | "dismissed" | "")))
    {
        return Ok(invalid());
    }
    if !req["revision"].is_null() && req["revision"] != revision
        || !cursor.is_null() && cursor["revision"] != revision
    {
        return Ok(json!({"code":"changed","error":"Saved history changed. Reload the list."}));
    }
    let mut offset = 0;
    if !cursor.is_null() {
        offset = cursor["offset"]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .unwrap_or(0);
        if offset == 0 || *cursor != scope.cursor(&revision, offset) {
            return Ok(invalid());
        }
    }
    let fts = query::fts(scope.q)?;
    let analysis = analyze(db, &scope, &fts)?;
    if writing {
        let Some(group) = analysis.groups.iter().find(|g| g.matches_rule(req)) else {
            return Ok(invalid());
        };
        return group.save(db, crate::field(req, "feedback"));
    }
    page(db, &scope, &revision, offset, &fts, analysis)
}
