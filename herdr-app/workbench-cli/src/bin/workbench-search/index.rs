use crate::history::Part;
use crate::{Source, field, other, private_file, profile_tool, uuid};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::fs::{File, Metadata};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{BufRead, BufReader, ErrorKind, Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

// Raise this when the tables or the parsed text change. The next refresh then
// builds a new index.
const VERSION: i64 = 1;

pub fn current(db: &Connection) -> Result<bool> {
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    Ok(version == VERSION)
}

pub fn schema(db: &Connection) -> Result<()> {
    db.pragma_update(None, "user_version", VERSION)?;
    db.execute_batch("
        CREATE TABLE IF NOT EXISTS parts (
          source TEXT PRIMARY KEY, key TEXT, mark TEXT, time INTEGER, pos INTEGER, edge TEXT, data BLOB);
        CREATE INDEX IF NOT EXISTS split ON parts(key);
        CREATE TABLE IF NOT EXISTS sessions (
          key TEXT PRIMARY KEY, tool TEXT, profile TEXT, id TEXT, cwd TEXT, name TEXT, time INTEGER, path TEXT);
        CREATE TABLE IF NOT EXISTS messages (
          key TEXT, at INTEGER, role TEXT, text TEXT, UNIQUE(key,at));
        CREATE VIRTUAL TABLE IF NOT EXISTS docs USING fts5(text,content=messages,prefix='2 3');
        INSERT INTO docs(docs,rank) VALUES('secure-delete',1);
        CREATE TRIGGER IF NOT EXISTS add_message AFTER INSERT ON messages BEGIN
          INSERT INTO docs(rowid,text) VALUES(new.rowid,new.text);
        END;
        CREATE TRIGGER IF NOT EXISTS drop_message AFTER DELETE ON messages BEGIN
          INSERT INTO docs(docs,rowid,text) VALUES('delete',old.rowid,old.text);
        END;")?;
    Ok(())
}

struct Previous {
    key: String,
    mark: String,
}

#[derive(Default)]
pub struct Report {
    pub warnings: Vec<String>,
    // The start of each source name that this run could not list. Their indexed
    // sessions stay, because a failed read does not prove that a file is gone.
    unread: Vec<String>,
}

impl Report {
    pub fn unread(&mut self, source: String, warning: String) {
        self.unread.push(source);
        self.warnings.push(warning);
    }
}

struct Update<'a> {
    db: &'a Connection,
    old: HashMap<String, Previous>,
    changed: HashSet<String>,
    report: Report,
    more: bool,
}

pub(super) fn stamp(meta: &Metadata) -> String {
    format!(
        "{}:{}:{}:{}:{}",
        meta.dev(),
        meta.ino(),
        meta.mtime(),
        meta.mtime_nsec(),
        meta.len()
    )
}

// A growing file can also have edits in its middle. Check the previous
// bytes of changed files without parsing or storing any raw log records.
fn prefix(file: &mut File, pos: u64) -> Result<DefaultHasher> {
    let mut hash = DefaultHasher::new();
    let mut reader = BufReader::with_capacity(65536, file.take(pos));
    loop {
        let bytes = reader.fill_buf()?;
        if bytes.is_empty() {
            return Ok(hash);
        }
        let n = bytes.len();
        hash.write(bytes);
        reader.consume(n);
    }
}

fn records(db: &Connection, path: &Path, tool: &str) -> Result<(Part, u64, String)> {
    let mut file = private_file(path)?;
    let source = path.to_str().context("source")?;
    let old = db
        .query_row("SELECT pos,edge FROM parts WHERE source=?", [source], |r| {
            Ok((r.get::<_, u64>(0)?, r.get::<_, String>(1)?))
        })
        .optional()?;
    let size = file.metadata()?.len();
    let mut part = Part::default();
    let mut pos = 0;
    let mut hash = DefaultHasher::new();
    if let Some((end, edge)) = old
        && end > 0
        && end < size
        && let previous = prefix(&mut file, end)?
        && format!("{:x}", previous.finish()) == edge
    {
        hash = previous;
        let data: Vec<u8> =
            db.query_row("SELECT data FROM parts WHERE source=?", [source], |r| {
                r.get(0)
            })?;
        part = serde_json::from_slice(&data)?;
        pos = end;
    }
    let names = path.file_name().is_some_and(|n| n == "session_index.jsonl");
    if tool == "claude" {
        part.id = path
            .file_stem()
            .and_then(|s| s.to_str())
            .context("id")?
            .to_owned();
    }
    file.seek(SeekFrom::Start(pos))?;
    let mut reader = BufReader::new((&mut file).take(size - pos));
    let mut bytes = Vec::new();
    while !part.skip {
        bytes.clear();
        let count = reader.read_until(b'\n', &mut bytes)?;
        if count == 0 {
            break;
        }
        if bytes.ends_with(b"\n") {
            pos += u64::try_from(count)?;
            hash.write(&bytes);
        } else {
            pos = 0;
        } // A partial last line can become a different record on the next write.
        let Ok(v) = serde_json::from_slice::<Value>(&bytes) else {
            continue;
        };
        if names {
            if uuid(field(&v, "id")) {
                part.names.insert(
                    field(&v, "id").to_owned(),
                    field(&v, "thread_name").to_owned(),
                );
            }
        } else if tool == "claude" {
            part.claude(&v);
        } else {
            part.codex(&v);
        }
    }
    if part.skip {
        part = Part {
            id: part.id,
            skip: true,
            ..Part::default()
        };
    }
    Ok((part, pos, format!("{:x}", hash.finish())))
}

fn walk(dir: &Path, depth: u8, files: &mut Vec<PathBuf>) -> Result<()> {
    if dir.is_symlink() || !dir.try_exists()? {
        return Ok(());
    }
    let mut complete = true;
    for entry in dir.read_dir()? {
        let Ok((entry, kind)) = entry.and_then(|e| e.file_type().map(|kind| (e, kind))) else {
            complete = false;
            continue;
        };
        if kind.is_dir() && depth > 0 {
            complete &= walk(&entry.path(), depth - 1, files).is_ok();
        } else if kind.is_file() && entry.path().extension().is_some_and(|e| e == "jsonl") {
            files.push(entry.path());
        }
    }
    ensure!(complete);
    Ok(())
}

impl Update<'_> {
    fn store(
        &mut self,
        source: &str,
        key: &str,
        mark: &str,
        time: i64,
        parsed: (Part, u64, String),
    ) -> Result<()> {
        if let Some(old) = self.old.remove(source) {
            self.changed.insert(old.key);
        }
        self.changed.insert(key.to_owned());
        let (part, pos, edge) = parsed;
        self.db
            .prepare_cached("INSERT OR REPLACE INTO parts VALUES(?,?,?,?,?,?,?)")?
            .execute(params![
                source,
                key,
                mark,
                time,
                pos,
                edge,
                serde_json::to_vec(&part)?
            ])?;
        Ok(())
    }

    fn logs(&mut self, home: &Path) -> Result<()> {
        for dir in home.read_dir()? {
            let dir = dir?;
            let kind = dir.file_type()?;
            if !kind.is_dir() && !kind.is_symlink() {
                continue;
            }
            let name = dir.file_name();
            let Some(profile) = name.to_str().and_then(|s| s.strip_prefix('.')) else {
                continue;
            };
            let Some(tool) = profile_tool(profile) else {
                continue;
            };
            let mut files = Vec::new();
            let root = dir.path();
            if kind.is_symlink() {
                if root.is_dir() {
                    self.report
                        .warnings
                        .push(format!("~/.{profile} is a link, so search skips it."));
                }
                continue;
            }
            for (subdir, depth) in if tool == "claude" {
                &[("projects", 1)][..]
            } else {
                &[("sessions", 3), ("archived_sessions", 3)]
            } {
                let dir = root.join(subdir);
                if walk(&dir, *depth, &mut files).is_err() {
                    self.report.unread(
                        format!("{}/", dir.display()),
                        format!("Could not read all {profile} sessions."),
                    );
                }
            }
            if tool == "codex" {
                files.push(root.join("session_index.jsonl"));
            }
            for path in files {
                let Some(source) = path.to_str() else {
                    continue;
                };
                let meta = match path.symlink_metadata() {
                    Ok(m) if m.is_file() && m.nlink() == 1 => m,
                    Ok(_) => continue,
                    Err(e) if e.kind() == ErrorKind::NotFound => continue,
                    Err(_) => {
                        self.old.remove(source);
                        self.report
                            .warnings
                            .push(format!("A {profile} file is unavailable."));
                        continue;
                    }
                };
                let mark = stamp(&meta);
                if self.old.get(source).is_some_and(|old| old.mark == mark) {
                    self.old.remove(source);
                    continue;
                }
                let Ok(parsed) = records(self.db, &path, tool) else {
                    self.old.remove(source);
                    self.report
                        .warnings
                        .push(format!("A {profile} transcript could not be read."));
                    continue;
                };
                let key = if path.ends_with("session_index.jsonl") {
                    profile.to_owned()
                } else if uuid(&parsed.0.id) {
                    format!("{profile}:{}", parsed.0.id)
                } else {
                    String::new()
                };
                let time = meta.mtime() * 1000 + meta.mtime_nsec() / 1_000_000;
                self.store(source, &key, &mark, time, parsed)?;
            }
        }
        Ok(())
    }

    fn adapters(&mut self, home: &Path, stage: &str) -> Result<()> {
        let tool = (stage == "exports").then_some("grok");
        let sources = other::sources(home, tool, Some(self.db), &mut self.report);
        let mut pending = Vec::new();
        for s in &sources {
            let key = format!("{}:{}", s.tool, s.id);
            let Ok(meta) = s.path.symlink_metadata() else {
                continue;
            };
            if !meta.is_file() || meta.nlink() != 1 {
                continue;
            }
            let path = s.path.to_str().context("source")?;
            // Grok can write prompts or replies without touching meta.json.
            let mut revision = DefaultHasher::new();
            s.prompts.hash(&mut revision);
            if s.needs_export() {
                for file in ["session.sqlite", "session.sqlite-wal"] {
                    let meta = s.path.with_file_name(file).symlink_metadata().ok();
                    meta.as_ref().map(stamp).hash(&mut revision);
                }
            }
            let mark = format!(
                "{}:{}:{}:{}:{}:{}:{}",
                stamp(&meta),
                s.time,
                s.resumable,
                revision.finish(),
                s.cwd,
                s.name,
                path
            );
            if self.old.get(&key).is_some_and(|old| old.mark == mark) {
                self.old.remove(&key);
            } else if stage == "main" && s.needs_export() {
                self.more = true;
                // A terminal can keep its latest results while exports are loading.
                if self.old.remove(&key).is_none() {
                    self.store(
                        &key,
                        &key,
                        "pending",
                        s.time,
                        (with_prompts(s), 0, String::new()),
                    )?;
                }
            } else {
                pending.push((key, mark, s));
            }
        }
        let batch: Vec<_> = pending.iter().map(|(_, _, s)| *s).collect();
        let messages = other::messages(&batch);
        ensure!(messages.len() == pending.len());
        for ((key, mut mark, s), result) in pending.into_iter().zip(messages) {
            let mut part = source_part(s);
            match result {
                Ok(Some(turns)) => {
                    for (role, text) in turns {
                        part.push(&role, text, "");
                        if part.skip {
                            break;
                        }
                    }
                }
                Ok(None) => part.skip = true,
                Err(_) => {
                    self.report
                        .warnings
                        .push(format!("Some {} history is unavailable.", s.tool));
                    part = self.earlier(&key, s)?.unwrap_or_else(|| with_prompts(s));
                    mark.clear();
                }
            }
            self.store(&key, &key, &mark, s.time, (part, 0, String::new()))?;
        }
        Ok(())
    }

    // The messages of the last good export, with the current name and folder.
    fn earlier(&self, key: &str, source: &Source) -> Result<Option<Part>> {
        let data: Option<Vec<u8>> = self
            .db
            .query_row("SELECT data FROM parts WHERE source=?", [key], |r| r.get(0))
            .optional()?;
        let Some(data) = data else { return Ok(None) };
        let old: Part = serde_json::from_slice(&data)?;
        Ok(old
            .turns
            .iter()
            .any(|t| t.role == "assistant")
            .then(|| Part {
                turns: old.turns,
                ..source_part(source)
            }))
    }

    fn finish(mut self, stage: &str) -> Result<Value> {
        for (source, old) in self.old {
            if stage == "exports" && !source.starts_with("grok:")
                || self.report.unread.iter().any(|p| source.starts_with(p))
            {
                continue;
            }
            self.db
                .prepare_cached("DELETE FROM parts WHERE source=?")?
                .execute([source])?;
            self.changed.insert(old.key);
        }
        let mut names = HashMap::new();
        for row in self
            .db
            .prepare("SELECT key,data FROM parts WHERE key<>'' AND instr(key,':')=0")?
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
            })?
        {
            let (profile, data) = row?;
            names.insert(profile, serde_json::from_slice::<Part>(&data)?.names);
        }
        let changed = !self.changed.is_empty();
        let mut dirty = HashSet::new();
        for key in self.changed {
            if key.contains(':') {
                dirty.insert(key);
            } else if !key.is_empty() {
                let mut keys = self
                    .db
                    .prepare("SELECT DISTINCT key FROM parts WHERE key LIKE ?")?;
                for key in keys.query_map([format!("{key}:%")], |r| r.get::<_, String>(0))? {
                    dirty.insert(key?);
                }
            }
        }
        for key in dirty {
            if let Some((profile, id)) = key.split_once(':') {
                let name = names.get(profile).and_then(|map| map.get(id));
                rebuild(self.db, &key, profile, id, name)?;
            }
        }
        let mut warnings = self.report.warnings;
        warnings.sort();
        warnings.dedup();
        Ok(json!({"changed":changed,"more":self.more,"warnings":warnings}))
    }
}

