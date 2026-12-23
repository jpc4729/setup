use crate::{field, profile_tool, provenance, uuid};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::time::{SystemTime, UNIX_EPOCH};

const PAGE_BYTES: usize = 64 * 1024;
// Even six-byte JSON escapes leave room for metadata under Herdr's 8 MiB exec limit.
const COPY_CHUNK: usize = 1024 * 1024;
const COPY_LIMIT: usize = 8 * 1024 * 1024;
const EXCERPT: usize = 220;

#[derive(Default, Hash, Serialize)]
pub struct Session {
    pub key: String,
    pub tool: String,
    pub profile: String,
    pub id: String,
    pub cwd: String,
    name: String,
    time: i64,
    #[serde(rename = "savedTime", skip_serializing_if = "Option::is_none")]
    saved_time: Option<i64>,
    #[serde(skip_serializing_if = "String::is_empty")]
    terminal: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    state: String,
    #[serde(rename = "nameMatch")]
    name_match: bool,
    role: &'static str,
    count: usize,
    at: usize,
    #[serde(skip_serializing_if = "String::is_empty")]
    anchor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    byte: Option<usize>,
    excerpt: String,
}

// Keep the projection next to the decoder so a search avoids seven name lookups per session.
pub(super) const SELECT_SESSIONS: &str =
    "SELECT key,tool,profile,id,cwd,name,time,path FROM sessions";

pub fn session(row: &Row<'_>) -> rusqlite::Result<Session> {
    Ok(Session {
        key: row.get(0)?,
        tool: row.get(1)?,
        profile: row.get(2)?,
        id: row.get(3)?,
        cwd: row.get(4)?,
        name: row.get(5)?,
        time: row.get(6)?,
        role: "name",
        ..Session::default()
    })
}

