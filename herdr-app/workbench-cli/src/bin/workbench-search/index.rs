use crate::history::{Lineage, Part, Turn};
use crate::{Source, field, other, private_file, profile_tool, provenance, uuid};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{File, Metadata};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{BufRead, BufReader, ErrorKind, Read, Seek, SeekFrom, Write};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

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

// Upgrade existing search caches in place. Replacing the schema would discard
// unrelated Prompt Insights feedback. Old helpers write INSERT OR REPLACE,
// which normally skips the delete trigger on the displaced session.
fn prepare_titles(db: &Connection) -> Result<()> {
    if db.table_exists(None, "titles")? {
        return Ok(());
    }
    db.execute_batch(
        "CREATE VIRTUAL TABLE titles USING fts5(name,content=sessions,prefix='2 3',columnsize=0);
         INSERT INTO titles(titles,rank) VALUES('secure-delete',1);
         INSERT INTO titles(titles) VALUES('rebuild');
         CREATE TRIGGER title_replace BEFORE INSERT ON sessions BEGIN
           INSERT INTO titles(titles,rowid,name)
             SELECT 'delete',rowid,name FROM sessions WHERE key=new.key;
         END;
         CREATE TRIGGER title_insert AFTER INSERT ON sessions BEGIN
           INSERT INTO titles(rowid,name) VALUES(new.rowid,new.name);
         END;
         CREATE TRIGGER title_update AFTER UPDATE OF name ON sessions WHEN old.name IS NOT new.name BEGIN
           INSERT INTO titles(titles,rowid,name) VALUES('delete',old.rowid,old.name);
           INSERT INTO titles(rowid,name) VALUES(new.rowid,new.name);
         END;
         CREATE TRIGGER title_delete AFTER DELETE ON sessions BEGIN
           INSERT INTO titles(titles,rowid,name) VALUES('delete',old.rowid,old.name);
         END;",
    )?;
    Ok(())
}

struct Previous {
    key: String,
    mark: String,
}

impl Previous {
    fn unchanged(&self, source: &Source, mark: &str) -> bool {
        if self.mark == mark {
            return true;
        }
        // A project log has a shared five-field file stamp, followed by
        // this session's own time, prompt digest, metadata and path.
        source.tool == "grok"
            && !source.needs_export()
            && same_file(&self.mark, mark)
            && self.mark.splitn(6, ':').nth(5) == mark.splitn(6, ':').nth(5)
    }
}

#[derive(Default)]
pub struct Report {
    pub warnings: Vec<String>,
    pub grok_offline: bool,
    pub replaced: HashSet<String>,
    // The start of each source name that this run could not list. Their indexed
    // sessions stay, because a failed read does not prove that a file is gone.
    unread: Vec<String>,
}

impl Report {
    pub fn unread(&mut self, source: String, warning: String) {
        self.unread.push(source);
        self.warnings.push(warning);
    }

    fn unavailable(&self, source: &str) -> bool {
        self.unread.iter().any(|p| source.starts_with(p))
    }
}

struct Update<'a> {
    db: &'a Connection,
    old: HashMap<String, Previous>,
    names: HashMap<String, BTreeMap<String, String>>,
    changed: HashSet<String>,
    stale: HashSet<String>,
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

// The device and inode identify the file even when its contents change.
pub(super) fn same_file(old: &str, new: &str) -> bool {
    old.split(':').take(2).eq(new.split(':').take(2))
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
    let mut part = Part::fresh();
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

fn log_folders(tool: &str) -> &'static [(&'static str, u8)] {
    if tool == "claude" {
        &[("projects", 1)]
    } else {
        &[("sessions", 3), ("archived_sessions", 3)]
    }
}

fn matches_index(
    db: &Connection,
    source: &str,
    mark: &str,
    (part, pos, edge): &(Part, u64, String),
) -> Result<bool> {
    let Some(data) = db
        .prepare_cached("SELECT data FROM parts WHERE source=? AND mark=? AND pos=? AND edge=?")?
        .query_row(params![source, mark, pos, edge], |r| r.get::<_, Vec<u8>>(0))
        .optional()?
    else {
        return Ok(false);
    };
    let current = serde_json::to_vec(part)?;
    if current == data {
        return Ok(true);
    }
    // Older helpers omitted these fields. Compare without inferring
    // ancestry for a legacy turn or changing the newly parsed part.
    let prior: Part = serde_json::from_slice(&data)?;
    let mut normalized: Part = serde_json::from_slice(&current)?;
    if prior.lineage == Lineage::Unknown {
        normalized.lineage = Lineage::Unknown;
    }
    if prior.ordered.is_none() {
        normalized.ordered = None;
    }
    Ok(serde_json::to_vec(&normalized)? == serde_json::to_vec(&prior)?)
}

