use crate::{field, index, other, private_file, profile_tool, query, uuid};
use anyhow::{Context, Result, ensure};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::env;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Command;

fn small(path: &Path) -> Option<Value> {
    let file = private_file(path).ok()?;
    if file.metadata().ok()?.len() > 16384 {
        return None;
    }
    serde_json::from_reader(file).ok()
}

fn claude_pid(home: &Path, live: &Value) -> Option<(String, String)> {
    let pid = live["pid"].as_u64().filter(|n| *n > 0)?;
    let mut matches = Vec::new();
    for entry in home.read_dir().ok()?.flatten() {
        let name = entry.file_name();
        let Some(profile) = name.to_str().and_then(|s| s.strip_prefix('.')) else {
            continue;
        };
        if profile_tool(profile) != Some("claude") || !entry.file_type().ok()?.is_dir() {
            continue;
        }
        let dir = entry.path().join("sessions");
        if dir.is_symlink() {
            continue;
        }
        let Some(record) = small(&dir.join(format!("{pid}.json"))) else {
            continue;
        };
        let id = field(&record, "sessionId");
        if record["pid"] == pid
            && uuid(id)
            && record["cwd"] == live["cwd"]
            && matches!(field(&record, "kind"), "" | "interactive")
            && matches!(field(&record, "entrypoint"), "" | "cli")
        {
            matches.push((profile.to_owned(), id.to_owned()));
        }
    }
    (matches.len() == 1).then(|| matches.remove(0))
}

fn snapshot(home: &Path, live: &Value) -> Option<(String, String)> {
    let terminal = field(live, "terminal").rsplit('/').next()?;
    if !terminal.starts_with('t')
        || !terminal.bytes().all(|b| b.is_ascii_alphanumeric())
        || live["terminalPid"].as_u64()? == 0
        || live["created"].as_u64()? == 0
    {
        return None;
    }
    let state = env::var_os("XDG_STATE_HOME")
        .filter(|s| !s.is_empty())
        .map_or_else(|| home.join(".local/state"), PathBuf::from);
    let session = env::var("HC_SESSION").unwrap_or_else(|_| "default".to_owned());
    let socket = env::var_os("HC_SOCKET").map_or_else(
        || state.join(format!("herdr-core/{session}/{session}.sock")),
        PathBuf::from,
    );
    let directory = state.join("workbench/recovery");
    if directory.is_symlink() {
        return None;
    }
    let record = small(&directory.join(format!("{terminal}.json")))?;
    let id = field(&record, "id");
    let file = Path::new(field(&record, "file"));
    let tool = field(live, "tool");
    if record["terminal"] != terminal
        || record["created_ms"] != live["created"]
        || record["pid"] != live["terminalPid"]
        || record["tool"] != tool
        || record["cwd"] != live["cwd"]
        || !record["pending"].is_null()
        || Path::new(field(&record, "socket")) != socket.canonicalize().unwrap_or(socket)
        || !uuid(id)
        || !field(live, "id").is_empty() && live["id"] != id
        || !file.file_name()?.to_str()?.contains(id)
        || file.canonicalize().ok()? != file
        || !file.is_file()
    {
        return None;
    }
    let root = home.canonicalize().ok()?;
    let profile = match tool {
        "agy" if file == root.join(format!(".gemini/antigravity-cli/conversations/{id}.db")) => {
            "agy"
        }
        "codex" => {
            let profile = file
                .strip_prefix(&root)
                .ok()?
                .iter()
                .next()?
                .to_str()?
                .strip_prefix('.')?;
            if profile_tool(profile) != Some(tool)
                || !file.starts_with(root.join(format!(".{profile}/sessions")))
            {
                return None;
            }
            if log_id(file, tool, field(live, "cwd")).ok()? != id {
                return None;
            }
            profile
        }
        _ => return None,
    };
    Some((profile.to_owned(), id.to_owned()))
}

pub fn identify(home: &Path, live: &mut Value) {
    let result = match field(live, "tool") {
        "claude" => claude_pid(home, live),
        "codex" | "agy" => snapshot(home, live),
        _ => None,
    };
    if let Some((profile, id)) = result {
        live["profile"] = json!(profile);
        live["id"] = json!(id);
    } else if live.is_object() {
        // A launch ID alone cannot join a terminal to a saved conversation.
        live["profile"] = json!("");
    }
}

