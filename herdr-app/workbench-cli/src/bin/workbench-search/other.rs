use crate::{Source, field, history, index, private_file, uuid};
use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::env;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek};
use std::os::fd::OwnedFd;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixStream;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

type Messages = Vec<(String, String)>;

fn unlinked(home: &Path, path: &Path) -> bool {
    path.ancestors()
        .take_while(|p| *p != home)
        .all(|p| !p.is_symlink())
}

fn regular(home: &Path, path: &Path) -> bool {
    unlinked(home, path) && private_file(path).is_ok()
}

fn folder(text: &str) -> bool {
    let path = Path::new(text);
    path.is_absolute()
        && !text.chars().any(char::is_control)
        && !path.components().any(|part| part == Component::ParentDir)
}

// Both the file URI in agy and the Grok project folder encode path bytes.
fn decode(encoded: &str) -> Option<String> {
    let mut raw = encoded.bytes();
    let mut out = Vec::new();
    while let Some(byte) = raw.next() {
        out.push(if byte == b'%' {
            let mut digit = || u8::try_from(char::from(raw.next()?).to_digit(16)?).ok();
            digit()? * 16 + digit()?
        } else {
            byte
        });
    }
    String::from_utf8(out).ok().filter(|path| folder(path))
}

fn workspace(uris: &str) -> Option<String> {
    let [uri] = serde_json::from_str::<[String; 1]>(uris).ok()?;
    if !uri.starts_with("file:///") || uri.contains(['?', '#']) {
        return None;
    }
    decode(uri.strip_prefix("file://")?)
}

fn agy(home: &Path, out: &mut Vec<Source>) -> Result<()> {
    let state = home.join(".gemini/antigravity-cli");
    let index = state.join("conversation_summaries.db");
    if !index.try_exists()? {
        return Ok(());
    }
    ensure!(regular(home, &index));
    // Opening a WAL database read-only can still create side files. Only
    // attach to a live WAL if agy already owns both side files.
    let wal = state.join("conversation_summaries.db-wal");
    let shm = state.join("conversation_summaries.db-shm");
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW;
    let path = index.canonicalize()?;
    let db = if wal.try_exists()? {
        ensure!(regular(home, &wal) && regular(home, &shm));
        Connection::open_with_flags(path, flags)?
    } else {
        let file = path
            .to_str()
            .context("path")?
            .replace('%', "%25")
            .replace('?', "%3F")
            .replace('#', "%23");
        Connection::open_with_flags(
            format!("file:{file}?immutable=1"),
            flags | OpenFlags::SQLITE_OPEN_URI,
        )?
    };
    db.busy_timeout(Duration::from_millis(100))?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY")?;
    let mut statement = db.prepare(
        "SELECT conversation_id, workspace_uris, title, preview,
                CAST(round(unixepoch(last_modified_time,'subsec') * 1000) AS INTEGER),
                status = 'CASCADE_RUN_STATUS_IDLE' AND not_fully_idle = 0 AND killed = 0
         FROM conversation_summaries GROUP BY conversation_id
         HAVING count(*) = 1 AND nesting_depth = 0 AND parent_conversation_id = ''
            AND typeof(step_count) = 'integer' AND step_count > 0",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let Ok(id) = row.get::<_, String>(0) else {
            continue;
        };
        if !uuid(&id) {
            continue;
        }
        let cwd = workspace(&row.get::<_, String>(1).unwrap_or_default()).unwrap_or_default();
        let name = [2, 3]
            .into_iter()
            .filter_map(|i| row.get::<_, String>(i).ok())
            .find(|v| !v.trim().is_empty() && !history::injected(v))
            .unwrap_or_default();
        let db = state.join(format!("conversations/{id}.db"));
        let log = state.join(format!(
            "brain/{id}/.system_generated/logs/transcript_full.jsonl"
        ));
        let saved = regular(home, &db);
        let path = if regular(home, &log) {
            log
        } else if saved {
            db
        } else {
            continue;
        };
        out.push(Source {
            tool: "agy",
            id,
            name,
            path,
            time: row.get(4).unwrap_or(0),
            resumable: saved && !cwd.is_empty() && row.get(5).unwrap_or(false),
            cwd,
            prompts: Vec::new(),
        });
    }
    Ok(())
}