// A split can change sessions without changing its filename, size or mtime.
fn codex_id(path: &Path) -> Result<String> {
    for record in other::records(private_file(path)?) {
        let row = record?;
        if row["type"] == "session_meta" {
            let id = field(&row["payload"], "id");
            if !id.is_empty() {
                return Ok(id.to_owned());
            }
        }
    }
    Ok(String::new())
}

// Read every contributor and check the headers of other possible splits.
pub(super) fn verify_logs(home: &Path, db: &Connection, key: &str) -> Result<()> {
    let (profile, id) = key.split_once(':').context("session")?;
    let tool = profile_tool(profile).context("profile")?;
    ensure!(uuid(id));
    let root = home.join(format!(".{profile}"));
    ensure!(!root.is_symlink());
    let mut files = Vec::new();
    for (dir, depth) in log_folders(tool) {
        walk(&root.join(dir), *depth, &mut files)?;
    }
    let names = root.join("session_index.jsonl");
    if tool == "codex" && names.try_exists()? {
        files.push(names.clone());
    }
    let mut remaining = db
        .prepare("SELECT source FROM parts WHERE key=? OR key=?")?
        .query_map([key, profile], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<HashSet<_>>>()?;
    ensure!(!remaining.is_empty());
    let mut previous = db.prepare("SELECT mark FROM parts WHERE source=?")?;
    for path in files {
        if tool == "claude" && path.file_stem().is_none_or(|name| name != id) {
            continue;
        }
        let source = path.to_str().context("source")?;
        let meta = path.symlink_metadata()?;
        ensure!(meta.mode() & 0o444 != 0);
        let mark = stamp(&meta);
        if !remaining.remove(source) {
            ensure!(tool == "codex" && path != names);
            ensure!(codex_id(&path)? != id);
            continue;
        }
        // A matching size forces records() to parse from byte zero.
        ensure!(previous.query_row([source], |r| r.get::<_, String>(0))? == mark);
        let parsed = records(db, &path, tool)?;
        ensure!(matches_index(db, source, &mark, &parsed)?);
        ensure!(stamp(&path.symlink_metadata()?) == mark);
    }
    ensure!(remaining.is_empty());
    Ok(())
}

fn adapter_mark(s: &Source, meta: &Metadata, report: &Report) -> Result<String> {
    // Grok can write prompts or replies without touching meta.json.
    let mut revision = DefaultHasher::new();
    s.prompts.hash(&mut revision);
    if s.needs_export() {
        if report.grok_offline {
            "offline".hash(&mut revision);
        }
        for file in ["session.sqlite", "session.sqlite-wal"] {
            let meta = s.path.with_file_name(file).symlink_metadata().ok();
            meta.as_ref().map(stamp).hash(&mut revision);
        }
    }
    Ok(format!(
        "{}:{}:{}:{}:{}:{}:{}",
        stamp(meta),
        s.time,
        s.resumable,
        revision.finish(),
        s.cwd,
        s.name,
        s.path.to_str().context("source")?
    ))
}

fn adapter_data(s: &Source, messages: Option<other::Messages>) -> Result<Vec<u8>> {
    let mut part = source_part(s);
    if let Some(messages) = messages {
        for (role, text) in messages {
            part.push(&role, text, "");
            if part.skip {
                break;
            }
        }
        if s.needs_export() && !part.skip {
            other::merge_prompts(&mut part, &s.prompts);
        } else if s.tool == "grok" {
            part.exported_turns = Some(0);
        }
    } else {
        part.skip = true;
    }
    Ok(serde_json::to_vec(&part)?)
}

fn revision(db: &Connection, key: &str) -> Result<Option<String>> {
    Ok(db
        .prepare_cached("SELECT revision FROM insight_sessions WHERE key=?")?
        .query_row([key], |r| r.get(0))
        .optional()?)
}

struct Export {
    mark: String,
    previous: Option<String>,
    revision: Option<String>,
    location: Option<(u64, usize)>,
}

// Keep only offsets between batches. A single anonymous file lets the final
// transaction publish all parts and their search and insight rows together.
#[derive(Default)]
struct Exports {
    entries: HashMap<String, Export>,
    file: Option<File>,
}

impl Exports {
    fn plan(&mut self, home: &Path, db: &mut Connection) -> Result<Vec<Source>> {
        let mut pending = Vec::new();
        let tx = db.transaction()?;
        let indexed = current(&tx)?;
        let inputs = (indexed && tx.table_exists(None, "grok_inputs")?).then_some(&*tx);
        let revisions = indexed && tx.table_exists(None, "insight_sessions")?;
        let mut report = Report::default();
        for s in other::export_candidates(home, inputs, &mut report) {
            if !s.needs_export() || report.grok_offline {
                continue;
            }
            let key = format!("grok:{}", s.id);
            let previous = if indexed {
                tx.prepare_cached("SELECT mark FROM parts WHERE source=?")?
                    .query_row([&key], |r| r.get::<_, String>(0))
                    .optional()?
            } else {
                None
            };
            if previous.is_some() && report.unavailable(&key) {
                continue;
            }
            let Ok(meta) = s.path.symlink_metadata() else {
                continue;
            };
            if !meta.is_file() || meta.nlink() != 1 {
                continue;
            }
            let mark = adapter_mark(&s, &meta, &report)?;
            if previous.as_ref() == Some(&mark) {
                continue;
            }
            let revision = if revisions {
                revision(&tx, &key)?
            } else {
                None
            };
            self.entries.insert(
                s.id.clone(),
                Export {
                    mark,
                    previous,
                    revision,
                    location: None,
                },
            );
            pending.push(s);
        }
        tx.commit()?;
        Ok(pending)
    }

    fn prepare(home: &Path, db: &mut Connection) -> Result<Self> {
        let mut exports = Self::default();
        let pending = exports.plan(home, db)?;
        if pending.is_empty() {
            return Ok(exports);
        }
        let mut file = tempfile::tempfile()?;
        let deadline = Instant::now() + Duration::from_secs(90);
        for batch in pending.chunks(4) {
            if Instant::now() >= deadline {
                break;
            }
            let results = other::export_batch(batch, deadline);
            for (s, result) in batch.iter().zip(results) {
                let Ok(messages) = result else { continue };
                let bytes = adapter_data(s, messages)?;
                let entry = exports.entries.get_mut(&s.id).context("export")?;
                entry.location = Some((file.stream_position()?, bytes.len()));
                file.write_all(&bytes)?;
            }
        }
        exports.file = Some(file);
        Ok(exports)
    }

    fn data(&mut self, id: &str, mark: &str) -> Result<Option<Vec<u8>>> {
        let Some((offset, size)) = self
            .entries
            .get(id)
            .filter(|e| e.mark == mark)
            .and_then(|e| e.location)
        else {
            return Ok(None);
        };
        let file = self.file.as_mut().context("export")?;
        file.seek(SeekFrom::Start(offset))?;
        let mut bytes = vec![0; size];
        file.read_exact(&mut bytes)?;
        Ok(Some(bytes))
    }
}

impl Update<'_> {
    fn store(
        &mut self,
        source: &str,
        key: &str,
        mark: &str,
        time: i64,
        parsed: (Vec<u8>, u64, String),
    ) -> Result<()> {
        if let Some(old) = self.old.remove(source) {
            self.changed.insert(old.key);
        }
        self.changed.insert(key.to_owned());
        let (data, pos, edge) = parsed;
        self.db
            .prepare_cached("INSERT OR REPLACE INTO parts VALUES(?,?,?,?,?,?,?)")?
            .execute(params![source, key, mark, time, pos, edge, data])?;
        Ok(())
    }

    fn logs(&mut self, home: &Path) -> Result<()> {
        // Review can detect edits with the same size and modification time.
        // Recheck stale sessions and their shared title file before recovery.
        let recheck = self
            .db
            .prepare(
                "SELECT key FROM insight_sessions WHERE stale=1
                 UNION SELECT profile FROM insight_sessions JOIN sessions USING(key) WHERE stale=1",
            )?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<HashSet<_>>>()?;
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
            for (subdir, depth) in log_folders(tool) {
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
                        self.report.unread(
                            source.to_owned(),
                            format!("A {profile} file is unavailable."),
                        );
                        continue;
                    }
                };
                if meta.mode() & 0o444 == 0 || meta.uid() != rustix::process::getuid().as_raw() {
                    self.report.unread(
                        source.to_owned(),
                        format!("A {profile} file is unavailable."),
                    );
                    continue;
                }
                let mark = stamp(&meta);
                let matching = self.old.get(source).filter(|old| old.mark == mark);
                if matching.is_some_and(|old| !recheck.contains(&old.key)) {
                    // Another session's split may now belong to a stale session.
                    if tool != "codex"
                        || !recheck.contains(profile)
                        || codex_id(&path)
                            .is_ok_and(|id| !recheck.contains(&format!("{profile}:{id}")))
                    {
                        self.old.remove(source);
                        continue;
                    }
                }
                let Ok(parsed) = records(self.db, &path, tool) else {
                    self.report.unread(
                        source.to_owned(),
                        format!("A {profile} transcript could not be read."),
                    );
                    continue;
                };
                if matching.is_some() && matches_index(self.db, source, &mark, &parsed)? {
                    self.old.remove(source);
                    continue;
                }
                let key = if path.ends_with("session_index.jsonl") {
                    profile.to_owned()
                } else if uuid(&parsed.0.id) {
                    format!("{profile}:{}", parsed.0.id)
                } else {
                    String::new()
                };
                let time = meta.mtime() * 1000 + meta.mtime_nsec() / 1_000_000;
                let (part, pos, edge) = parsed;
                self.store(
                    source,
                    &key,
                    &mark,
                    time,
                    (serde_json::to_vec(&part)?, pos, edge),
                )?;
            }
        }
        Ok(())
    }

    fn adapters(&mut self, home: &Path, stage: &str, mut exports: Exports) -> Result<()> {
        let tool = (stage == "exports").then_some("grok");
        let sources = other::sources(home, tool, Some(self.db), &mut self.report);
        for s in &sources {
            let key = format!("{}:{}", s.tool, s.id);
            if self.report.replaced.contains(&key) {
                self.db
                    .prepare_cached("INSERT OR IGNORE INTO insight_changes VALUES(?)")?
                    .execute([&key])?;
            }
            if self.report.unavailable(&key) {
                self.stale.insert(key.clone());
                if self.old.contains_key(&key) {
                    continue;
                }
            }
            let Ok(meta) = s.path.symlink_metadata() else {
                self.report
                    .unread(key, format!("Some {} history is unavailable.", s.tool));
                continue;
            };
            if !meta.is_file() || meta.nlink() != 1 {
                continue;
            }
            let mut mark = adapter_mark(s, &meta, &self.report)?;
            let offline = s.needs_export() && self.report.grok_offline;
            if offline {
                self.stale.insert(key.clone());
            }
            let old = self.old.get(&key);
            if old.is_some_and(|old| old.unchanged(s, &mark)) {
                self.old.remove(&key);
                continue;
            }
            if stage == "main" && s.needs_export() && !offline {
                self.more = true;
                self.stale.insert(key.clone());
                // A terminal can keep its latest results while exports are loading.
                if self.old.remove(&key).is_none() {
                    let data = serde_json::to_vec(&with_prompts(s))?;
                    self.store(&key, &key, "pending", s.time, (data, 0, String::new()))?;
                }
                continue;
            }
            let data = if offline {
                None
            } else if s.needs_export() {
                // Another refresh can win while the exporter is running.
                if let Some(entry) = exports.entries.get(&s.id)
                    && (entry.previous.as_ref() != old.map(|old| &old.mark)
                        || entry.revision != revision(self.db, &key)?)
                {
                    self.old.remove(&key);
                    self.stale.insert(key);
                    self.report
                        .warnings
                        .push("Some Grok history changed during export.".to_owned());
                    continue;
                }
                exports.data(&s.id, &mark)?
            } else {
                other::local_messages(s)
                    .ok()
                    .map(|m| adapter_data(s, m))
                    .transpose()?
            };
            let data = if let Some(data) = data {
                data
            } else {
                if !offline {
                    self.stale.insert(key.clone());
                    self.report
                        .warnings
                        .push(format!("Some {} history is unavailable.", s.tool));
                    // Retry the export next time. Do not replace identical
                    // cached evidence on every unsuccessful attempt.
                    mark.insert_str(0, "retry:");
                    if old.is_some_and(|old| old.mark == mark) {
                        self.old.remove(&key);
                        continue;
                    }
                }
                let part = self.earlier(&key, s)?.unwrap_or_else(|| with_prompts(s));
                serde_json::to_vec(&part)?
            };
            self.store(&key, &key, &mark, s.time, (data, 0, String::new()))?;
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
        let mut old: Part = serde_json::from_slice(&data)?;
        if let Some(count) = old.exported_turns {
            old.turns.truncate(count);
        } else if self
            .old
            .get(key)
            .is_some_and(|previous| previous.mark.ends_with("/prompt_history.jsonl"))
        {
            // A legacy project-only import had no export boundary.
            return Ok(None);
        }
        if old.turns.is_empty() {
            return Ok(None);
        }
        let mut part = Part {
            turns: old.turns,
            ordered: old.ordered,
            lineage: old.lineage,
            ..source_part(source)
        };
        if source.needs_export() {
            other::merge_prompts(&mut part, &source.prompts);
        }
        Ok(Some(part))
    }

    fn finish(mut self, stage: &str) -> Result<Value> {
        for (source, old) in self.old {
            if stage == "exports" && !source.starts_with("grok:") {
                continue;
            }
            if self.report.unavailable(&source) {
                self.stale.insert(old.key);
                continue;
            }
            self.db
                .prepare_cached("DELETE FROM parts WHERE source=?")?
                .execute([source])?;
            self.changed.insert(old.key);
        }
        let changed = !self.changed.is_empty();
        let mut dirty = HashSet::new();
        for key in self.changed {
            if key.contains(':') {
                dirty.insert(key);
            } else if !key.is_empty() {
                let previous = self.names.entry(key.clone()).or_default();
                let current = parts(self.db, &key)?
                    .pop()
                    .map(|(_, _, part)| part.names)
                    .unwrap_or_default();
                for id in previous.keys().chain(current.keys()) {
                    if previous.get(id) != current.get(id) {
                        dirty.insert(format!("{key}:{id}"));
                    }
                }
                *previous = current;
            }
        }
        for key in dirty {
            if let Some((profile, id)) = key.split_once(':') {
                let name = self.names.get(profile).and_then(|map| map.get(id));
                rebuild(self.db, &key, profile, id, name)?;
            }
        }
        let changed = provenance::reconcile(self.db, &self.stale, stage)? || changed;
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
        ..Part::fresh()
    }
}