fn open_session(home: &Path, path: &Path, live: &Value) -> Option<(String, String)> {
    let tool = field(live, "tool");
    let relative = path.strip_prefix(home).ok()?;
    let parent = relative.parent()?;
    let filename = relative.file_name()?.to_str()?;
    let (profile, id) = match tool {
        "codex" if filename.starts_with("rollout-") && filename.ends_with(".jsonl") => {
            let profile = relative.iter().next()?.to_str()?.strip_prefix('.')?;
            if profile_tool(profile) != Some(tool)
                || !relative.starts_with(format!(".{profile}/sessions"))
            {
                return None;
            }
            let id = log_id(path, tool, field(live, "cwd")).ok()?;
            if !filename.contains(&id) {
                return None;
            }
            (profile, id)
        }
        "agy"
            if parent == Path::new(".gemini/antigravity-cli/conversations")
                && filename.ends_with(".db")
                || parent == Path::new(".gemini/antigravity-cli/presence")
                    && filename.ends_with(".lock") =>
        {
            (tool, relative.file_stem()?.to_str()?.to_owned())
        }
        "grok"
            if filename == "session.sqlite"
                && parent.parent()? == Path::new(".grok/agent-host/sessions") =>
        {
            (tool, parent.file_name()?.to_str()?.to_owned())
        }
        _ => return None,
    };
    (uuid(&id) && path.canonicalize().ok()? == path && path.is_file())
        .then(|| (profile.to_owned(), id))
}

fn foreground(home: &Path, live: &Value) -> Option<(String, String)> {
    let pid = live["pid"]
        .as_u64()
        .filter(|pid| (1..=2_147_483_647).contains(pid))?;
    let files = Command::new("lsof")
        .args(["-nP", "-a", "-p", &pid.to_string(), "-Fn"])
        .output()
        .ok()?;
    if !files.status.success() || !files.stderr.is_empty() {
        return None;
    }
    let home = home.canonicalize().ok()?;
    let mut sessions = std::str::from_utf8(&files.stdout)
        .ok()?
        .lines()
        .filter_map(|line| open_session(&home, Path::new(line.strip_prefix('n')?), live));
    let first = sessions.next()?;
    sessions.all(|id| id == first).then_some(first)
}

// A process can switch conversations without changing PID or launch arguments.
// Recheck its open files on an explicit action, never on each search keystroke.
pub fn verify_active(home: &Path, live: &mut Value) {
    if !live.is_object() {
        return;
    }
    let current = match field(live, "tool") {
        "claude" => claude_pid(home, live),
        "codex" | "agy" | "grok" => foreground(home, live),
        _ => None,
    };
    let (profile, id) = current.unwrap_or_default();
    live["profile"] = json!(profile);
    live["id"] = json!(id);
}

fn log_id(path: &Path, tool: &str, cwd: &str) -> Result<String> {
    let file = private_file(path)?;
    for line in BufReader::new(file).lines() {
        let Ok(v) = serde_json::from_str::<Value>(&line?) else {
            continue;
        };
        if tool == "codex" {
            let p = &v["payload"];
            ensure!(
                v["type"] == "session_meta"
                    && p["cwd"] == cwd
                    && matches!(field(p, "source"), "cli" | "vscode")
                    && p["thread_source"] != "subagent"
            );
            return Ok(field(p, "id").to_owned());
        }
        if !field(&v, "cwd").is_empty() && !field(&v, "sessionId").is_empty() {
            ensure!(
                v["cwd"] == cwd
                    && !field(&v, "entrypoint").starts_with("sdk")
                    && v["isSidechain"] != true
            );
            return Ok(field(&v, "sessionId").to_owned());
        }
    }
    anyhow::bail!("missing session metadata")
}