fn records(file: File) -> impl Iterator<Item = Result<Value>> {
    BufReader::new(file)
        .split(b'\n')
        .filter_map(|line| match line {
            Ok(bytes) => serde_json::from_slice(&bytes).ok().map(Ok),
            Err(error) => Some(Err(error.into())),
        })
}

fn agy_messages(path: &Path) -> Result<Messages> {
    let mut messages = Vec::new();
    if path.ends_with("transcript_full.jsonl") {
        for record in records(private_file(path)?) {
            let record = record?;
            if field(&record, "status") != "DONE" {
                continue;
            }
            let text = field(&record, "content").trim();
            match (field(&record, "type"), field(&record, "source")) {
                ("USER_INPUT", "USER_EXPLICIT") => {
                    let prompt = match text.strip_prefix("<USER_REQUEST>") {
                        Some(body) => body.split_once("</USER_REQUEST>").map_or("", |(q, _)| q),
                        None => text,
                    };
                    messages.push(("user".to_owned(), prompt.trim().to_owned()));
                }
                ("PLANNER_RESPONSE", "MODEL") if !text.is_empty() => {
                    messages.push(("assistant".to_owned(), text.to_owned()));
                }
                _ => {}
            }
        }
    }
    Ok(messages)
}

fn folders(home: &Path, path: &Path) -> Result<Vec<PathBuf>> {
    if !path.try_exists()? {
        return Ok(Vec::new());
    }
    ensure!(unlinked(home, path));
    let mut dirs = Vec::new();
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            dirs.push(entry.path());
        }
    }
    Ok(dirs)
}

// The export cache is per session, but a project log can contain many
// sessions. Cache each input separately and drop files absent on refresh.
struct Inputs<'a> {
    db: Option<&'a Connection>,
    stale: HashSet<String>,
}

impl<'a> Inputs<'a> {
    fn new(db: Option<&'a Connection>) -> Result<Self> {
        let mut stale = HashSet::new();
        if let Some(db) = db {
            db.execute_batch(
                "CREATE TABLE IF NOT EXISTS grok_inputs (
                path TEXT PRIMARY KEY, mark TEXT NOT NULL, data BLOB NOT NULL)",
            )?;
            let mut paths = db.prepare("SELECT path FROM grok_inputs")?;
            for path in paths.query_map([], |row| row.get(0))? {
                stale.insert(path?);
            }
        }
        Ok(Self { db, stale })
    }

    fn read<T: Serialize + DeserializeOwned>(
        &mut self,
        path: &Path,
        parse: impl FnOnce(File) -> Result<T>,
    ) -> Result<T> {
        let file = private_file(path)?;
        let Some(db) = self.db else {
            // Validation always checks the files themselves.
            return parse(file);
        };
        let path = path.to_str().context("path")?;
        let mark = index::stamp(&file.metadata()?);
        if self.stale.contains(path)
            && let Some(bytes) = db
                .prepare_cached("SELECT data FROM grok_inputs WHERE path=? AND mark=?")?
                .query_row(params![path, mark], |row| row.get::<_, Vec<u8>>(0))
                .optional()?
            && let Ok(value) = serde_json::from_slice(&bytes)
        {
            self.stale.remove(path);
            return Ok(value);
        }
        let value = parse(file)?;
        db.prepare_cached("INSERT OR REPLACE INTO grok_inputs VALUES(?,?,?)")?
            .execute(params![path, mark, serde_json::to_vec(&value)?])?;
        self.stale.remove(path);
        Ok(value)
    }

    fn prune(self) -> Result<()> {
        if let Some(db) = self.db {
            let mut remove = db.prepare("DELETE FROM grok_inputs WHERE path=?")?;
            for path in self.stale {
                remove.execute([path])?;
            }
        }
        Ok(())
    }
}

