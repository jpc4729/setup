use crate::{field, profile_tool, uuid};
use anyhow::{Result, ensure};
use rusqlite::{Connection, Row, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::time::{SystemTime, UNIX_EPOCH};

// Even six-byte JSON escapes stay well below Herdr's 8 MiB exec limit.
const PAGE_BYTES: usize = 64 * 1024;

#[derive(Default, Hash, Serialize)]
pub struct Session {
    pub key: String,
    pub tool: String,
    pub profile: String,
    pub id: String,
    pub cwd: String,
    name: String,
    time: i64,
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

pub fn session(row: &Row<'_>) -> rusqlite::Result<Session> {
    Ok(Session {
        key: row.get("key")?,
        tool: row.get("tool")?,
        profile: row.get("profile")?,
        id: row.get("id")?,
        cwd: row.get("cwd")?,
        name: row.get("name")?,
        time: row.get("time")?,
        role: "name",
        ..Session::default()
    })
}

fn sessions(db: &Connection, req: &Value, filter: &Filter) -> Result<HashMap<String, Session>> {
    let mut stmt = db.prepare("SELECT * FROM sessions")?;
    let mut all = HashMap::new();
    for row in stmt.query_map([], session)? {
        let s = row?;
        all.insert(s.key.clone(), s);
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
        s.time = s.time.max(live["time"].as_i64().unwrap_or_default());
        // A terminal rename must not hide a match on the saved title.
        if !name.is_empty() && (filter.name(name) || !filter.name(&s.name)) {
            s.name = name.to_owned();
        }
    }
    Ok(all)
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

impl Filter {
    fn parse(q: &str) -> Result<Self> {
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
            if let Some((prefix, value)) = token.split_once(':') {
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
    fn match_names(&mut self, db: &Connection, req: &Value) -> Result<()> {
        if self.fts.is_empty() || !self.role.is_empty() {
            return Ok(());
        }
        db.execute_batch(
            "CREATE VIRTUAL TABLE temp.names USING fts5(name);
             INSERT INTO names SELECT DISTINCT name FROM sessions;",
        )?;
        let mut insert = db.prepare("INSERT INTO names VALUES(?)")?;
        for live in req["live"].as_array().into_iter().flatten() {
            insert.execute([field(live, "name")])?;
        }
        self.names = db
            .prepare("SELECT name FROM names WHERE names MATCH ?")?
            .query_map([&self.fts], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(())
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
    if filter.fts.is_empty() && filter.role.is_empty() {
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

// Index updates can put a different message at the same position.
fn fingerprint(row: &Row<'_>) -> rusqlite::Result<String> {
    let mut hash = DefaultHasher::new();
    row.get_ref(0)?.as_str()?.hash(&mut hash);
    row.get_ref(1)?.as_str()?.hash(&mut hash);
    Ok(format!("{:x}", hash.finish()))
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

pub fn search(db: &Connection, req: &Value) -> Result<Value> {
    let mut filter = Filter::parse(field(req, "q"))?;
    filter.match_names(db, req)?;
    let hits = matches(db, &filter)?;
    let mut rows = Vec::new();
    let mut counts = json!({"all":0,"blocked":0,"running":0,"completed":0});
    let state = field(req, "state");
    for mut s in sessions(db, req, &filter)?.into_values() {
        if !filter.accepts(&s) {
            continue;
        }
        // The title controls rank, but the matching message controls the reader.
        s.name_match = filter.name(&s.name);
        if let Some(hit) = hits.get(&s.key) {
            s.count = hit.count;
            s.role = hit.role;
            s.at = hit.at;
        } else if !s.name_match {
            continue;
        } else if !filter.fts.is_empty() {
            s.count = 1;
        }
        counts["all"] = json!(counts["all"].as_u64().unwrap_or_default() + 1);
        if matches!(s.state.as_str(), "blocked" | "running" | "completed") {
            counts[&s.state] = json!(counts[&s.state].as_u64().unwrap_or_default() + 1);
        }
        if state.is_empty() || state == "all" || s.state == state {
            rows.push(s);
        }
    }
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
    for s in page.iter_mut() {
        s.excerpt = if s.role == "name" {
            s.name.clone()
        } else if let Some(hit) = hits.get(&s.key) {
            s.anchor = db.query_row(
                "SELECT role,text FROM messages WHERE rowid=?",
                [hit.rowid],
                fingerprint,
            )?;
            let snippet: String = if filter.fts.is_empty() {
                db.query_row(
                    "SELECT substr(text,1,220) FROM messages WHERE rowid=?",
                    [hit.rowid],
                    |r| r.get(0),
                )?
            } else {
                // Find the first matched byte with FTS's own tokenizer. Only
                // messages too large for a single page need this extra work.
                let (snippet, byte) = db.query_row(
                    "SELECT snippet(docs,0,'','','…',24), CASE WHEN octet_length(text)>?3
                     THEN instr(CAST(highlight(docs,0,?4,'') AS BLOB),CAST(?4 AS BLOB))-1 END
                     FROM docs WHERE docs MATCH ?1 AND rowid=?2",
                    params![
                        filter.fts,
                        hit.rowid,
                        PAGE_BYTES,
                        format!("\x01{}\x02", s.anchor)
                    ],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?;
                s.byte = byte;
                snippet
            };
            snippet
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(300)
                .collect()
        } else {
            String::new()
        };
    }
    Ok(json!({"rows":page,"more":end<rows.len(),"counts":counts,"revision":revision}))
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
fn fragment(text: &str, byte: usize, direction: Direction) -> Result<std::ops::Range<usize>> {
    ensure!(byte < text.len());
    let (mut start, mut end) = if direction == Direction::Earlier {
        let end = if byte == 0 { text.len() } else { byte };
        (end.saturating_sub(PAGE_BYTES), end)
    } else {
        (byte, (byte + PAGE_BYTES).min(text.len()))
    };
    while !text.is_char_boundary(start) {
        start += 1;
    }
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    Ok(start..end)
}

pub fn read(db: &Connection, req: &Value) -> Result<Value> {
    use Direction::{Earlier, Later};

    let key = field(req, "key");
    if key.starts_with("live:") {
        return Ok(json!({"messages":[],"more":false,"offset":0}));
    }
    let limit = limit(req);
    let at = req["at"].as_u64().unwrap_or_default();
    if let Some(expected) = req["anchor"].as_str() {
        let actual = db.query_row(
            "SELECT role,text FROM messages WHERE key=? AND at=?",
            params![key, at],
            fingerprint,
        )?;
        if actual != expected {
            return Ok(json!({"error":"The matching message changed. Search again."}));
        }
    }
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
    ensure!(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sessions WHERE key=?)",
        [key],
        |r| r.get::<_, bool>(0)
    )?);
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
        let prev = start.checked_sub(1).map(|i| cursor(i, 0, Earlier));
        return Ok(json!({"messages":[],"offset":start,"more":false,"prev":prev}));
    }
    let mut first = (anchor - start).min(sizes.len() - 1);
    let mut last = first;
    let mut bytes = sizes[first].1;
    while first > 0 && bytes + sizes[first - 1].1 <= PAGE_BYTES {
        first -= 1;
        bytes += sizes[first].1;
    }
    while direction == Later
        && last + 1 < limit.min(sizes.len())
        && bytes + sizes[last + 1].1 <= PAGE_BYTES
    {
        last += 1;
        bytes += sizes[last].1;
    }
    let position = start + first;
    let mut prev = position.checked_sub(1).map(|i| cursor(i, 0, Earlier));
    let mut next = (last + 1 < sizes.len()).then(|| cursor(start + last + 1, 0, Later));
    let mut stmt = db.prepare(
        "SELECT at,role,text FROM messages WHERE key=? AND at BETWEEN ? AND ?
         AND (?=0 OR role='user') ORDER BY at",
    )?;
    let mut rows = stmt.query(params![key, sizes[first].0, sizes[last].0, prompts])?;
    let mut messages = Vec::new();
    while let Some(row) = rows.next()? {
        let index = row.get::<_, usize>(0)?;
        let role = row.get_ref(1)?.as_str()?;
        let mut text = row.get_ref(2)?.as_str()?;
        if text.len() > PAGE_BYTES {
            let byte = if requested.is_none() && index == usize::try_from(at)? {
                req["byte"].as_u64().unwrap_or_default().saturating_sub(128)
            } else {
                req["cursor"]["byte"].as_u64().unwrap_or_default()
            };
            let range = fragment(text, usize::try_from(byte)?, direction)?;
            if range.start > 0 {
                prev = Some(cursor(position, range.start, Earlier));
            }
            if range.end < text.len() {
                next = Some(cursor(position, range.end, Later));
            }
            text = &text[range];
        }
        messages.push(json!({"at":index,"role":role,"text":text}));
    }
    Ok(json!({"messages":messages,"offset":position,"more":next.is_some(),"prev":prev,"next":next}))
}
