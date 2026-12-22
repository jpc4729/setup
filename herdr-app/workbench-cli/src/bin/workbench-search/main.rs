mod history;
mod index;
mod insights;
mod other;
mod patterns;
mod provenance;
mod query;
mod review;
mod scoring;
mod targets;
mod watchdog;

use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, OpenFlags};
use serde_json::{Value, json};
use std::env;
use std::fs::{self, File};
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::Duration;

struct Source {
    tool: &'static str,
    id: String,
    cwd: String,
    name: String,
    time: i64,
    path: PathBuf,
    resumable: bool,
    prompts: Vec<String>,
}

fn uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit() && !b.is_ascii_uppercase(),
        })
}

fn profile_tool(profile: &str) -> Option<&'static str> {
    ["claude", "codex"].into_iter().find(|tool| {
        profile == *tool
            || profile
                .strip_prefix(tool)
                .and_then(|s| s.strip_prefix('-'))
                .is_some_and(|name| {
                    !name.is_empty()
                        && name.chars().all(|c| {
                            c.is_ascii_alphanumeric()
                                || matches!(c, '.' | '_' | '-')
                                || *tool == "claude" && c.is_alphanumeric()
                        })
                })
    })
}

fn field<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

fn private_file(path: &Path) -> Result<File> {
    let file = File::options()
        .read(true)
        .custom_flags(
            (rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK)
                .bits()
                .try_into()?,
        )
        .open(path)?;
    let meta = file.metadata()?;
    ensure!(
        meta.is_file() && meta.nlink() == 1 && meta.uid() == rustix::process::getuid().as_raw()
    );
    Ok(file)
}

enum Cache {
    Index,
    Refresh,
    Reservations,
}

fn private_cache(home: &Path, cache: Cache) -> Result<Connection> {
    let name = match cache {
        Cache::Reservations => "reviews.sqlite3",
        Cache::Index | Cache::Refresh => "index.sqlite3",
    };
    let create = !matches!(cache, Cache::Index);
    let root = env::var_os("XDG_CACHE_HOME")
        .filter(|s| !s.is_empty())
        .map_or_else(|| home.join(".cache"), PathBuf::from);
    ensure!(root.is_absolute());
    let dir = root.join("workbench-search");
    if !create && !dir.try_exists()? {
        return Ok(Connection::open_in_memory()?);
    }
    fs::create_dir_all(&root)?;
    match fs::DirBuilder::new().mode(0o700).create(&dir) {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    let meta = dir.symlink_metadata()?;
    let uid = rustix::process::getuid().as_raw();
    ensure!(meta.is_dir() && meta.uid() == uid && meta.mode() & 0o077 == 0);
    for suffix in ["", "-shm", "-wal", "-journal"] {
        match dir.join(format!("{name}{suffix}")).symlink_metadata() {
            Ok(m) => {
                ensure!(m.is_file() && m.uid() == uid && m.nlink() == 1 && m.mode() & 0o077 == 0)
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    // On macOS temporary homes usually start with /var, a link to /private/var.
    let path = dir.canonicalize()?.join(name);
    if create {
        match File::options()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
        {
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
    } else if !path.try_exists()? {
        return Ok(Connection::open_in_memory()?);
    }
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    db.busy_timeout(if matches!(cache, Cache::Refresh) {
        Duration::from_secs(180)
    } else {
        Duration::from_millis(100)
    })?;
    db.execute_batch(
        "PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF; PRAGMA mmap_size=268435456",
    )?;
    Ok(db)
}

fn database(home: &Path, op: &str) -> Result<Connection> {
    let refresh = op == "refresh";
    let db = private_cache(
        home,
        if refresh {
            Cache::Refresh
        } else {
            Cache::Index
        },
    )?;
    // Only a refresh can replace an index from another version.
    if !refresh && !index::current(&db)? {
        return Ok(Connection::open_in_memory()?);
    }
    Ok(db)
}

fn run() -> Result<Value> {
    let mut args = env::args_os().skip(1);
    let mut req: Value = serde_json::from_str(
        args.next()
            .context("request")?
            .to_str()
            .context("encoding")?,
    )?;
    ensure!(args.next().is_none() && req.is_object());
    let home = PathBuf::from(env::var_os("HOME").context("home")?);
    ensure!(home.is_absolute());
    let op = field(&req, "op").to_owned();
    if op.starts_with("assess-") {
        return Ok(review::request(&home, &req));
    }
    if matches!(op.as_str(), "query" | "identify") {
        if let Some(items) = req["live"].as_array_mut() {
            for item in items {
                if op == "identify" {
                    targets::verify_active(&home, item);
                } else {
                    targets::identify(&home, item);
                }
            }
        }
        if op == "identify" {
            return Ok(json!({"live":req["live"].as_array().cloned().unwrap_or_default()}));
        }
    }
    let mut db = database(&home, &op)?;
    if op == "refresh" {
        return index::refresh(&home, &mut db, field(&req, "stage"));
    }
    let tx = db.transaction()?;
    if !tx.table_exists(None, "sessions")? {
        index::schema(&tx)?;
    }
    match op.as_str() {
        "insights" => insights::query(&tx, &req),
        "insight-feedback" => {
            let result = insights::query(&tx, &req)?;
            tx.commit()?;
            Ok(result)
        }
        "query" => query::search(&tx, &req),
        "read" => query::read(&tx, &req),
        "validate" => Ok(targets::validate(&home, &tx, field(&req, "key")).unwrap_or_else(|_| {
            json!({"error":"Check the session, its owner and folder. It may already be open."})
        })),
        _ => bail!("invalid operation"),
    }
}

fn main() -> std::io::Result<()> {
    if watchdog::entry() {
        return Ok(());
    }
    // Parsing and database errors can include prompt fragments. Keep both streams private.
    let result = run().unwrap_or_else(|_| {
        json!({"error":"Session history is unavailable. Check the private cache and try again."})
    });
    serde_json::to_writer(std::io::stdout().lock(), &result).map_err(std::io::Error::other)
}
