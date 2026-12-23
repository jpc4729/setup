#[path = "support/insights.rs"]
mod helper;
use helper::run;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

const ROOT: &str = "01942906-c44c-7501-90cb-a471bc665c89";
const FORK: &str = "01942906-c44c-7501-90cb-a471bc665c90";

fn refresh(home: &Path) -> Value {
    let response = run(home, json!({"op":"refresh"}));
    assert!(response["error"].is_null(), "{response}");
    response
}

fn write(path: PathBuf, records: &[Value]) -> PathBuf {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let lines = records.iter().map(|v| format!("{v}\n")).collect::<String>();
    fs::write(&path, lines).unwrap();
    path
}

fn db(home: &Path) -> Connection {
    let path = home.join(".cache/workbench-search/index.sqlite3");
    assert_eq!(path.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    let db = Connection::open(path).unwrap();
    assert_eq!(number(&db, "PRAGMA user_version"), 1);
    db
}

fn number(db: &Connection, sql: &str) -> i64 {
    db.query_row(sql, [], |r| r.get(0)).unwrap()
}

fn revision(db: &Connection, key: &str) -> String {
    db.query_row(
        "SELECT revision FROM insight_sessions WHERE key=?",
        [key],
        |r| r.get(0),
    )
    .unwrap()
}

fn meta(id: &str) -> Value {
    json!({"type":"session_meta","payload":{"id":id,"cwd":"/project","source":"cli"}})
}

fn prompt(id: &str) -> Value {
    json!({"type":"event_msg","payload":{"type":"user_message","id":id,"message":"Keep going"}})
}

#[test]
fn inconsistent_split_order_is_not_reviewable_even_after_an_upgrade() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let sessions = home.join(".codex/sessions");
    write(
        sessions.join("a.jsonl"),
        &[meta(ROOT), prompt("a"), prompt("b")],
    );
    let split = write(
        sessions.join("b.jsonl"),
        &[meta(ROOT), prompt("b"), prompt("a")],
    );
    refresh(home);
    let cache = db(home);
    let ordered = || number(&cache, "SELECT ordered FROM insight_sessions");
    assert_eq!(number(&cache, "SELECT prompts FROM insight_sessions"), 2);
    assert_eq!(ordered(), 0);
    cache
        .execute_batch("UPDATE insight_state SET version=2; UPDATE insight_sessions SET ordered=1;")
        .unwrap();
    refresh(home);
    assert_eq!(ordered(), 0);
    assert_eq!(refresh(home)["changed"], false);
    let mut edited = prompt("b");
    edited["payload"]["message"] = json!("Different text");
    write(split.clone(), &[meta(ROOT), prompt("a"), edited]);
    refresh(home);
    assert_eq!(ordered(), 0);
    write(split, &[meta(ROOT), prompt("a"), prompt("b"), prompt("c")]);
    refresh(home);
    assert_eq!(ordered(), 1);
}

#[test]
fn split_membership_repeated_text_and_fork_lineage() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let sessions = home.join(".codex/sessions");
    let parent = format!("codex:{ROOT}");
    let child = format!("codex:{FORK}");
    let part = write(sessions.join("a.jsonl"), &[meta(ROOT), prompt("original")]);
    let split = write(
        sessions.join("b.jsonl"),
        &[meta(ROOT), prompt("original"), prompt("repeat")],
    );
    write(
        sessions.join("child.jsonl"),
        &[meta(FORK), meta(ROOT), prompt("original"), prompt("")],
    );
    refresh(home);
    let cache = db(home);
    assert_eq!(
        number(&cache, "SELECT sum(prompts) FROM insight_sessions"),
        4
    );
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_turns"), 4);
    let origins = || {
        cache
            .prepare("SELECT origin FROM insight_turns WHERE key=? ORDER BY at")
            .unwrap()
            .query_map([&child], |r| r.get::<_, Option<String>>(0))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap()
    };
    assert_eq!(origins(), [Some(parent.clone()), None]);
    let read = run(
        home,
        json!({"op":"read","key":child,"sessionRevision":revision(&cache, &child)}),
    );
    assert_eq!(read["messages"][0]["origin"], parent);
    assert_eq!(read["messages"][1]["origin"], Value::Null);
    let before = revision(&cache, &parent);
    assert_eq!(refresh(home)["changed"], false);
    assert_eq!(revision(&cache, &parent), before);
    fs::remove_file(split).unwrap();
    refresh(home);
    assert_ne!(revision(&cache, &parent), before);
    assert_eq!(
        number(&cache, "SELECT sum(prompts) FROM insight_sessions"),
        3
    );
    let before = revision(&cache, &parent);
    let replacement = write(sessions.join("tmp"), &[meta(ROOT), prompt("original")]);
    fs::rename(replacement, &part).unwrap();
    refresh(home);
    assert_ne!(revision(&cache, &parent), before);
    let before = revision(&cache, &parent);
    write(
        home.join(".codex/session_index.jsonl"),
        &[json!({"id":ROOT,"thread_name":"Renamed"})],
    );
    refresh(home);
    assert_ne!(revision(&cache, &parent), before);
    let child_revision = revision(&cache, &child);
    fs::remove_file(part).unwrap();
    refresh(home);
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_sessions"), 1);
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_turns"), 2);
    assert_eq!(origins(), [None, None]);
    assert_ne!(revision(&cache, &child), child_revision);
}

