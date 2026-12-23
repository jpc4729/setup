mod support;
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

const ID: &str = "98bb4599-a282-4c3d-9189-b46bf77b1c6e";
const OTHER: &str = "f591829f-99a3-4a44-88bd-08b0b3d6aec8";
const CHILD: &str = "6ee574bf-b21a-4380-a7f4-455b32d11bd7";

fn run(home: &Path, request: Value) -> Value {
    let output = Command::new(env!("CARGO_BIN_EXE_workbench-search"))
        .env_clear()
        .env("HOME", home)
        .env("PATH", home)
        .arg(request.to_string())
        .output()
        .unwrap();
    assert!(output.status.success() && output.stderr.is_empty());
    let result: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert!(result.get("error").is_none(), "{result}");
    result
}

fn rows(home: &Path, query: &str) -> Vec<Value> {
    run(home, json!({"op":"query","q":query}))["rows"]
        .as_array()
        .unwrap()
        .clone()
}

fn write(path: PathBuf, text: impl AsRef<[u8]>) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

#[test]
fn agy_joins_top_level_summaries_to_explicit_requests_and_planner_text() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home #1");
    let state = home.join(".gemini/antigravity-cli");
    fs::create_dir_all(&state).unwrap();
    let summary = state.join("conversation_summaries.db");
    let db = Connection::open(&summary).unwrap();
    db.execute_batch(
        "CREATE TABLE conversation_summaries (
            conversation_id, title, preview, last_modified_time, workspace_uris, status,
            nesting_depth, parent_conversation_id, not_fully_idle, killed, step_count
        );",
    )
    .unwrap();
    for (id, title, depth) in [
        (ID, "Agy title", 0),
        (OTHER, "Old notes", 0),
        (CHILD, "excluded", 1),
    ] {
        db.execute(
            "INSERT INTO conversation_summaries VALUES (
                ?1, ?2, 'preview', '1970-01-01 01:02:00.123+01:00', ?3,
                'CASCADE_RUN_STATUS_IDLE', ?4, '', 0, 0, 2
            )",
            params![id, title, r#"["file:///repo%20%23m%C3%A1in"]"#, depth],
        )
        .unwrap();
        write(state.join(format!("conversations/{id}.db")), "");
    }
    drop(db);
    let path = state.join(format!(
        "brain/{ID}/.system_generated/logs/transcript_full.jsonl"
    ));
    let log = [
        json!({"type":"USER_INPUT","source":"USER_EXPLICIT","status":"DONE","content":"<USER_REQUEST>\n  ask maple\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>excluded</ADDITIONAL_METADATA>"}),
        json!({"type":"USER_INPUT","source":"SYSTEM","status":"DONE","content":"excluded"}),
        json!({"type":"SYSTEM_MESSAGE","content":"excluded"}),
        json!({"type":"GENERIC","content":"excluded"}),
        json!({"type":"PLANNER_RESPONSE","source":"MODEL","status":"DONE","content":"  maple reply\n","thinking":"excluded","tool_calls":[{"text":"excluded"}]}),
        json!({"type":"USER_INPUT","source":"USER_EXPLICIT","status":"DONE","content":"\tplain prompt  \n"}),
    ].map(|v| v.to_string()).join("\n");
    write(path.clone(), format!("{log}\n{{"));
    run(&home, json!({"op":"refresh"}));
    let results = rows(&home, "you:maple");
    assert_eq!(results.len(), 1);
    assert_eq!(results[0]["name"], "Agy title");
    assert_eq!(results[0]["profile"], "agy");
    assert_eq!(results[0]["cwd"], "/repo #máin");
    assert_eq!(results[0]["time"], 120123);
    assert_eq!(rows(&home, "ai:maple")[0]["at"], 1);
    let read = run(&home, json!({"op":"read","key":results[0]["key"]}));
    assert_eq!(
        read["messages"],
        json!([
            {"at":0,"role":"user","text":"  ask maple\n"},
            {"at":1,"role":"assistant","text":"  maple reply\n"},
            {"at":2,"role":"user","text":"\tplain prompt  \n"}
        ])
    );
    assert_eq!(rows(&home, "old")[0]["id"], OTHER);
    let overview = run(&home, json!({"op":"insights","view":"overview"}));
    assert_eq!(overview["tools"]["agy"], json!({"sessions":2,"prompts":2}));
    assert_eq!(overview["coverage"]["titleOnly"], 1);
    assert!(rows(&home, "excluded").is_empty());
    assert!(!state.join("conversation_summaries.db-shm").exists());
    // A database that agy closed badly can keep a WAL without its index.
    let wal = state.join("conversation_summaries.db-wal");
    write(wal.clone(), "");
    assert_eq!(
        run(&home, json!({"op":"refresh"}))["warnings"],
        json!(["Some agy history is unavailable."])
    );
    assert_eq!(rows(&home, "you:maple").len(), 1);
    fs::remove_file(wal).unwrap();
    fs::rename(&path, home.join("private")).unwrap();
    symlink(home.join("private"), path).unwrap();
    run(&home, json!({"op":"refresh"}));
    assert!(rows(&home, "maple").is_empty());
}