fn owner(home: &Path, row: &query::Session, path: &Path) -> Result<PathBuf> {
    let root = home.join(format!(".{}", row.profile));
    ensure!(profile_tool(&row.profile) == Some(row.tool.as_str()) && !root.is_symlink());
    let relative = path.strip_prefix(&root)?;
    ensure!(
        path.canonicalize()?
            == home
                .canonicalize()?
                .join(root.strip_prefix(home)?)
                .join(relative)
    );
    let filename = path
        .file_name()
        .and_then(|s| s.to_str())
        .context("source")?;
    if row.tool == "claude" {
        ensure!(
            relative.starts_with("projects")
                && relative.components().count() == 3
                && filename == format!("{}.jsonl", row.id)
        );
        let sessions = root.join("sessions");
        if sessions.try_exists()? {
            ensure!(!sessions.is_symlink());
            for item in sessions.read_dir()? {
                let path = item?.path();
                if let Some(pid) = path
                    .file_stem()
                    .and_then(|n| n.to_str())
                    .and_then(|n| n.parse::<i32>().ok())
                    .and_then(rustix::process::Pid::from_raw)
                    && rustix::process::test_kill_process(pid).is_ok()
                {
                    ensure!(small(&path).is_some_and(|v| v["sessionId"] != row.id));
                }
            }
        }
    } else {
        ensure!(
            relative.starts_with("sessions")
                && filename.starts_with("rollout-")
                && filename.contains(&row.id)
        );
        let primary = home.join(".codex");
        if root != primary && row.profile != "codex-reserve" {
            ensure!(
                root.join("auth.json").try_exists()?
                    || root.join("config.toml").try_exists()?
                    || root.join("AGENTS.md").is_symlink()
            );
        }
        if root != primary && primary.is_symlink() {
            ensure!(primary.canonicalize()? != root.canonicalize()?);
        }
        for item in ["auth.json", "config.toml"] {
            let p = root.join(item);
            ensure!(!p.is_symlink());
            let default = primary.join(item);
            if root != primary && default.is_symlink() {
                ensure!(default.canonicalize()? != p.canonicalize()?);
            }
            if p.try_exists()? {
                private_file(&p)?;
            }
        }
    }
    ensure!(log_id(path, &row.tool, &row.cwd)? == row.id);
    Ok(root)
}

pub fn validate(home: &Path, db: &Connection, key: &str) -> Result<Value> {
    let sql = format!("{} WHERE key=?", query::SELECT_SESSIONS);
    let (row, path) = db.query_row(&sql, [key], |r| {
        Ok((query::session(r)?, r.get::<_, String>("path")?))
    })?;
    let cwd = Path::new(&row.cwd);
    ensure!(
        uuid(&row.id)
            && cwd.is_absolute()
            && cwd.is_dir()
            && !row.cwd.chars().any(char::is_control)
    );
    let real = cwd.canonicalize()?;
    ensure!(real == cwd || real == home.canonicalize()?.join(cwd.strip_prefix(home)?));
    let mut files = Vec::new();
    let mut argv = vec!["env".to_owned()];
    let tool = row.tool.as_str();
    if matches!(tool, "claude" | "codex") {
        let path = PathBuf::from(path);
        let root = owner(home, &row, &path)?;
        files.push(path);
        let var = if tool == "claude" {
            "CLAUDE_CONFIG_DIR"
        } else {
            "CODEX_HOME"
        };
        if row.profile == tool {
            argv.extend(["-u".to_owned(), var.to_owned()]);
            if tool == "claude" {
                argv.extend(["-u".to_owned(), "CLAUDE_CODE_PLUGIN_CACHE_DIR".to_owned()]);
            }
        } else {
            argv.push(format!("{var}={}", root.display()));
            if tool == "claude" {
                argv.push(format!(
                    "CLAUDE_CODE_PLUGIN_CACHE_DIR={}/.claude/plugins",
                    home.display()
                ));
            }
        }
        if tool == "codex" {
            let lock = root.join(format!("thread-writer-locks/{}.lock", row.id));
            if lock.try_exists()? {
                files.push(lock);
            }
        }
    } else {
        ensure!(matches!(tool, "agy" | "grok") && tool == row.profile);
        let source = other::sources(home, Some(tool), None, &mut index::Report::default())
            .into_iter()
            .find(|s| s.tool == tool && s.id == row.id && s.cwd == row.cwd && s.resumable)
            .context("source")?;
        files.push(source.path);
        if tool == "grok" {
            files.push(home.join(format!(
                ".grok/agent-host/sessions/{}/session.sqlite",
                row.id
            )));
        } else {
            let state = home.join(".gemini/antigravity-cli");
            files.push(state.join(format!("conversations/{}.db", row.id)));
            let lock = state.join(format!("presence/{}.lock", row.id));
            if lock.try_exists()? {
                files.push(lock);
            }
        }
    }
    // Match recovery's fail-closed busy check. A process can own the
    // conversation outside the Herdr machine currently in view.
    let status = Command::new("lsof")
        .args(["-nP", "-t", "--"])
        .args(files)
        .output()?;
    ensure!(
        status.status.code() == Some(1) && status.stdout.is_empty() && status.stderr.is_empty()
    );
    argv.push(row.tool.clone());
    // Codex and agy take the same approval flags as in the picker's launch.rs.
    let flags = match tool {
        "codex" => &["--no-daemon", "--yolo", "resume"][..],
        "agy" => &["--dangerously-skip-permissions", "--conversation"],
        _ => &["--resume"],
    };
    argv.extend(flags.iter().map(ToString::to_string));
    argv.push(row.id.clone());
    Ok(json!({"row":row,"argv":argv}))
}