fn with_prompts(source: &Source) -> Part {
    let mut part = source_part(source);
    part.exported_turns = Some(0);
    for text in &source.prompts {
        part.push("user", text.clone(), "");
        if part.skip {
            break;
        }
    }
    part
}

pub(super) fn parts(db: &Connection, key: &str) -> Result<Vec<(String, i64, Part)>> {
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
    Ok(parts)
}

pub(super) fn merged(parts: &[(String, i64, Part)]) -> (Vec<&Turn>, bool) {
    let mut positions = HashMap::new();
    let mut turns: Vec<&Turn> = Vec::new();
    let mut ordered = true;
    for (_, _, part) in parts {
        let mut previous = None;
        for turn in part.messages() {
            let at = if turn.id.is_empty() {
                turns.len()
            } else {
                *positions.entry(&turn.id).or_insert(turns.len())
            };
            if let Some(original) = turns.get(at) {
                ordered &= original.role == turn.role && original.text == turn.text;
            } else {
                turns.push(turn);
            }
            // Keep the first occurrence for search. Every split must agree
            // on the relative order before its context can support a rule.
            ordered &= previous.is_none_or(|last| last <= at);
            previous = Some(at);
        }
    }
    (turns, ordered)
}

fn rebuild(
    db: &Connection,
    key: &str,
    profile: &str,
    id: &str,
    name: Option<&String>,
) -> Result<()> {
    let tool = profile_tool(profile).unwrap_or(profile);
    let parts = parts(db, key)?;
    let (turns, _) = merged(&parts);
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
    // Keep the rowid and title postings stable when only messages changed.
    let values = params![key, tool, profile, id, part.cwd, title, time, path];
    if db
        .prepare_cached(
            "UPDATE sessions SET tool=?2,profile=?3,id=?4,cwd=?5,name=?6,time=?7,path=?8 WHERE key=?1",
        )?
        .execute(values)?
        == 0
    {
        db.prepare_cached("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?)")?
            .execute(values)?;
    }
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
    let exports = if stage == "main" {
        Exports::default()
    } else {
        Exports::prepare(home, db)?
    };
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if !current(&tx)? {
        provenance::reset(&tx)?;
        tx.execute_batch(
            "DROP TABLE IF EXISTS docs; DROP TABLE IF EXISTS titles;
             DROP TABLE IF EXISTS messages; DROP TABLE IF EXISTS sessions;
             DROP TABLE IF EXISTS parts; DROP TABLE IF EXISTS grok_inputs;",
        )?;
        schema(&tx)?;
    }
    prepare_titles(&tx)?;
    provenance::prepare(&tx)?;
    let mut names = HashMap::new();
    for row in tx
        .prepare("SELECT key,data FROM parts WHERE key<>'' AND instr(key,':')=0")?
        .query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
        })?
    {
        let (profile, data) = row?;
        names.insert(profile, serde_json::from_slice::<Part>(&data)?.names);
    }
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
        names,
        changed: HashSet::new(),
        stale: HashSet::new(),
        report: Report::default(),
        more: false,
    };
    if stage != "exports" {
        update.logs(home)?;
    }
    update.adapters(home, stage, exports)?;
    let result = update.finish(stage)?;
    tx.commit()?;
    Ok(result)
}