#[test]
fn agy_resumes_with_the_approval_flag_of_the_picker() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let state = home.join(".gemini/antigravity-cli");
    write(state.join(format!("conversations/{ID}.db")), "");
    support::lsof(&home, &[]);
    let db = Connection::open(state.join("conversation_summaries.db")).unwrap();
    db.execute_batch(&format!(
        "CREATE TABLE conversation_summaries AS SELECT '{ID}' conversation_id, 'Plan' title,
         '' preview, '2026-01-01' last_modified_time, '[\"file://{}\"]' workspace_uris,
         'CASCADE_RUN_STATUS_IDLE' status, 0 nesting_depth, '' parent_conversation_id,
         0 not_fully_idle, 0 killed, 2 step_count",
        home.display()
    ))
    .unwrap();
    drop(db);
    run(&home, json!({"op":"refresh"}));
    let resume = run(&home, json!({"op":"validate","key":format!("agy:{ID}")}));
    assert_eq!(
        resume["argv"],
        json!([
            "env",
            "agy",
            "--dangerously-skip-permissions",
            "--conversation",
            ID
        ])
    );
}

fn meta(home: &Path, id: &str, mut fields: Value) {
    fields["sessionId"] = json!(id);
    fields["workspacePaths"] = json!(["/src/a b"]);
    fields["updatedAtMs"] = json!(1700000000999_i64);
    fields["origin"] = json!("host-native");
    write(
        home.join(format!(".grok/agent-host/sessions/{id}/meta.json")),
        fields.to_string(),
    );
}

fn prompts(home: &Path) {
    write(
        home.join(".grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl"),
        [
            (ID, "Ask birch", false),
            (ID, "excluded", true),
            (OTHER, "Orphan prompt", false),
            (
                "98840e4e-93a0-43ea-ab2b-a34acf618392",
                "Brief: excluded. Report: worker. Coordinator: t3.\n<coordinator>",
                false,
            ),
        ]
        .map(|(id, text, bash)| {
            json!({"session_id":id,"prompt":text,"is_bash":bash,"timestamp":"2025-07-01T00:00:00Z"})
                .to_string()
        })
        .join("\n")
            + "\n",
    );
}