#[derive(Default, Serialize, Deserialize)]
struct PromptLog {
    time: i64,
    prompts: Vec<String>,
}

fn prompt_log(file: File) -> Result<HashMap<String, Option<PromptLog>>> {
    let mut logs = HashMap::new();
    let dates = Connection::open_in_memory()?;
    let mut stamp =
        dates.prepare("SELECT CAST(round(unixepoch(?1, 'subsec') * 1000) AS INTEGER)")?;
    for line in records(file) {
        let record = line?;
        let id = field(&record, "session_id");
        let text = field(&record, "prompt").trim();
        if !uuid(id) || record["is_bash"] != false || text.is_empty() || history::injected(text) {
            continue;
        }
        // Remember the identity of an automated session without its instructions.
        let log = logs
            .entry(id.to_owned())
            .or_insert_with(|| (!history::worker(text)).then(PromptLog::default));
        if let Some(log) = log {
            let time = stamp
                .query_row([field(&record, "timestamp")], |row| row.get(0))
                .unwrap_or(0);
            log.time = log.time.max(time);
            log.prompts.push(text.to_owned());
        }
    }
    Ok(logs)
}

fn prompts(
    home: &Path,
    grok: &Path,
    inputs: &mut Inputs,
) -> Result<HashMap<String, Option<Source>>> {
    let mut sources = HashMap::new();
    for project in folders(home, &grok.join("sessions"))? {
        let Some(cwd) = project
            .file_name()
            .and_then(|v| v.to_str())
            .and_then(decode)
        else {
            continue;
        };
        let path = project.join("prompt_history.jsonl");
        let Ok(logs) = inputs.read(&path, prompt_log) else {
            continue;
        };
        for (id, log) in logs {
            let source = log.map(|log| Source {
                tool: "grok",
                id: id.clone(),
                cwd: cwd.clone(),
                name: String::new(),
                time: log.time,
                path: path.clone(),
                resumable: false,
                prompts: log.prompts,
            });
            sources.insert(id, source);
        }
    }
    Ok(sources)
}