#[test]
fn fork_resolution_follows_moved_and_deleted_parents_only_in_the_changed_tree() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let sessions = home.join(".codex/sessions");
    let other = "01942906-c44c-7501-90cb-a471bc665c91";
    let leaf = "01942906-c44c-7501-90cb-a471bc665c92";
    let sibling = "01942906-c44c-7501-90cb-a471bc665c93";
    let root = |id: &str| {
        write(
            sessions.join(format!("{id}.jsonl")),
            &[meta(id), prompt("a")],
        )
    };
    let fork = |id: &str, parent: &str| {
        write(
            sessions.join(format!("{id}.jsonl")),
            &[meta(id), meta(parent), prompt("a")],
        );
    };
    root(ROOT);
    let destination = root(other);
    fork(FORK, ROOT);
    fork(leaf, FORK);
    fork(sibling, ROOT);
    refresh(home);
    let cache = db(home);
    let origin = |id: &str| {
        cache
            .query_row(
                "SELECT origin FROM insight_turns WHERE key=?",
                [format!("codex:{id}")],
                |row| row.get::<_, Option<String>>(0),
            )
            .unwrap()
    };
    assert_eq!(origin(leaf), Some(format!("codex:{ROOT}")));
    // A full pass would restore this marker on the untouched sibling.
    cache
        .execute(
            "UPDATE insight_turns SET origin=NULL WHERE key=?",
            [format!("codex:{sibling}")],
        )
        .unwrap();
    fork(FORK, other);
    refresh(home);
    assert_eq!(origin(leaf), Some(format!("codex:{other}")));
    assert_eq!(origin(sibling), None);
    let before = revision(&cache, &format!("codex:{leaf}"));
    fs::remove_file(destination).unwrap();
    refresh(home);
    assert_eq!(origin(FORK), None);
    assert_eq!(origin(leaf), None);
    assert_ne!(revision(&cache, &format!("codex:{leaf}")), before);
    root(other);
    refresh(home);
    assert_eq!(origin(leaf), Some(format!("codex:{other}")));
    fork(FORK, leaf);
    refresh(home);
    assert_eq!(origin(FORK), None);
    assert_eq!(origin(leaf), None);
}

#[test]
fn refresh_rechecks_a_stale_log_even_when_size_and_mtime_match() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let log = write(
        home.join(format!(".claude/projects/demo/{ROOT}.jsonl")),
        &[json!({"type":"user","message":{"content":"Plan"}})],
    );
    let mtime = log.metadata().unwrap().modified().unwrap();
    refresh(home);
    let cache = db(home);
    let prompts = || run(home, json!({"op":"insights","view":"prompts"}));
    let hit = &prompts()["rows"][0];
    write(
        log.clone(),
        &[json!({"type":"user","message":{"content":"Edit"}})],
    );
    fs::File::open(log).unwrap().set_modified(mtime).unwrap();
    let preview = run(
        home,
        json!({
            "op":"assess-prepare","machine":"","kind":"prompt",
            "key":hit["key"], "sessionRevision":hit["sessionRevision"],
            "role":hit["role"], "at":hit["at"], "anchor":hit["anchor"], "turn":hit["turn"]
        }),
    );
    assert!(preview["error"].is_string());
    assert_eq!(number(&cache, "SELECT stale FROM insight_sessions"), 1);
    refresh(home);
    assert_eq!(number(&cache, "SELECT stale FROM insight_sessions"), 0);
    let updated = &prompts()["rows"][0];
    assert_eq!(updated["excerpt"], "Edit");
    assert_ne!(updated["sessionRevision"], hit["sessionRevision"]);
    assert_eq!(refresh(home)["changed"], false);
}