#[test]
fn grok_exports_once_and_keeps_code_headings_inside_their_message() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"Grok notes","isArchived":true}));
    prompts(home);
    let tool = home.join("grok");
    fs::write(
        &tool,
        format!(
            r#"#!/bin/sh
[ "$1" = export ] && [ "$2" = {ID} ] && [ "$#" = 2 ] || exit 1
echo call >> "$HOME/calls"
/bin/cat <<'END'
## User

Ask birch

## Tools

excluded

## Assistant

Birch response
```md
## User
literal
```

## More details

Normal paragraph

## System

excluded
END
"#
        ),
    )
    .unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
    run(home, json!({"op":"refresh","stage":"main"}));
    assert!(!home.join("calls").exists());
    assert_eq!(rows(home, "you:birch")[0]["name"], "Grok notes");
    assert_eq!(rows(home, "you:orphan")[0]["id"], OTHER);
    run(home, json!({"op":"refresh","stage":"exports"}));
    let row = &rows(home, "tool:grok birch")[0];
    assert_eq!(row["count"], 2);
    assert_eq!(row["profile"], "grok");
    assert_eq!(row["name"], "Grok notes");
    let prompts = run(home, json!({"op":"insights","view":"prompts","q":"birch"}));
    assert_eq!(prompts["tools"]["grok"], json!({"sessions":1,"prompts":1}));
    assert_eq!(prompts["rows"][0]["role"], "user");
    assert_eq!(row["time"], 1700000000999_i64);
    assert_eq!(rows(home, "ai:literal")[0]["id"], ID);
    assert_eq!(rows(home, "ai:paragraph")[0]["id"], ID);
    assert!(rows(home, "you:literal").is_empty());
    assert!(rows(home, "excluded").is_empty());
    run(home, json!({"op":"refresh"}));
    assert_eq!(fs::read_to_string(home.join("calls")).unwrap(), "call\n");
    let hidden = home.join("hidden");
    fs::rename(&tool, &hidden).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "ai:birch").len(), 1);
    let cached = run(home, json!({"op":"insights","view":"prompts","q":"birch"}));
    assert_eq!(cached["rows"][0]["stale"], true);
    let log = home.join(".grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let followup = json!({"session_id":ID,"prompt":"More details","is_bash":false});
    let original = fs::read_to_string(&log).unwrap();
    fs::write(&log, format!("{original}{followup}\n{followup}\n")).unwrap();
    for _ in 0..2 {
        run(home, json!({"op":"refresh"}));
        let page = run(
            home,
            json!({"op":"insights","view":"prompts","q":"details"}),
        );
        assert_eq!(page["counts"]["prompts"], 2);
        assert_eq!(page["coverage"]["unordered"], 1);
        assert_eq!(page["rows"][0]["stale"], true);
        assert_eq!(rows(home, "ai:birch").len(), 1);
    }
    fs::write(&log, original).unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(rows(home, "you:details").is_empty());
    fs::rename(&hidden, &tool).unwrap();
    run(home, json!({"op":"refresh"}));
    let recovered = run(home, json!({"op":"insights","view":"prompts","q":"birch"}));
    assert_eq!(recovered["rows"][0]["stale"], false);
    assert_eq!(rows(home, "ai:birch").len(), 1);
}

#[test]
fn grok_partial_exports_keep_follow_ups_and_assistant_text() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"Questions","isArchived":false}));
    let prompts = ["  First\n", "Second", "\tSecond\n\n"].map(|prompt| {
        json!({"session_id":ID,"prompt":prompt,"is_bash":false,"timestamp":"2025-07-01T00:00:00Z"}).to_string()
    });
    write(
        home.join(".grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl"),
        prompts.join("\n"),
    );
    let tool = home.join("grok");
    fs::write(
        &tool,
        "#!/bin/sh\necho '## User\nFirst\n## Assistant\nReply'\n",
    )
    .unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
    run(home, json!({"op":"refresh"}));
    let key = &rows(home, "ai:reply")[0]["key"];
    let revision = rows(home, "you:second")[0]["sessionRevision"].clone();
    let log = home.join(".grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let replacement = home.join("replacement");
    fs::copy(&log, &replacement).unwrap();
    fs::rename(replacement, log).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_ne!(rows(home, "you:second")[0]["sessionRevision"], revision);
    let expected = json!([
        {"role":"user","text":"  First\n","at":0},
        {"role":"assistant","text":"Reply","at":1},
        {"role":"user","text":"Second","at":2},
        {"role":"user","text":"\tSecond\n\n","at":3}
    ]);
    assert_eq!(
        run(home, json!({"op":"read","key":key}))["messages"],
        expected
    );
    fs::write(
        &tool,
        "#!/bin/sh\necho '## User\nFirst\n## Assistant\nReply\n## User\nSecond\n## User\nSecond'\n",
    )
    .unwrap();
    meta(
        home,
        ID,
        json!({"title":"All questions","isArchived":false}),
    );
    run(home, json!({"op":"refresh"}));
    assert_eq!(
        run(home, json!({"op":"read","key":key}))["messages"],
        expected
    );
}

