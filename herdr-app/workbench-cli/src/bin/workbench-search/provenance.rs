use crate::history::Lineage;
use crate::{index, patterns, scoring};
use anyhow::Result;
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};

// This schema is independent of the ordinary search index. Version 1 helpers
// still maintain search, but cannot make a decision about turn provenance.
const VERSION: i64 = 3;

pub(super) fn generation(db: &Connection) -> Result<Option<String>> {
    if !db.table_exists(None, "insight_state")? {
        return Ok(None);
    }
    Ok(db
        .query_row(
            "SELECT generation FROM insight_state WHERE version=?
             AND NOT EXISTS (SELECT 1 FROM insight_changes)",
            [VERSION],
            |row| row.get(0),
        )
        .optional()?)
}

pub(super) fn reset(db: &Connection) -> Result<()> {
    scoring::reset(db)?;
    db.execute_batch(
        "DROP TABLE IF EXISTS insight_feedback;
         DROP TABLE IF EXISTS insight_patterns;
         DROP TABLE IF EXISTS insight_state;
         DROP TABLE IF EXISTS insight_sessions;
         DROP TABLE IF EXISTS insight_turns;
         DROP TABLE IF EXISTS insight_changes;",
    )?;
    Ok(())
}

pub(super) fn prepare(db: &Connection) -> Result<()> {
    if db.table_exists(None, "insight_state")? {
        let current: i64 = db.query_row("SELECT version FROM insight_state", [], |r| r.get(0))?;
        if current == VERSION {
            return Ok(());
        }
        if current == 2 {
            // Recheck cached splits without discarding unrelated feedback
            // or rereading any source files.
            let mut splits = db.prepare("SELECT key FROM parts GROUP BY key HAVING count(*)>1")?;
            for key in splits.query_map([], |r| r.get::<_, String>(0))? {
                let key = key?;
                let parts = index::parts(db, &key)?;
                let (_, ordered) = index::merged(&parts);
                if !ordered {
                    db.execute("INSERT OR IGNORE INTO insight_changes VALUES(?)", [key])?;
                }
            }
            db.execute("UPDATE insight_state SET version=?", [VERSION])?;
            return Ok(());
        }
        reset(db)?;
    }
    db.execute_batch(
        "CREATE TABLE insight_state(version INTEGER NOT NULL, generation TEXT NOT NULL);
         CREATE TABLE insight_sessions(
            key TEXT PRIMARY KEY, revision TEXT NOT NULL,
            prompts INTEGER NOT NULL, messages INTEGER NOT NULL,
            stale INTEGER NOT NULL, ordered INTEGER NOT NULL, parent TEXT);
         CREATE TABLE insight_turns(
            key TEXT, at INTEGER, turn TEXT NOT NULL, origin TEXT, source_id TEXT,
            PRIMARY KEY(key,at)) WITHOUT ROWID;
         CREATE INDEX insight_source ON insight_turns(source_id,key) WHERE source_id IS NOT NULL;
         CREATE INDEX insight_stale ON insight_sessions(key) WHERE stale=1;
         DROP TABLE IF EXISTS insight_patterns;
         DROP TABLE IF EXISTS insight_feedback;
         CREATE TABLE insight_feedback(
            version TEXT, key TEXT, revision TEXT NOT NULL, feedback TEXT NOT NULL,
            PRIMARY KEY(version,key)) WITHOUT ROWID;
         CREATE TABLE insight_changes(key TEXT PRIMARY KEY) WITHOUT ROWID;
         INSERT INTO insight_changes SELECT key FROM sessions;",
    )?;
    db.execute(
        "INSERT INTO insight_state VALUES(?, hex(randomblob(16)))",
        [VERSION],
    )?;
    // Record writes in the same transaction, including writes by old helpers.
    // A moved split invalidates the destination and its previous session.
    for table in ["parts", "sessions", "messages"] {
        for (event, keys) in [
            ("insert", "(new.key)"),
            ("delete", "(old.key)"),
            ("update", "(old.key),(new.key)"),
        ] {
            db.execute_batch(&format!(
                "CREATE TRIGGER IF NOT EXISTS insight_{table}_{event}
                 AFTER {event} ON {table} BEGIN
                    INSERT OR IGNORE INTO insight_changes VALUES {keys};
                 END;"
            ))?;
        }
    }
    Ok(())
}