fn grok_binary() -> Option<PathBuf> {
    env::split_paths(&env::var_os("PATH")?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("grok"))
        .find(|path| {
            path.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}

#[derive(Serialize, Deserialize)]
struct GrokMeta {
    cwd: String,
    name: String,
    time: i64,
    resumable: bool,
}

fn metadata(file: File, id: &str) -> Result<Option<GrokMeta>> {
    let meta: Value = serde_json::from_reader(file)?;
    if field(&meta, "sessionId") != id
        || !meta["parentSessionId"].is_null()
        || !matches!(field(&meta, "origin"), "" | "host-native")
    {
        return Ok(None);
    }
    let cwd = meta["workspacePaths"]
        .as_array()
        .filter(|paths| paths.len() == 1)
        .and_then(|paths| paths[0].as_str())
        .filter(|path| folder(path))
        .unwrap_or_default();
    Ok(Some(GrokMeta {
        cwd: cwd.to_owned(),
        name: field(&meta, "title").to_owned(),
        time: meta["updatedAtMs"].as_i64().unwrap_or(0),
        resumable: !cwd.is_empty() && meta["isArchived"] == false,
    }))
}

fn grok(
    home: &Path,
    db: Option<&Connection>,
    out: &mut Vec<Source>,
    report: &mut index::Report,
) -> Result<()> {
    let state = home.join(".grok");
    let mut inputs = Inputs::new(db)?;
    if !state.try_exists()? {
        return inputs.prune();
    }
    let mut by_id = prompts(home, &state, &mut inputs).unwrap_or_else(|_| {
        report.unread(
            "grok:".to_owned(),
            "Some Grok prompts are unavailable.".to_owned(),
        );
        HashMap::new()
    });
    let installed = grok_binary().is_some();
    let sessions = folders(home, &state.join("agent-host/sessions")).unwrap_or_else(|_| {
        report.unread(
            "grok:".to_owned(),
            "Some Grok sessions are unavailable.".to_owned(),
        );
        Vec::new()
    });
    if !installed && !sessions.is_empty() {
        report
            .warnings
            .push("Grok export is unavailable. Showing saved prompts and names.".to_owned());
    }
    for dir in sessions {
        let Some(id) = dir
            .file_name()
            .and_then(|v| v.to_str())
            .filter(|id| uuid(id))
        else {
            continue;
        };
        if matches!(by_id.get(id), Some(None)) {
            continue;
        }
        let path = dir.join("meta.json");
        let Ok(meta) = inputs.read(&path, |file| metadata(file, id)) else {
            continue;
        };
        let fallback = by_id.remove(id).flatten();
        let Some(meta) = meta else { continue };
        if ["", "-wal", "-shm", "-journal"].iter().any(|suffix| {
            let file = dir.join(format!("session.sqlite{suffix}"));
            file.is_symlink() || file.exists() && private_file(&file).is_err()
        }) {
            continue;
        }
        let mut source = Source {
            tool: "grok",
            id: id.to_owned(),
            cwd: meta.cwd,
            name: meta.name,
            time: meta.time,
            path,
            prompts: Vec::new(),
            resumable: installed && meta.resumable && dir.join("session.sqlite").is_file(),
        };
        if let Some(history) = fallback.filter(|s| s.cwd == source.cwd) {
            source.prompts = history.prompts;
            if !installed {
                source.path = history.path;
            }
        }
        by_id.insert(id.to_owned(), Some(source));
    }
    out.extend(by_id.into_values().flatten());
    inputs.prune()
}

pub(crate) fn sources(
    home: &Path,
    tool: Option<&str>,
    db: Option<&Connection>,
    report: &mut index::Report,
) -> Vec<Source> {
    let mut out = Vec::new();
    if matches!(tool, None | Some("agy")) && agy(home, &mut out).is_err() {
        report.unread(
            "agy:".to_owned(),
            "Some agy history is unavailable.".to_owned(),
        );
    }
    if matches!(tool, None | Some("grok")) && grok(home, db, &mut out, report).is_err() {
        report.unread(
            "grok:".to_owned(),
            "Some Grok history is unavailable.".to_owned(),
        );
    }
    out
}

fn markdown(text: &str) -> Messages {
    let mut messages = Messages::new();
    let mut active = false;
    let mut fence: Option<&str> = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(open) = fence {
            if trimmed.starts_with(open) && trimmed.trim_start_matches(&open[..1]).is_empty() {
                fence = None;
            }
        } else if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            let width = trimmed.len() - trimmed.trim_start_matches(&trimmed[..1]).len();
            fence = Some(&trimmed[..width]);
        } else {
            match line.trim_end() {
                heading @ ("## User" | "## Assistant") => {
                    let role = if heading == "## User" {
                        "user"
                    } else {
                        "assistant"
                    };
                    messages.push((role.to_owned(), String::new()));
                    active = true;
                    continue;
                }
                "## Tools" | "## Tool" | "## System" | "## Developer" | "## Reasoning"
                | "## Thinking" => {
                    active = false;
                    continue;
                }
                _ => {}
            }
        }
        if active && let Some((_, body)) = messages.last_mut() {
            body.push_str(line);
            body.push('\n');
        }
    }
    messages.retain_mut(|(_, body)| {
        *body = body.trim().to_owned();
        !body.is_empty()
    });
    messages
}

fn prompt_messages(source: &Source) -> Messages {
    source
        .prompts
        .iter()
        .map(|text| ("user".to_owned(), text.clone()))
        .collect()
}