fn session_summaries(db: &Connection) -> Result<Vec<Session>> {
    let mut stmt = db.prepare("SELECT key,name,time FROM sessions")?;
    let rows = stmt.query_map([], |row| {
        Ok(Session {
            key: row.get(0)?,
            name: row.get(1)?,
            time: row.get(2)?,
            role: "name",
            ..Session::default()
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn sessions(
    db: &Connection,
    req: &Value,
    filter: &mut Filter,
    hits: &HashMap<String, Hit>,
) -> Result<Vec<Session>> {
    let mut all = filter.match_names(db, req)?;
    let mut lookup = db.prepare(&format!("{SELECT_SESSIONS} WHERE key=?"))?;
    if !filter.searches_messages() {
        let mut stmt = db.prepare(SELECT_SESSIONS)?;
        let saved = stmt.query_map([], session)?;
        if req["live"].as_array().is_none_or(Vec::is_empty) {
            return Ok(saved.collect::<rusqlite::Result<_>>()?);
        }
        for row in saved {
            let s = row?;
            all.insert(s.key.clone(), s);
        }
    } else {
        for key in hits.keys() {
            if !all.contains_key(key) {
                all.insert(key.clone(), lookup.query_row([key], session)?);
            }
        }
    }
    for live in req["live"].as_array().into_iter().flatten() {
        let terminal = field(live, "terminal");
        if terminal.is_empty() {
            continue;
        }
        let tool = field(live, "tool");
        let profile = field(live, "profile");
        let id = field(live, "id");
        let cwd = field(live, "cwd");
        let valid = uuid(id)
            && (profile_tool(profile) == Some(tool)
                || matches!(tool, "agy" | "grok") && profile == tool);
        let mut key = format!("{profile}:{id}");
        // A live title can match even when neither the saved title nor a message does.
        if valid
            && !all.contains_key(&key)
            && let Some(saved) = lookup.query_row([&key], session).optional()?
        {
            all.insert(key.clone(), saved);
        }
        // A second terminal on the same session gets its own row.
        if !valid
            || all
                .get(&key)
                .is_none_or(|s| s.cwd != cwd || !s.terminal.is_empty())
        {
            key = format!("live:{terminal}");
        }
        let name = field(live, "name");
        let s = all.entry(key.clone()).or_insert_with(|| Session {
            key,
            tool: tool.to_owned(),
            profile: profile.to_owned(),
            id: id.to_owned(),
            cwd: cwd.to_owned(),
            name: name.to_owned(),
            role: "name",
            ..Session::default()
        });
        s.state = field(live, "state").to_owned();
        s.terminal = terminal.to_owned();
        // A live pane changes search rank, never the saved date filter.
        if !s.key.starts_with("live:") {
            s.saved_time = Some(s.time);
        }
        s.time = s.time.max(live["time"].as_i64().unwrap_or_default());
        // A terminal rename must not hide a match on the saved title.
        if !name.is_empty() && (filter.name(name) || !filter.name(&s.name)) {
            s.name = name.to_owned();
        }
    }
    Ok(all.into_values().collect())
}

#[derive(Default)]
struct Filter {
    role: &'static str,
    tool: String,
    repo: String,
    live: Option<bool>,
    since: i64,
    fts: String,
    names: HashSet<String>,
}

fn words(s: &str) -> impl Iterator<Item = &str> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
}

enum Syntax {
    Search,
    Words,
}

// Prompt filters use the same tokenizer, with their scope supplied separately.
pub fn fts(q: &str) -> Result<String> {
    Ok(Filter::parse(q, Syntax::Words)?.fts)
}

impl Filter {
    fn parse(q: &str, syntax: Syntax) -> Result<Self> {
        let mut f = Self::default();
        let mut remaining = q.trim();
        while !remaining.is_empty() {
            let mut quoted = false;
            let stop = remaining
                .find(|c: char| {
                    if c == '"' {
                        quoted = !quoted;
                    }
                    c.is_whitespace() && !quoted
                })
                .unwrap_or(remaining.len());
            let token = remaining[..stop].to_lowercase();
            remaining = remaining[stop..].trim_start();
            let mut term = token.as_str();
            if matches!(syntax, Syntax::Search)
                && let Some((prefix, value)) = token.split_once(':')
            {
                let value = value.trim_matches('"');
                match prefix {
                    "you" | "ai" => {
                        f.role = if prefix == "you" { "user" } else { "assistant" };
                        term = &token[prefix.len() + 1..];
                    }
                    "tool" => {
                        f.tool = value.to_owned();
                        continue;
                    }
                    "repo" => {
                        f.repo = value.to_owned();
                        continue;
                    }
                    "is" if matches!(value, "running" | "saved") => {
                        f.live = Some(value == "running");
                        continue;
                    }
                    "after"
                        if let Some(days) =
                            value.strip_suffix('d').and_then(|d| d.parse::<u32>().ok()) =>
                    {
                        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis();
                        f.since = i64::try_from(now)? - i64::from(days) * 86_400_000;
                        continue;
                    }
                    _ => {}
                }
            }
            let phrase = term.starts_with('"');
            let parts: Vec<_> = words(term).collect();
            if parts.is_empty() {
                continue;
            }
            if !f.fts.is_empty() {
                f.fts.push_str(" AND ");
            }
            f.fts.push('"');
            f.fts.push_str(&parts.join(" "));
            f.fts.push('"');
            if !phrase {
                f.fts.push('*');
            }
        }
        Ok(f)
    }

    fn searches_messages(&self) -> bool {
        !self.fts.is_empty() || !self.role.is_empty()
    }

    fn accepts(&self, s: &Session) -> bool {
        (self.tool.is_empty() || s.tool == self.tool)
            && s.time >= self.since
            && self.live.is_none_or(|running| {
                if running {
                    s.state == "running"
                } else {
                    s.terminal.is_empty()
                }
            })
            && (self.repo.is_empty() || s.cwd.to_lowercase().contains(&self.repo))
    }

    // Match names with the same tokenizer as messages, so accents and case fold alike.
    fn match_names(&mut self, db: &Connection, req: &Value) -> Result<HashMap<String, Session>> {
        let mut saved = HashMap::new();
        if self.fts.is_empty() || !self.role.is_empty() {
            return Ok(saved);
        }
        if !db.table_exists(None, "titles")? {
            // Keep a legacy cache readable until its first refresh.
            db.execute_batch(
                "CREATE VIRTUAL TABLE temp.titles USING fts5(name,columnsize=0);
                 INSERT INTO titles(rowid,name) SELECT rowid,name FROM sessions;",
            )?;
        }
        let mut stmt = db.prepare(&format!(
            "{SELECT_SESSIONS} WHERE rowid IN (SELECT rowid FROM titles WHERE titles MATCH ?)"
        ))?;
        for row in stmt.query_map([&self.fts], session)? {
            let s = row?;
            self.names.insert(s.name.clone());
            saved.insert(s.key.clone(), s);
        }
        if let Some(live) = req["live"].as_array().filter(|rows| !rows.is_empty()) {
            db.execute_batch("CREATE VIRTUAL TABLE temp.names USING fts5(name,columnsize=0)")?;
            let mut insert = db.prepare("INSERT INTO names VALUES(?)")?;
            for pane in live {
                insert.execute([field(pane, "name")])?;
            }
            for name in db
                .prepare("SELECT name FROM names WHERE names MATCH ?")?
                .query_map([&self.fts], |r| r.get::<_, String>(0))?
            {
                self.names.insert(name?);
            }
        }
        Ok(saved)
    }

    fn name(&self, name: &str) -> bool {
        self.role.is_empty() && (self.fts.is_empty() || self.names.contains(name))
    }
}

struct Hit {
    count: usize,
    role: &'static str,
    at: usize,
    rowid: i64,
}

fn matches(db: &Connection, filter: &Filter) -> Result<HashMap<String, Hit>> {
    let mut hits = HashMap::<String, Hit>::new();
    if !filter.searches_messages() {
        return Ok(hits);
    }
    let mut stmt = db.prepare(if filter.fts.is_empty() {
        "SELECT key,role,min(at),rowid,count(*) FROM messages WHERE role=?2 GROUP BY key"
    } else {
        "SELECT key,role,at,m.rowid,1 FROM docs JOIN messages m ON m.rowid=docs.rowid
         WHERE docs MATCH ?1 AND (?2='' OR m.role=?2)"
    })?;
    let mut rows = stmt.query(params![filter.fts, filter.role])?;
    while let Some(row) = rows.next()? {
        let role = if row.get_ref(1)?.as_str()? == "user" {
            "user"
        } else {
            "assistant"
        };
        let at = row.get(2)?;
        let rowid = row.get(3)?;
        let key = row.get_ref(0)?.as_str()?;
        let count = row.get::<_, usize>(4)?;
        if let Some(hit) = hits.get_mut(key) {
            hit.count += count;
            if role == "user" && hit.role != "user" || role == hit.role && at < hit.at {
                hit.role = role;
                hit.at = at;
                hit.rowid = rowid;
            }
        } else {
            hits.insert(
                key.to_owned(),
                Hit {
                    count,
                    role,
                    at,
                    rowid,
                },
            );
        }
    }
    Ok(hits)
}

pub(super) fn match_byte(
    db: &Connection,
    fts: &str,
    rowid: i64,
    text: &str,
    anchor: &str,
) -> Result<usize> {
    // All terms matched. Anchor on the first search term or phrase so a
    // common word later in the query can't hide a distinctive opening.
    let term = fts.split_once(" AND ").map_or(fts, |(first, _)| first);
    let mut marker = format!("\x01{anchor}\x02");
    while text.contains(&marker) {
        marker.push('\x02');
    }
    let byte = db
        .prepare_cached(
            "SELECT instr(CAST(highlight(docs,0,?3,'') AS BLOB),CAST(?3 AS BLOB))-1
             FROM docs WHERE docs MATCH ?1 AND rowid=?2",
        )?
        .query_row(params![term, rowid, marker], |r| r.get::<_, usize>(0))?;
    ensure!(text.is_char_boundary(byte));
    Ok(byte)
}

pub(super) fn excerpt(text: &str, byte: usize, end: usize, before: usize) -> (String, usize) {
    // Leave room for a long original quote as well as both omission marks.
    let context = (EXCERPT - 2)
        .saturating_sub(text[byte..end].chars().take(EXCERPT).count())
        .min(before);
    let start = if context == 0 {
        byte
    } else {
        text[..byte]
            .char_indices()
            .rev()
            .nth(context - 1)
            .map_or(0, |(i, _)| i)
    };
    let mut preview = if start == 0 {
        String::new()
    } else {
        "…".to_owned()
    };
    let mut chars = text[start..].chars();
    preview.extend(chars.by_ref().take(EXCERPT - usize::from(start > 0)));
    if chars.next().is_some() {
        preview.pop();
        preview.push('…');
    }
    (
        preview,
        text[start..byte].chars().count() + usize::from(start > 0),
    )
}

// Index updates can put a different message at the same position.
pub fn fingerprint(row: &Row<'_>) -> rusqlite::Result<String> {
    Ok(fingerprint_text(
        row.get_ref(0)?.as_str()?,
        row.get_ref(1)?.as_str()?,
    ))
}

fn fingerprint_text(role: &str, text: &str) -> String {
    let mut hash = DefaultHasher::new();
    role.hash(&mut hash);
    text.hash(&mut hash);
    format!("{:x}", hash.finish())
}

fn rank(s: &Session) -> u8 {
    if s.name_match {
        0
    } else if s.role == "user" {
        1
    } else {
        2
    }
}

fn limit(req: &Value) -> usize {
    req["limit"]
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .unwrap_or(30)
        .clamp(1, 100)
}

fn offset(req: &Value) -> Option<usize> {
    req["offset"]
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .filter(|n| *n <= isize::MAX.unsigned_abs())
}

// Look up only the visible hits. An old or dirty index remains searchable.
fn identify_hits(db: &Connection, rows: &mut [Value]) -> Result<()> {
    if rows.is_empty() || provenance::generation(db)?.is_none() {
        return Ok(());
    }
    let mut stmt = db.prepare(
        "SELECT revision,turn FROM insight_sessions s
         LEFT JOIN insight_turns t ON t.key=s.key AND t.at=?2 WHERE s.key=?1",
    )?;
    for hit in rows {
        let at = if hit["role"] == "name" {
            None
        } else {
            hit["at"].as_u64()
        };
        let mut matches = stmt.query(params![field(hit, "key"), at])?;
        if let Some(row) = matches.next()? {
            if let Some(turn) = row.get::<_, Option<String>>(1)? {
                hit["turn"] = Value::String(turn);
            } else if at.is_some() {
                continue;
            }
            hit["sessionRevision"] = Value::String(row.get(0)?);
        }
    }
    Ok(())
}

pub fn search(db: &Connection, req: &Value) -> Result<Value> {
    let mut filter = Filter::parse(field(req, "q"), Syntax::Search)?;
    let hits = matches(db, &filter)?;
    // When listing all sessions, key, name and time suffice for ranking.
    // Only fetch the remaining strings for the visible page.
    let summaries = !filter.searches_messages()
        && filter.tool.is_empty()
        && filter.repo.is_empty()
        && req["live"].as_array().is_none_or(Vec::is_empty);
    let mut rows = if summaries {
        session_summaries(db)?
    } else {
        sessions(db, req, &mut filter, &hits)?
    };
    let (mut all, mut blocked, mut running, mut completed) = (0usize, 0usize, 0usize, 0usize);
    let state = field(req, "state");
    rows.retain_mut(|s| {
        if !filter.accepts(s) {
            return false;
        }
        // The title controls rank, but the matching message controls the reader.
        s.name_match = filter.name(&s.name);
        if let Some(hit) = hits.get(&s.key) {
            s.count = hit.count;
            s.role = hit.role;
            s.at = hit.at;
        } else if !s.name_match {
            return false;
        } else if !filter.fts.is_empty() {
            s.count = 1;
        }
        all += 1;
        match s.state.as_str() {
            "blocked" => blocked += 1,
            "running" => running += 1,
            "completed" => completed += 1,
            _ => {}
        }
        state.is_empty() || state == "all" || s.state == state
    });
    let counts = json!({"all":all,"blocked":blocked,"running":running,"completed":completed});
    let sort = field(req, "sort");
    rows.sort_unstable_by(|a, b| {
        match sort {
            "name" => a
                .name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase()),
            "oldest" => a.time.cmp(&b.time),
            "recent" => std::cmp::Ordering::Equal,
            _ => rank(a).cmp(&rank(b)),
        }
        .then_with(|| b.time.cmp(&a.time))
        .then_with(|| a.key.cmp(&b.key))
    });
    // Another view can refresh the index between pages, shifting every offset.
    let mut revision = DefaultHasher::new();
    rows.hash(&mut revision);
    let revision = format!("{:x}", revision.finish());
    let start = offset(req).unwrap_or_default().min(rows.len());
    let end = (start + limit(req)).min(rows.len());
    let page = &mut rows[start..end];
    if summaries {
        let mut stmt = db.prepare("SELECT tool,profile,id,cwd FROM sessions WHERE key=?")?;
        for s in page.iter_mut() {
            (s.tool, s.profile, s.id, s.cwd) = stmt.query_row([&s.key], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })?;
        }
    }
    for s in page.iter_mut() {
        s.excerpt = if s.role == "name" {
            s.name.clone()
        } else if let Some(hit) = hits.get(&s.key) {
            let mut stmt = db.prepare_cached("SELECT role,text FROM messages WHERE rowid=?")?;
            let mut messages = stmt.query([hit.rowid])?;
            let row = messages.next()?.context("missing search hit")?;
            s.anchor = fingerprint(row)?;
            let text = row.get_ref(1)?.as_str()?;
            // A single long token can push the match out of a token-based snippet.
            // Keep short single-line hits on the fast path without a second FTS lookup.
            let snippet = if filter.fts.is_empty() {
                text.chars().take(EXCERPT).collect()
            } else if text.len() <= EXCERPT && !text.contains(['\n', '\r']) {
                text.to_owned()
            } else {
                let byte = match_byte(db, &filter.fts, hit.rowid, text, &s.anchor)?;
                s.byte = Some(byte);
                excerpt(text, byte, byte, 8).0
            };
            snippet.split_whitespace().collect::<Vec<_>>().join(" ")
        } else {
            String::new()
        };
    }
    let mut result = json!({"rows":page,"more":end<rows.len(),"counts":counts,"revision":revision});
    if let Some(hits) = result["rows"].as_array_mut()
        && identify_hits(db, hits).is_err()
    {
        result["warnings"] = json!(["Prompt Insights is unavailable. Refresh the session index."]);
    }
    Ok(result)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Direction {
    Earlier,
    Later,
}

fn cursor(offset: usize, byte: usize, direction: Direction) -> Value {
    json!({"offset":offset,"byte":byte,"reverse":direction == Direction::Earlier})
}

// A cursor names the first or last message to include. Byte zero starts
// at that message's leading edge for Later and trailing edge for Earlier.
fn fragment(
    text: &str,
    byte: usize,
    direction: Direction,
    size: usize,
) -> Result<std::ops::Range<usize>> {
    ensure!(byte < text.len());
    let (mut start, mut end) = if direction == Direction::Earlier {
        let end = if byte == 0 { text.len() } else { byte };
        (end.saturating_sub(size), end)
    } else {
        (byte, (byte + size).min(text.len()))
    };
    while !text.is_char_boundary(start) {
        start += 1;
    }
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    Ok(start..end)
}

fn binding(req: &Value, cursor: &Value) -> String {
    let mut hash = DefaultHasher::new();
    // Preserve bindings issued to ordinary readers by older helpers.
    if req["copy"] == true {
        "copy".hash(&mut hash);
    }
    for name in [
        "key",
        "sessionRevision",
        "at",
        "turn",
        "role",
        "anchor",
        "prompts",
        "single",
        "limit",
    ] {
        req[name].hash(&mut hash);
    }
    for name in ["offset", "byte", "reverse"] {
        cursor[name].hash(&mut hash);
    }
    format!("{:x}", hash.finish())
}

// A session may open at any indexed message. A message hit must still identify
// the same occurrence, even if the identical text appears elsewhere.
pub(super) fn turn_anchor(
    db: &Connection,
    key: &str,
    revision: &str,
    at: u64,
    turn: &str,
    role: &str,
) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT role,text FROM messages JOIN insight_turns USING(key,at)
         JOIN insight_sessions USING(key)
         WHERE key=? AND revision=? AND at=? AND turn=? AND role=?",
            params![key, revision, at, turn, role],
            fingerprint,
        )
        .optional()?)
}