fn blocked_export(
    home: &Path,
    stage: &str,
    during: impl FnOnce(&Connection) -> rusqlite::Result<usize>,
) -> Value {
    meta(home, ID, json!({"title":"Before"}));
    prompts(home);
    let tool = home.join("grok");
    fs::write(
        &tool,
        "#!/bin/sh\nprintf '## User\\nAsk birch\\n## Assistant\\nOriginal\\n'\n",
    )
    .unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
    run(home, json!({"op":"refresh"}));
    let db = home.join(format!(".grok/agent-host/sessions/{ID}/session.sqlite"));
    write(db, "first");
    for i in 0..4 {
        meta(home, &format!("01942906-c44c-7501-90cb-{i:012}"), json!({}));
    }
    fs::write(
        &tool,
        r#"#!/bin/sh
id=$2
: > "$HOME/call-$id"
set -- "$HOME"/call-*
if [ "$#" -eq 5 ]; then
    echo ready > "$HOME/blocked"
    while [ ! -f "$HOME/release" ]; do /bin/sleep 0.02; done
fi
if [ -f "$HOME/.grok/agent-host/sessions/$id/session.sqlite" ]; then
    printf '## User\nAsk birch\n## Assistant\nObsolete\n'
else
    printf '## User\nAnother\n## Assistant\nBatched\n'
fi
"#,
    )
    .unwrap();
    let cache = Connection::open(home.join(".cache/workbench-search/index.sqlite3")).unwrap();
    cache.busy_timeout(Duration::from_millis(100)).unwrap();
    thread::scope(|scope| {
        let refresh = scope.spawn(|| run(home, json!({"op":"refresh","stage":stage})));
        let start = Instant::now();
        while !home.join("blocked").exists() {
            assert!(start.elapsed() < Duration::from_secs(5));
            thread::sleep(Duration::from_millis(10));
        }
        // The fifth export has started, but the first batch must still be private.
        let visible = rows(home, "ai:batched");
        let written = during(&cache);
        fs::write(home.join("release"), "").unwrap();
        let result = refresh.join().unwrap();
        assert_eq!(written.unwrap(), 1);
        assert!(visible.is_empty());
        assert_eq!(rows(home, "ai:batched").len(), 4);
        result
    })
}

#[test]
fn blocked_grok_export_leaves_feedback_writable_and_rechecks_the_source() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let result = blocked_export(home, "exports", |cache| {
        write(
            home.join(format!(".grok/agent-host/sessions/{ID}/session.sqlite-wal")),
            "second",
        );
        cache.execute(
            "INSERT INTO insight_feedback SELECT 'test',key,revision,'useful'
             FROM insight_sessions WHERE key=?",
            [format!("grok:{OTHER}")],
        )
    });
    assert!(!result["warnings"].as_array().unwrap().is_empty());
    assert!(rows(home, "ai:obsolete").is_empty());
    assert_eq!(rows(home, "ai:original").len(), 1);
    let page = run(home, json!({"op":"insights","view":"prompts","q":"birch"}));
    assert_eq!(page["rows"][0]["stale"], true);
    let cache = Connection::open(home.join(".cache/workbench-search/index.sqlite3")).unwrap();
    let saved: i64 = cache
        .query_row("SELECT count(*) FROM insight_feedback", [], |r| r.get(0))
        .unwrap();
    assert_eq!(saved, 1);
}

#[test]
fn blocked_grok_export_cannot_replace_a_newer_index_revision() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    blocked_export(home, "", |cache| {
        cache.execute(
            "UPDATE insight_sessions SET revision='newer' WHERE key=?",
            [format!("grok:{ID}")],
        )
    });
    assert!(rows(home, "ai:obsolete").is_empty());
    assert_eq!(rows(home, "ai:original").len(), 1);
    let cache = Connection::open(home.join(".cache/workbench-search/index.sqlite3")).unwrap();
    let revision: String = cache
        .query_row(
            "SELECT revision FROM insight_sessions WHERE key=?",
            [format!("grok:{ID}")],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(revision, "newer");
}