#[test]
fn codex_title_change_preserves_unrelated_revisions_and_feedback() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    for id in [ROOT, FORK] {
        write(
            home.join(format!(".codex/sessions/{id}.jsonl")),
            &[meta(id), prompt(id)],
        );
    }
    let titles = |title: &str| {
        write(
            home.join(".codex/session_index.jsonl"),
            &[
                json!({"id":ROOT,"thread_name":title}),
                json!({"id":FORK,"thread_name":"Unchanged"}),
            ],
        );
    };
    titles("Original");
    refresh(home);
    let cache = db(home);
    let first = format!("codex:{ROOT}");
    let other = format!("codex:{FORK}");
    let before = revision(&cache, &first);
    let preserved = revision(&cache, &other);
    cache
        .execute(
            "INSERT INTO insight_feedback SELECT key,key,revision,'useful' FROM insight_sessions",
            [],
        )
        .unwrap();
    titles("Renamed");
    refresh(home);
    assert_ne!(revision(&cache, &first), before);
    assert_eq!(revision(&cache, &other), preserved);
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_feedback"), 1);
}

#[test]
fn unread_directory_keeps_stale_rows_until_recovery_or_confirmed_deletion() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let sessions = home.join(".codex/sessions");
    write(sessions.join("file.jsonl"), &[meta(ROOT), prompt("")]);
    refresh(home);
    let cache = db(home);
    let backup = home.join("backup");
    fs::rename(&sessions, &backup).unwrap();
    fs::write(&sessions, "").unwrap();
    assert!(!refresh(home)["warnings"].as_array().unwrap().is_empty());
    assert_eq!(number(&cache, "SELECT stale FROM insight_sessions"), 1);
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_turns"), 1);
    run(home, json!({"op":"refresh","stage":"exports"}));
    assert_eq!(number(&cache, "SELECT stale FROM insight_sessions"), 1);
    fs::remove_file(&sessions).unwrap();
    fs::rename(&backup, &sessions).unwrap();
    refresh(home);
    assert_eq!(number(&cache, "SELECT stale FROM insight_sessions"), 0);
    fs::rename(&sessions, &backup).unwrap();
    refresh(home);
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_sessions"), 0);
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_turns"), 0);
}

#[test]
fn a_missing_turn_index_warns_both_search_views_without_hiding_matches() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    write(
        home.join(".codex/sessions/file.jsonl"),
        &[meta(ROOT), prompt("")],
    );
    refresh(home);
    db(home).execute_batch("DROP TABLE insight_turns").unwrap();
    let page = run(home, json!({"op":"query","q":"keep"}));
    assert_eq!(page["rows"][0]["id"], ROOT);
    assert!(page["rows"][0]["sessionRevision"].is_null());
    assert!(
        page["warnings"][0]
            .as_str()
            .unwrap()
            .contains("Prompt Insights")
    );
}