fn export(source: &Source, deadline: Instant) -> Result<Messages> {
    let id = &source.id;
    let deadline = deadline.min(Instant::now() + Duration::from_secs(12));
    ensure!(Instant::now() < deadline);
    // An anonymous file avoids both a pipe deadlock on a large export and
    // a named copy of a private transcript. Never read a failed export.
    let binary = grok_binary().context("Grok export is unavailable")?;
    let mut output = tempfile::tempfile()?;
    // Keep diagnostics in a bounded buffer. A noisy CLI or inherited
    // descriptor must not block the export or the reader after exit.
    let (errors, stderr) = UnixStream::pair()?;
    errors.set_nonblocking(true)?;
    stderr.set_nonblocking(true)?;
    let mut child = Command::new(binary)
        .args(["export", id])
        .stdin(Stdio::null())
        .stderr(OwnedFd::from(stderr))
        .stdout(output.try_clone()?)
        .spawn()?;
    loop {
        if let Some(status) = child.try_wait()? {
            if !status.success() {
                ensure!(status.code() == Some(1) && output.metadata()?.len() == 0);
                let mut error = String::new();
                errors.take(128).read_to_string(&mut error)?;
                let expected =
                    format!("Error: Session '{id}' has no conversation content to export");
                ensure!(error.strip_suffix('\n').unwrap_or(&error) == expected);
                return Ok(prompt_messages(source));
            }
            break;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            child.wait()?;
            bail!("Grok export timed out");
        }
        thread::sleep(Duration::from_millis(20));
    }
    output.rewind()?;
    let mut text = String::new();
    output.read_to_string(&mut text)?;
    Ok(markdown(&text))
}

impl Source {
    pub(crate) fn needs_export(&self) -> bool {
        self.tool == "grok" && self.path.ends_with("meta.json")
    }
}

fn read(source: &Source, deadline: Instant) -> Result<Option<Messages>> {
    let mut messages = if source.tool == "agy" {
        agy_messages(&source.path)?
    } else if source.needs_export() {
        export(source, deadline)?
    } else {
        prompt_messages(source)
    };
    let first = messages.iter().find(|(role, _)| role == "user");
    // A CLI with a different export format must not hide a saved prompt.
    ensure!(source.prompts.is_empty() || first.is_some());
    if first.is_some_and(|(_, text)| history::worker(text)) {
        return Ok(None);
    }
    // The project log can be ahead of an otherwise successful export. Match
    // each occurrence separately so repeated requests survive.
    if !source.prompts.is_empty() {
        let mut exported = HashMap::new();
        for (role, text) in &messages {
            if role == "user" {
                *exported.entry(text).or_insert(0) += 1;
            }
        }
        let mut missing = Vec::new();
        for text in &source.prompts {
            let count = exported.entry(text).or_insert(0);
            if *count > 0 {
                *count -= 1;
            } else {
                missing.push(("user".to_owned(), text.clone()));
            }
        }
        messages.extend(missing);
    }
    Ok(Some(messages))
}

pub(crate) fn messages(sources: &[&Source]) -> Vec<Result<Option<Messages>>> {
    let deadline = Instant::now() + Duration::from_secs(90);
    let mut out = Vec::with_capacity(sources.len());
    for chunk in sources.chunks(4) {
        thread::scope(|scope| {
            let jobs: Vec<_> = chunk
                .iter()
                .map(|source| {
                    source
                        .needs_export()
                        .then(|| scope.spawn(|| read(source, deadline)))
                })
                .collect();
            for (job, source) in jobs.into_iter().zip(chunk) {
                out.push(match job {
                    Some(job) => job
                        .join()
                        .unwrap_or_else(|_| Err(anyhow::anyhow!("Grok export failed"))),
                    None => read(source, deadline),
                });
            }
        });
    }
    out
}