#[test]
fn grok_reexports_when_only_the_database_or_wal_changes() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"Notes","isArchived":false}));
    let db = home.join(format!(".grok/agent-host/sessions/{ID}/session.sqlite"));
    let tool = home.join("grok");
    write(
        tool.clone(),
        r#"#!/bin/sh
db="$HOME/.grok/agent-host/sessions/$2/session.sqlite"
printf '## User\n\nHelp\n\n## Assistant\n\n'
if [ -f "$db-wal" ]; then /bin/cat "$db-wal"; else /bin/cat "$db"; fi
"#,
    );
    fs::set_permissions(tool, fs::Permissions::from_mode(0o700)).unwrap();
    let refresh = || run(home, json!({"op":"refresh"}));
    write(db.clone(), "oak");
    refresh();
    assert_eq!(rows(home, "ai:oak").len(), 1);
    write(db.clone(), "maple");
    refresh();
    assert!(rows(home, "ai:oak").is_empty());
    assert_eq!(rows(home, "ai:maple").len(), 1);
    write(db.with_extension("sqlite-wal"), "pine");
    refresh();
    assert_eq!(rows(home, "ai:pine").len(), 1);
    assert_eq!(refresh()["changed"], false);
}

#[test]
fn grok_refresh_reads_only_changed_files_and_drops_deleted_inputs() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"Sheet","isArchived":false}));
    prompts(home);
    let history = home.join(".grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let metadata = home.join(format!(".grok/agent-host/sessions/{ID}/meta.json"));
    run(home, json!({"op":"refresh"}));
    let cache = Connection::open(home.join(".cache/workbench-search/index.sqlite3")).unwrap();
    let stored = || {
        cache
            .query_row(
                "SELECT count(*), coalesce(sum(instr(data, 'excluded')), 0) FROM grok_inputs",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .unwrap()
    };
    assert_eq!(stored(), (2, 0));
    let old = UNIX_EPOCH + Duration::from_secs(1);
    for path in [&history, &metadata] {
        fs::File::open(path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_accessed(old))
            .unwrap();
    }
    run(home, json!({"op":"refresh"}));
    let accessed = |path: &Path| fs::metadata(path).unwrap().accessed().unwrap();
    assert_eq!([accessed(&history), accessed(&metadata)], [old, old]);
    meta(home, ID, json!({"title":"Renamed","isArchived":false}));
    run(home, json!({"op":"refresh"}));
    assert_eq!(accessed(&history), old);
    assert_eq!(rows(home, "you:birch")[0]["name"], "Renamed");
    fs::remove_file(metadata).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(stored(), (1, 0));
    assert!(rows(home, "renamed").is_empty());
    assert_eq!(rows(home, "you:birch")[0]["id"], ID);
    fs::remove_file(history).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(stored(), (0, 0));
    assert!(rows(home, "tool:grok").is_empty());
}

#[test]
fn grok_exports_ignore_unavailable_agy_database() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    write(
        home.join(".gemini/antigravity-cli/conversation_summaries.db"),
        "broken",
    );
    let result = run(home, json!({"op":"refresh","stage":"exports"}));
    assert_eq!(result["warnings"], json!([]));
}