fn source_part(source: &Source) -> Part {
    Part {
        id: source.id.clone(),
        cwd: source.cwd.clone(),
        name: source.name.clone(),
        ..Part::default()
    }
}

fn with_prompts(source: &Source) -> Part {
    let mut part = source_part(source);
    for text in &source.prompts {
        part.push("user", text.clone(), "");
        if part.skip {
            break;
        }
    }
    part
}

fn rebuild(
    db: &Connection,
    key: &str,
    profile: &str,
    id: &str,
    name: Option<&String>,
) -> Result<()> {
    let tool = profile_tool(profile).unwrap_or(profile);
    let mut parts = Vec::new();
    let mut files =
        db.prepare_cached("SELECT source,time,data FROM parts WHERE key=? ORDER BY source")?;
    for row in files.query_map([key], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, Vec<u8>>(2)?,
        ))
    })? {
        let (source, time, data) = row?;
        parts.push((source, time, serde_json::from_slice::<Part>(&data)?));
    }
    let mut seen = HashSet::new();
    let turns: Vec<_> = parts
        .iter()
        .flat_map(|(_, _, part)| part.messages())
        .filter(|m| m.id.is_empty() || seen.insert(&m.id))
        .collect();
    let first = turns.iter().find(|m| m.role == "user");
    let remove =
        parts.iter().any(|p| p.2.skip) || first.is_none() && matches!(tool, "claude" | "codex");
    if remove || parts.is_empty() {
        db.prepare_cached("DELETE FROM messages WHERE key=?")?
            .execute([key])?;
        db.prepare_cached("DELETE FROM sessions WHERE key=?")?
            .execute([key])?;
        return Ok(());
    }
    let (path, time, part) = parts.iter().max_by_key(|part| part.1).context("source")?;
    let title = name
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            parts
                .iter()
                .rev()
                .map(|p| &p.2.name)
                .find(|n| !n.trim().is_empty())
        })
        .or_else(|| (!part.fallback.is_empty()).then_some(&part.fallback))
        .or_else(|| first.map(|m| &m.text))
        .map_or(tool, String::as_str);
    let title = title
        .trim()
        .chars()
        .take(160)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    db.prepare_cached("INSERT OR REPLACE INTO sessions VALUES(?,?,?,?,?,?,?,?)")?
        .execute(params![key, tool, profile, id, part.cwd, title, time, path])?;
    // Preserve the unchanged prefix of a split or extended rollout and its FTS entries.
    let mut old = db.prepare_cached("SELECT role,text FROM messages WHERE key=? ORDER BY at")?;
    let mut rows = old.query([key])?;
    let mut same = 0;
    for turn in &turns {
        let Some(row) = rows.next()? else {
            break;
        };
        if row.get_ref(0)?.as_str()? != turn.role || row.get_ref(1)?.as_str()? != turn.text {
            break;
        }
        same += 1;
    }
    drop(rows);
    db.prepare_cached("DELETE FROM messages WHERE key=? AND at>=?")?
        .execute(params![key, same])?;
    let mut insert = db.prepare_cached("INSERT INTO messages VALUES(?,?,?,?)")?;
    for (at, m) in turns.iter().enumerate().skip(same) {
        insert.execute(params![key, at, m.role, m.text])?;
    }
    Ok(())
}

pub fn refresh(home: &Path, db: &mut Connection, stage: &str) -> Result<Value> {
    db.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA secure_delete=ON;",
    )?;
    let setup = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if !current(&setup)? {
        setup.execute_batch(
            "DROP TABLE IF EXISTS docs; DROP TABLE IF EXISTS messages; DROP TABLE IF EXISTS sessions;
             DROP TABLE IF EXISTS parts; DROP TABLE IF EXISTS grok_inputs;",
        )?;
        schema(&setup)?;
    }
    setup.commit()?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let old = tx
        .prepare("SELECT source,key,mark FROM parts")?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                Previous {
                    key: r.get(1)?,
                    mark: r.get(2)?,
                },
            ))
        })?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    let mut update = Update {
        db: &tx,
        old,
        changed: HashSet::new(),
        report: Report::default(),
        more: false,
    };
    if stage != "exports" {
        update.logs(home)?;
    }
    update.adapters(home, stage)?;
    let result = update.finish(stage)?;
    tx.commit()?;
    Ok(result)
}