fn valid_target(db: &Connection, req: &Value) -> Result<bool> {
    let role = field(req, "role");
    if matches!(role, "" | "name") {
        return Ok(req["turn"].is_null() && req["anchor"].is_null());
    }
    let Some(at) = req["at"].as_u64() else {
        return Ok(false);
    };
    if req["prompts"] == true && role != "user" {
        return Ok(false);
    }
    let actual = turn_anchor(
        db,
        field(req, "key"),
        field(req, "sessionRevision"),
        at,
        field(req, "turn"),
        role,
    )?;
    Ok(actual.is_some() && actual.as_deref() == req["anchor"].as_str())
}

fn verified_read(db: &Connection, req: &Value) -> Result<Value> {
    let key = field(req, "key");
    let revision = field(req, "sessionRevision");
    if revision.is_empty() || key.starts_with("live:") || provenance::generation(db)?.is_none() {
        return Ok(json!({"error":"Refresh saved sessions before opening Prompt Insights."}));
    }
    let session = db
        .query_row(
            "SELECT messages,prompts,stale,ordered FROM insight_sessions WHERE key=? AND revision=?",
            [key, revision],
            |row| {
                Ok((
                    row.get::<_, usize>(0)?,
                    row.get::<_, usize>(1)?,
                    row.get::<_, bool>(2)?,
                    row.get::<_, bool>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((messages, prompts, stale, ordered)) = session else {
        return Ok(json!({"error":"The saved session changed. Open it again."}));
    };
    let single = req["single"] == true;
    if !single && !valid_target(db, req)? {
        return Ok(json!({"error":"The matching message changed. Search again."}));
    }
    let cursor = &req["cursor"];
    let count = if req["prompts"] == true {
        prompts
    } else {
        messages
    };
    if req["copy"] == true && (!single || req["role"] != "user")
        || !cursor.is_null() && cursor["binding"] != binding(req, cursor)
        || !req["offset"].is_null() && (single || offset(req).is_none_or(|pos| pos >= count.max(1)))
        || !req["at"].is_null()
            && req["at"]
                .as_u64()
                .is_none_or(|at| at >= messages.max(1) as u64)
        || !req["byte"].is_null() && req["byte"].as_u64().is_none()
        || !req["single"].is_null() && !req["single"].is_boolean()
    {
        return Ok(json!({"error":"Invalid message position. Open the session again."}));
    }
    let mut page = read_page(db, req)?;
    // Single-turn reads always include the target. Verify its returned identity
    // here so we fetch and hash the full message just once per request.
    if single
        && ["at", "role", "turn", "anchor"]
            .iter()
            .any(|&name| req[name] != page["messages"][0][name])
    {
        return Ok(json!({"error":"The matching message changed. Search again."}));
    }
    for name in ["prev", "next"] {
        if !page[name].is_null() {
            page[name]["binding"] = json!(binding(req, &page[name]));
        }
    }
    page["key"] = json!(key);
    page["sessionRevision"] = json!(revision);
    page["messageCount"] = json!(messages);
    page["promptCount"] = json!(prompts);
    page["stale"] = json!(stale);
    page["ordered"] = json!(ordered);
    Ok(page)
}

pub fn read(db: &Connection, req: &Value) -> Result<Value> {
    if req.get("sessionRevision").is_some()
        || !req["turn"].is_null()
        || req["single"] == true
        || req["copy"] == true
        || !req["cursor"]["binding"].is_null()
    {
        return verified_read(db, req);
    }
    let key = field(req, "key");
    if key.starts_with("live:") {
        return Ok(json!({"messages":[],"more":false,"offset":0}));
    }
    if let Some(expected) = req["anchor"].as_str() {
        let at = req["at"].as_u64().unwrap_or_default();
        let actual = db.query_row(
            "SELECT role,text FROM messages WHERE key=? AND at=?",
            params![key, at],
            fingerprint,
        )?;
        if actual != expected {
            return Ok(json!({"error":"The matching message changed. Search again."}));
        }
    }
    ensure!(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sessions WHERE key=?)",
        [key],
        |r| r.get::<_, bool>(0)
    )?);
    read_page(db, req)
}

fn read_page(db: &Connection, req: &Value) -> Result<Value> {
    use Direction::{Earlier, Later};

    let key = field(req, "key");
    let verified = req["sessionRevision"].is_string();
    let single = req["single"] == true;
    let limit = if single { 1 } else { limit(req) };
    let at = req["at"].as_u64().unwrap_or_default();
    let prompts = req["prompts"] == true;
    let requested = offset(&req["cursor"]).or_else(|| offset(req));
    let direction = if req["cursor"]["reverse"] == true {
        Earlier
    } else {
        Later
    };
    let anchor = if let Some(pos) = requested {
        pos
    } else if prompts {
        db.query_row(
            "SELECT count(*) FROM messages WHERE key=? AND role='user' AND at<?",
            params![key, at],
            |r| r.get::<_, usize>(0),
        )?
    } else {
        usize::try_from(at)?
    };
    let start = if direction == Earlier {
        anchor.saturating_sub(limit - 1)
    } else {
        requested.unwrap_or(anchor.saturating_sub(limit / 2))
    };
    // Select a contiguous window around the match before loading any bodies.
    let mut stmt = db.prepare(if prompts {
        "SELECT at,octet_length(text) FROM messages WHERE key=?1 AND role='user' ORDER BY at LIMIT ?3 OFFSET ?2"
    } else {
        "SELECT at,octet_length(text) FROM messages WHERE key=? AND at>=? ORDER BY at LIMIT ?"
    })?;
    let sizes = stmt
        .query_map(params![key, start, limit + 1], |r| {
            Ok((r.get::<_, usize>(0)?, r.get::<_, usize>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if sizes.is_empty() {
        ensure!(!single);
        let prev = start.checked_sub(1).map(|i| cursor(i, 0, Earlier));
        return Ok(json!({"messages":[],"offset":start,"more":false,"prev":prev}));
    }
    let mut first = (anchor - start).min(sizes.len() - 1);
    let mut last = first;
    let mut bytes = sizes[first].1;
    let page_bytes = if req["copy"] == true {
        ensure!(bytes <= COPY_LIMIT);
        COPY_CHUNK
    } else {
        PAGE_BYTES
    };
    while first > 0 && bytes + sizes[first - 1].1 <= page_bytes {
        first -= 1;
        bytes += sizes[first].1;
    }
    while direction == Later
        && last + 1 < limit.min(sizes.len())
        && bytes + sizes[last + 1].1 <= page_bytes
    {
        last += 1;
        bytes += sizes[last].1;
    }
    let position = start + first;
    let mut prev = (!single && position > 0).then(|| cursor(position - 1, 0, Earlier));
    let mut next = (!single && last + 1 < sizes.len()).then(|| cursor(start + last + 1, 0, Later));
    let mut stmt = db.prepare(if verified {
        "SELECT at,role,text,turn,origin FROM messages LEFT JOIN insight_turns USING(key,at)
         WHERE key=? AND at BETWEEN ? AND ? AND (?=0 OR role='user') ORDER BY at"
    } else {
        "SELECT at,role,text FROM messages WHERE key=? AND at BETWEEN ? AND ?
         AND (?=0 OR role='user') ORDER BY at"
    })?;
    let mut rows = stmt.query(params![key, sizes[first].0, sizes[last].0, prompts])?;
    let mut messages = Vec::new();
    while let Some(row) = rows.next()? {
        let index = row.get::<_, usize>(0)?;
        ensure!(!single || index == usize::try_from(at)?);
        let role = row.get_ref(1)?.as_str()?;
        let text = row.get_ref(2)?.as_str()?;
        let range = if text.len() > page_bytes {
            let byte = if requested.is_none() && index == usize::try_from(at)? {
                req["byte"].as_u64().unwrap_or_default().saturating_sub(128)
            } else {
                req["cursor"]["byte"].as_u64().unwrap_or_default()
            };
            let range = fragment(text, usize::try_from(byte)?, direction, page_bytes)?;
            if range.start > 0 {
                prev = Some(cursor(position, range.start, Earlier));
            }
            if range.end < text.len() {
                next = Some(cursor(position, range.end, Later));
            }
            range
        } else {
            0..text.len()
        };
        let mut message = json!({"at":index,"role":role,"text":&text[range.clone()]});
        if verified {
            message["turn"] = Value::String(row.get(3)?);
            message["origin"] = json!(row.get_ref(4)?.as_str_or_null()?);
            message["anchor"] = Value::String(fingerprint_text(role, text));
            message["start"] = json!(range.start);
            message["end"] = json!(range.end);
            message["total"] = json!(text.len());
        }
        messages.push(message);
    }
    Ok(json!({"messages":messages,"offset":position,"more":next.is_some(),"prev":prev,"next":next}))
}