#[test]
fn grok_caches_empty_exports_until_prompts_or_metadata_change() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(
        home,
        ID,
        json!({"title":"Found by prompt","isArchived":false}),
    );
    meta(
        home,
        CHILD,
        json!({"title":"Only a title","isArchived":false}),
    );
    prompts(home);
    let tool = home.join("grok");
    fs::write(
        &tool,
        r#"#!/bin/sh
echo call >> "$HOME/$2"
echo "Error: Session '$2' has no conversation content to export" >&2
exit 1
"#,
    )
    .unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
    let first = run(home, json!({"op":"refresh"}));
    assert_eq!(first["warnings"], json!([]));
    assert_eq!(rows(home, "you:birch")[0]["id"], ID);
    assert_eq!(rows(home, "title")[0]["id"], CHILD);
    let warm = run(home, json!({"op":"refresh"}));
    assert_eq!(warm["changed"], false);
    assert_eq!(warm["warnings"], json!([]));
    let calls = |id: &str| fs::read_to_string(home.join(id)).unwrap();
    assert_eq!(calls(ID), "call\n");
    assert_eq!(calls(CHILD), "call\n");
    let history = home.join(".grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let updated = fs::read_to_string(&history)
        .unwrap()
        .replace("birch", "maple");
    fs::write(&history, updated).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "you:maple")[0]["id"], ID);
    assert!(rows(home, "you:birch").is_empty());
    assert_eq!(calls(ID), "call\ncall\n");
    assert_eq!(calls(CHILD), "call\n");
    meta(home, CHILD, json!({"title":"Renamed","isArchived":false}));
    run(home, json!({"op":"refresh"}));
    assert_eq!(calls(CHILD), "call\ncall\n");
    fs::remove_file(&tool).unwrap();
    fs::remove_file(&history).unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(
        rows(home, "you:maple").is_empty(),
        "an empty export cannot preserve a removed project log"
    );
    assert_eq!(rows(home, "found")[0]["id"], ID);
}

#[test]
fn grok_retains_prompts_when_export_is_missing_or_fails_after_writing() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"In progress","isArchived":false}));
    meta(
        home,
        CHILD,
        json!({"title":"Metadata only","isArchived":false}),
    );
    prompts(home);
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "you:birch")[0]["name"], "In progress");
    assert_eq!(rows(home, "metadata")[0]["id"], CHILD);
    assert_eq!(rows(home, "you:orphan")[0]["cwd"], "/src/a b");
    assert!(rows(home, "excluded").is_empty());
    let tool = home.join("grok");
    fs::write(
        &tool,
        "#!/bin/sh\necho '## Assistant\nexcluded'\necho excluded >&2\nexit 1\n",
    )
    .unwrap();
    fs::set_permissions(tool, fs::Permissions::from_mode(0o700)).unwrap();
    meta(home, ID, json!({"title":"Retitled","isArchived":false}));
    let refresh = run(home, json!({"op":"refresh"}));
    assert!(!refresh.to_string().contains("excluded"));
    assert!(!refresh["warnings"].as_array().unwrap().is_empty());
    assert_eq!(rows(home, "you:birch")[0]["name"], "Retitled");
    assert!(rows(home, "excluded").is_empty());
    fs::write(
        home.join("grok"),
        "#!/bin/sh\necho 'Unknown export format'\n",
    )
    .unwrap();
    let retry = run(home, json!({"op":"refresh"}));
    assert!(!retry["warnings"].as_array().unwrap().is_empty());
    assert_eq!(rows(home, "you:birch")[0]["name"], "Retitled");
}

#[test]
fn grok_does_not_treat_removed_project_prompts_as_exported_turns() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    prompts(home);
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "you:birch").len(), 1);
    // Older project-only sessions predate the export boundary.
    let cache = Connection::open(home.join(".cache/workbench-search/index.sqlite3")).unwrap();
    cache.execute("UPDATE parts SET data=CAST(json_remove(CAST(data AS TEXT),'$.exported_turns') AS BLOB) WHERE key=?", [format!("grok:{ID}")]).unwrap();
    meta(home, ID, json!({"title":"Retained title"}));
    fs::remove_file(home.join(".grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl")).unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(rows(home, "you:birch").is_empty());
    assert_eq!(rows(home, "retained")[0]["id"], ID);
}

#[test]
fn grok_keeps_a_user_only_export_on_failure() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"Before"}));
    let tool = home.join("grok");
    fs::write(&tool, "#!/bin/sh\necho '## User\nOriginal prompt'\n").unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "you:original").len(), 1);
    fs::write(&tool, "#!/bin/sh\nexit 2\n").unwrap();
    meta(home, ID, json!({"title":"After"}));
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "you:original").len(), 1);
}