#[test]
fn version_one_backfill_failure_legacy_writes_and_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let source = write(
        home.join(".codex/sessions/fork.jsonl"),
        &[meta(FORK), meta(ROOT), prompt("")],
    );
    refresh(home);
    let cache = db(home);
    let key = format!("codex:{FORK}");
    let legacy = json!({
        "id":FORK, "cwd":"/project", "name":"", "fallback":"", "skip":false, "names":{},
        "turns":[{"role":"user","text":"Keep going","id":"","fallback":false}]
    });
    cache
        .execute(
            "UPDATE parts SET data=?",
            [serde_json::to_vec(&legacy).unwrap()],
        )
        .unwrap();
    let triggers = cache
        .prepare("SELECT name FROM sqlite_schema WHERE type='trigger' AND name LIKE 'insight_%'")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap();
    for name in triggers {
        cache
            .execute_batch(&format!("DROP TRIGGER {name}"))
            .unwrap();
    }
    // Leave a conflicting table to force an upgrade failure after DDL has begun.
    cache
        .execute_batch(
            "DROP TABLE insight_state; DROP TABLE insight_changes; DROP TABLE insight_sessions;",
        )
        .unwrap();
    let old = UNIX_EPOCH + Duration::from_secs(1);
    fs::File::open(&source)
        .unwrap()
        .set_times(fs::FileTimes::new().set_accessed(old))
        .unwrap();
    let search = || run(home, json!({"op":"query","q":"keep"}));
    assert_eq!(search()["rows"][0]["key"], key);
    assert!(run(home, json!({"op":"refresh"}))["error"].is_string());
    assert!(!cache.table_exists(None, "insight_state").unwrap());
    assert_eq!(search()["rows"][0]["key"], key);
    cache.execute_batch("DROP TABLE insight_turns").unwrap();
    refresh(home);
    assert_eq!(
        number(&cache, "SELECT origin IS NULL FROM insight_turns"),
        1
    );
    let before = revision(&cache, &key);
    cache
        .execute_batch("UPDATE sessions SET name='Old writer'")
        .unwrap();
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_changes"), 1);
    assert_eq!(search()["rows"][0]["name"], "Old writer");
    refresh(home);
    assert_eq!(number(&cache, "SELECT count(*) FROM insight_changes"), 0);
    assert_ne!(revision(&cache, &key), before);
    assert_eq!(source.metadata().unwrap().accessed().unwrap(), old);
}

#[test]
fn mixed_grok_export_has_unknown_order_and_no_unchanged_export() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let metadata = home.join(format!(".grok/agent-host/sessions/{ROOT}/meta.json"));
    write(
        metadata.clone(),
        &[json!({"sessionId":ROOT,"workspacePaths":["/project"],"title":"First"})],
    );
    write(
        home.join(".grok/sessions/%2Fproject/prompt_history.jsonl"),
        &["First", "Follow up"]
            .map(|text| json!({"session_id":ROOT,"prompt":text,"is_bash":false})),
    );
    let tool = home.join("grok");
    fs::write(
        &tool,
        "#!/bin/sh\necho call >> \"$HOME/calls\"\necho '## User\nFirst\n## Assistant\nReply'\n",
    )
    .unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
    refresh(home);
    let cache = db(home);
    assert_eq!(number(&cache, "SELECT prompts FROM insight_sessions"), 2);
    assert_eq!(number(&cache, "SELECT messages FROM insight_sessions"), 3);
    assert_eq!(number(&cache, "SELECT ordered FROM insight_sessions"), 0);
    refresh(home);
    assert_eq!(fs::read_to_string(home.join("calls")).unwrap(), "call\n");
    fs::write(
        &tool,
        "#!/bin/sh\necho '## User\nFirst\n## Assistant\nReply\n## User\nFollow up'\n",
    )
    .unwrap();
    write(
        metadata.clone(),
        &[json!({"sessionId":ROOT,"workspacePaths":["/project"],"title":"Complete"})],
    );
    refresh(home);
    assert_eq!(number(&cache, "SELECT ordered FROM insight_sessions"), 1);
    fs::write(&tool, "#!/bin/sh\nexit 2\n").unwrap();
    write(
        metadata,
        &[json!({"sessionId":ROOT,"workspacePaths":["/project"],"title":"Later"})],
    );
    assert!(!refresh(home)["warnings"].as_array().unwrap().is_empty());
    assert_eq!(number(&cache, "SELECT stale FROM insight_sessions"), 1);
    assert_eq!(number(&cache, "SELECT messages FROM insight_sessions"), 3);
    let key = format!("grok:{ROOT}");
    let stale = revision(&cache, &key);
    let retry = refresh(home);
    assert!(!retry["warnings"].as_array().unwrap().is_empty());
    assert_eq!(retry["changed"], false);
    assert_eq!(revision(&cache, &key), stale);
    fs::write(
        &tool,
        "#!/bin/sh\necho '## User\nFirst\n## Assistant\nRecovered'\n",
    )
    .unwrap();
    assert_eq!(refresh(home)["changed"], true);
    assert_eq!(number(&cache, "SELECT stale FROM insight_sessions"), 0);
    assert_ne!(revision(&cache, &key), stale);
    assert_eq!(
        number(
            &cache,
            "SELECT count(*) FROM messages WHERE text='Recovered'"
        ),
        1
    );
}