fn replace(db: &Connection, key: &str, stale: &HashSet<String>) -> Result<()> {
    db.prepare_cached("DELETE FROM insight_turns WHERE key=?")?
        .execute([key])?;
    db.prepare_cached("DELETE FROM insight_sessions WHERE key=?")?
        .execute([key])?;
    let session = db
        .prepare_cached("SELECT tool,profile,hex(randomblob(16)) FROM sessions WHERE key=?")?
        .query_row([key], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .optional()?;
    let Some((tool, profile, revision)) = session else {
        return Ok(());
    };
    let parts = index::parts(db, key)?;
    let (turns, consistent) = index::merged(&parts);
    let lineage = parts
        .first()
        .map(|p| &p.2.lineage)
        .filter(|lineage| parts.iter().all(|p| &p.2.lineage == *lineage));
    // A self-reference is a known root. Missing or conflicting ancestry must
    // never make a legacy fork count as an independently authored session.
    let parent = match lineage {
        Some(Lineage::Root) => Some(key.to_owned()),
        Some(Lineage::Fork(id)) => Some(format!("{profile}:{id}")),
        _ => None,
    };
    let ordered = consistent
        && (tool != "grok" || !parts.is_empty() && parts.iter().all(|p| p.2.ordered == Some(true)));
    let mut read =
        db.prepare_cached("SELECT at,role,text FROM messages WHERE key=? ORDER BY at")?;
    let mut write = db.prepare_cached("INSERT INTO insight_turns VALUES(?,?,?,?,?)")?;
    let mut rows = read.query([key])?;
    let mut prompts = 0;
    let mut messages = 0;
    while let Some(row) = rows.next()? {
        let at: usize = row.get(0)?;
        let role = row.get_ref(1)?.as_str()?;
        let text = row.get_ref(2)?.as_str()?;
        let matched = turns.get(at).filter(|m| m.role == role && m.text == text);
        let source_id = matched
            .filter(|m| !m.id.is_empty())
            .map(|m| format!("{tool}:{}", m.id));
        let turn = if let Some(id) = &source_id {
            let mut hash = DefaultHasher::new();
            id.hash(&mut hash);
            format!("id:{:x}", hash.finish())
        } else {
            // The revision changes on every part edit, even if the indexed
            // text is identical. The merged position separates occurrences.
            format!("{revision}:{at}")
        };
        let origin = (matched.is_some() && parent.as_deref() == Some(key)).then_some(key);
        write.execute(params![key, at, turn, origin, source_id])?;
        messages += 1;
        prompts += i64::from(role == "user");
    }
    db.prepare_cached("INSERT INTO insight_sessions VALUES(?,?,?,?,?,?,?)")?
        .execute(params![
            key,
            revision,
            prompts,
            messages,
            stale.contains(key),
            ordered,
            parent
        ])?;
    Ok(())
}

// Resolve a fork only through a verified parent and a shared message ID.
// A text match alone cannot distinguish inheritance from a repeated request.
// A temporary outage blocks suggestions, but does not change cached origin.
fn resolve_forks(db: &Connection) -> Result<()> {
    // Start from changed keys even if the session was deleted. Unchanged
    // parents already hold verified origins. A cycle has no starting parent.
    let mut forks = db.prepare(
        "WITH RECURSIVE affected(key) AS (
            SELECT key FROM insight_changes
            UNION SELECT s.key FROM affected a JOIN insight_sessions s ON s.parent=a.key
              WHERE s.key<>s.parent
         ), forks AS MATERIALIZED (
            SELECT s.key,s.parent FROM affected a JOIN insight_sessions s USING(key)
            WHERE s.key<>s.parent
         ), known(key,depth) AS (
            SELECT key,0 FROM forks WHERE parent NOT IN (SELECT key FROM forks)
            UNION ALL SELECT f.key,k.depth+1 FROM forks f JOIN known k ON k.key=f.parent
         )
         SELECT f.key, CASE WHEN k.depth IS NOT NULL THEN f.parent END
         FROM forks f LEFT JOIN known k USING(key) ORDER BY k.depth",
    )?;
    // Look up the shared ID first. A parent-message scan for every child
    // turn would make a single long fork quadratic.
    let mut changes = db.prepare(
        "SELECT c.at, (
            SELECT p.origin FROM insight_turns p INDEXED BY insight_source
            CROSS JOIN messages pm USING(key,at)
            WHERE p.key=?2 AND p.source_id=c.source_id AND pm.role=cm.role AND pm.text=cm.text
         ) AS inherited FROM insight_turns c
         JOIN messages cm ON cm.key=c.key AND cm.at=c.at
         WHERE c.key=?1 AND c.origin IS NOT inherited",
    )?;
    let mut update = db.prepare("UPDATE insight_turns SET origin=? WHERE key=? AND at=?")?;
    let mut invalidate =
        db.prepare("UPDATE insight_sessions SET revision=hex(randomblob(16)) WHERE key=?")?;
    for fork in forks.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
    })? {
        let (key, parent) = fork?;
        let edits = changes
            .query_map(params![key, parent], |row| {
                Ok((row.get::<_, usize>(0)?, row.get::<_, Option<String>>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if !edits.is_empty() {
            invalidate.execute([&key])?;
            for (at, origin) in edits {
                update.execute(params![origin, key, at])?;
            }
        }
    }
    Ok(())
}

pub(super) fn advance_generation(db: &Connection) -> Result<()> {
    db.execute(
        "UPDATE insight_state SET generation=hex(randomblob(16))",
        [],
    )?;
    Ok(())
}

pub(super) fn reconcile(db: &Connection, stale: &HashSet<String>, stage: &str) -> Result<bool> {
    let dirty = db
        .prepare("SELECT key FROM insight_changes")?
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<HashSet<_>>>()?;
    let previous = db
        .prepare("SELECT key FROM insight_sessions WHERE stale=1")?
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<HashSet<_>>>()?;
    let mut current: HashSet<_> = stale
        .iter()
        .filter(|key| key.contains(':'))
        .cloned()
        .collect();
    if stage == "exports" {
        current.extend(
            previous
                .iter()
                .filter(|key| !key.starts_with("grok:"))
                .cloned(),
        );
    }
    // An unreadable session_index.jsonl affects titles throughout one profile.
    for profile in stale.iter().filter(|key| !key.contains(':')) {
        for key in db
            .prepare("SELECT key FROM sessions WHERE profile=?")?
            .query_map([profile], |row| row.get::<_, String>(0))?
        {
            current.insert(key?);
        }
    }
    // A temporary read failure changes coverage. Preserve the last verified
    // turns and their revision until the source actually changes.
    for key in current.symmetric_difference(&previous) {
        if !dirty.contains(key) {
            db.prepare_cached("UPDATE insight_sessions SET stale=? WHERE key=?")?
                .execute(params![current.contains(key), key])?;
        }
    }
    if !dirty.is_empty() {
        db.execute_batch("CREATE INDEX IF NOT EXISTS insight_parent ON insight_sessions(parent)")?;
        for key in &dirty {
            if key.contains(':') {
                replace(db, key, &current)?;
            }
        }
        resolve_forks(db)?;
    }
    if !patterns::refresh(db)? && dirty.is_empty() && previous == current {
        return Ok(false);
    }
    scoring::purge(db)?;
    // A rule version depends on every supporting session. Invalidate all of
    // its feedback together, including when a fork loses its verified parent.
    db.execute_batch(
        "DELETE FROM insight_feedback WHERE version IN (
             SELECT f.version FROM insight_feedback f LEFT JOIN insight_sessions s USING(key)
             WHERE s.revision IS NOT f.revision
         );
         DELETE FROM insight_changes;",
    )?;
    advance_generation(db)?;
    Ok(true)
}