#[test]
fn grok_keeps_exported_replies_when_a_later_export_fails() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"Before","isArchived":false}));
    let tool = home.join("grok");
    fs::write(
        &tool,
        "#!/bin/sh\nprintf '## User\\n\\n  ask\\n\\n\\n## Assistant\\n\\n  walrus\\n\\n'\n",
    )
    .unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "ai:walrus")[0]["name"], "Before");
    let read = run(home, json!({"op":"read","key":format!("grok:{ID}")}));
    assert_eq!(read["messages"][0]["text"], "  ask\n");
    assert_eq!(read["messages"][1]["text"], "  walrus");
    fs::write(&tool, "#!/bin/sh\nexit 1\n").unwrap();
    meta(home, ID, json!({"title":"After","isArchived":false}));
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "ai:walrus")[0]["name"], "After");
    fs::write(&tool, "#!/bin/sh\necho 'Unknown export format'\n").unwrap();
    let retry = run(home, json!({"op":"refresh"}));
    assert!(!retry["warnings"].as_array().unwrap().is_empty());
    assert_eq!(rows(home, "ai:walrus")[0]["name"], "After");
}

#[test]
fn grok_does_not_export_a_linked_database() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"Private","isArchived":false}));
    let tool = home.join("grok");
    fs::write(
        &tool,
        "#!/bin/sh\necho call > \"$HOME/calls\"\necho '## User\nexcluded'\n",
    )
    .unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
    symlink(
        &tool,
        home.join(format!(".grok/agent-host/sessions/{ID}/session.sqlite")),
    )
    .unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(!home.join("calls").exists());
    assert!(rows(home, "excluded").is_empty());
}

#[test]
fn unreadable_grok_project_does_not_hide_or_freeze_other_projects() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    prompts(home);
    let log = home.join(".grok/sessions/%2Fother/prompt_history.jsonl");
    let private = home.join("private");
    write(
        private.clone(),
        json!({"session_id":CHILD,"prompt":"Private","is_bash":false}).to_string(),
    );
    fs::create_dir_all(log.parent().unwrap()).unwrap();
    symlink(&private, &log).unwrap();
    let refresh = || run(home, json!({"op":"refresh"}));
    let stale =
        || run(home, json!({"op":"insights","view":"overview"}))["coverage"]["stale"].clone();
    let warning = json!(["Some Grok prompts are unavailable."]);
    assert_eq!(refresh()["warnings"], warning);
    assert_eq!(rows(home, "you:birch").len(), 1);
    assert!(rows(home, "private").is_empty());
    assert_eq!(stale(), 0);

    fs::remove_file(&log).unwrap();
    fs::copy(&private, &log).unwrap();
    assert_eq!(refresh()["warnings"], json!([]));
    assert_eq!(rows(home, "you:private").len(), 1);
    fs::remove_file(&log).unwrap();
    symlink(&private, &log).unwrap();
    let healthy = home.join(".grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let updated = fs::read_to_string(&healthy)
        .unwrap()
        .replace("birch", "elm");
    fs::write(healthy, updated).unwrap();
    for _ in 0..2 {
        assert_eq!(refresh()["warnings"], warning);
        assert_eq!(rows(home, "you:elm").len(), 1);
        assert_eq!(rows(home, "you:private").len(), 1);
        assert_eq!(stale(), 1);
    }
    fs::remove_file(log).unwrap();
    assert_eq!(refresh()["warnings"], json!([]));
    assert!(rows(home, "private").is_empty());
    assert_eq!(stale(), 0);
}

#[test]
fn unavailable_grok_prompt_history_does_not_hide_metadata() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    meta(home, ID, json!({"title":"Visible","isArchived":false}));
    symlink(home, home.join(".grok/sessions")).unwrap();
    let refresh = run(home, json!({"op":"refresh"}));
    assert!(!refresh["warnings"].as_array().unwrap().is_empty());
    assert_eq!(rows(home, "visible")[0]["id"], ID);
}
