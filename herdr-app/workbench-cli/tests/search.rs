mod support;
use serde_json::{Value, json};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

const ID: &str = "01942906-c44c-7501-90cb-a471bc665c89";
const SECOND: &str = "01942906-c44c-7501-90cb-a471bc665c90";

struct Home(tempfile::TempDir);

impl Home {
    fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }

    fn root(&self) -> &Path {
        self.0.path()
    }

    fn write(&self, path: &str, records: &[Value]) -> PathBuf {
        let file = self.root().join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(
            &file,
            records.iter().map(|v| format!("{v}\n")).collect::<String>(),
        )
        .unwrap();
        file
    }

    fn command(&self, request: Value) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_workbench-search"));
        cmd.env_clear()
            .env("HOME", self.root())
            .env("PATH", self.root())
            .arg(request.to_string());
        cmd
    }

    fn run(&self, request: Value) -> Value {
        let out = self.command(request).output().unwrap();
        assert!(out.status.success());
        assert!(out.stderr.is_empty());
        serde_json::from_slice(&out.stdout).unwrap()
    }

    fn query(&self, q: &str) -> Vec<Value> {
        self.run(json!({"op":"query","q":q}))["rows"]
            .as_array()
            .unwrap()
            .clone()
    }

    fn claude(&self, profile: &str, id: &str, name: &str) -> PathBuf {
        self.write(&format!(".{profile}/projects/test/{id}.jsonl"), &[
            json!({"type":"user","cwd":self.root(),"sessionId":id,"message":{"content":"first prompt"}}),
            json!({"type":"custom-title","customTitle":name}),
            json!({"type":"ai-title","aiTitle":"fallback"}),
        ])
    }
}

fn append(path: &Path, record: Value) {
    writeln!(
        OpenOptions::new().append(true).open(path).unwrap(),
        "{record}"
    )
    .unwrap();
}

#[test]
fn role_boundaries_prefix_phrase_rank_count_page_and_exact_anchor() {
    let home = Home::new();
    let file = home.claude("claude-mode1", ID, "Zulu");
    home.claude("claude", ID, "Quick selection");
    home.claude("claude-reserve", SECOND, "Alpha");
    for row in [
        json!({"type":"assistant","message":{"content":[{"type":"text","text":"quick response"},{"type":"tool_use","text":"excluded"}]}}),
        json!({"type":"user","message":{"content":[{"type":"text","text":"Quick green apple"},{"type":"tool_result","content":"excluded"}]}}),
        json!({"type":"user","isMeta":true,"message":{"content":"excluded"}}),
        json!({"type":"user","isCompactSummary":true,"message":{"content":"excluded"}}),
        json!({"type":"user","message":{"content":"<task-notification>excluded"}}),
        json!({"type":"user","message":{"content":"another quick selection"}}),
    ] {
        append(&file, row);
    }
    assert_eq!(home.run(json!({"op":"refresh"}))["changed"], true);
    assert_eq!(home.run(json!({"op":"refresh"}))["changed"], false);
    let rows = home.query("qui");
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["profile"], "claude");
    assert_eq!(rows[1]["at"], 2);
    assert_eq!(rows[1]["role"], "user");
    assert_eq!(rows[1]["count"], 3);
    assert!(
        rows[1]["excerpt"]
            .as_str()
            .unwrap()
            .contains("Quick green apple")
    );
    assert_eq!(home.query("ai:quick")[0]["count"], 1);
    assert_eq!(home.query("you:")[0]["role"], "user");
    assert_eq!(home.query("you:\"green apple\"")[0]["count"], 1);
    assert!(home.query("\"quick apple\"").is_empty());
    assert!(home.query("excluded").is_empty());
    assert!(home.query("tool:codex").is_empty());
    assert!(home.query("repo:nosuchfolder").is_empty());
    assert_eq!(home.query("after:7d tool:claude is:saved").len(), 3);
    let page = home.run(json!({"op":"query","sort":"name","limit":1,"offset":1}));
    assert_eq!(page["rows"][0]["name"], "Quick selection");
    assert_eq!(page["more"], true);
    let read = home.run(json!({"op":"read","key":rows[1]["key"],"at":rows[1]["at"],"limit":2}));
    assert_eq!(read["offset"], 1);
    assert_eq!(
        read["messages"][1],
        json!({"at":2,"text":"Quick green apple","role":"user"})
    );
    assert_eq!(read["more"], true);
    let tail = home.run(json!({"op":"read","key":rows[1]["key"],"offset":3}));
    assert_eq!(tail["messages"][0]["text"], "another quick selection");
    assert_eq!(tail["more"], false);
    let empty = home.run(json!({"op":"read","key":rows[1]["key"],"cursor":{"offset":4}}));
    assert_eq!(empty["prev"], json!({"offset":3,"byte":0,"reverse":true}));
    let prompts =
        home.run(json!({"op":"read","key":rows[1]["key"],"prompts":true,"offset":1,"limit":1}));
    assert_eq!(prompts["messages"][0]["at"], 2);
    assert_eq!(prompts["more"], true);
}

#[test]
fn pages_detect_reordered_or_removed_matches() {
    let home = Home::new();
    let first = home.claude("claude", ID, "Alpha");
    home.claude("claude", SECOND, "Bravo");
    home.run(json!({"op":"refresh"}));
    let page = |offset| home.run(json!({"op":"query","sort":"name","limit":1,"offset":offset}));
    let revision = page(0)["revision"].clone();
    assert_eq!(page(1)["revision"], revision);
    fs::remove_file(first).unwrap();
    home.run(json!({"op":"refresh"}));
    assert_ne!(page(1)["revision"], revision);
}

#[test]
fn a_title_match_keeps_its_rank_and_opens_the_matching_message() {
    let home = Home::new();
    let file = home.claude("claude", ID, "Bold typography");
    append(
        &file,
        json!({"type":"assistant","message":{"content":"avoid bold headings"}}),
    );
    let other = home.claude("claude", SECOND, "Design");
    append(
        &other,
        json!({"type":"user","message":{"content":"bold text"}}),
    );
    home.run(json!({"op":"refresh"}));
    let rows = home.query("bold");
    let hit = &rows[0];
    assert_eq!(hit["name"], "Bold typography");
    assert_eq!(hit["at"], 1);
    assert_eq!(hit["role"], "assistant");
    assert_eq!(hit["excerpt"], "avoid bold headings");
    assert!(hit["anchor"].is_string());
}

#[test]
fn codex_profiles_split_archive_titles_and_no_automated_records() {
    let home = Home::new();
    let meta = json!({"type":"session_meta","payload":{"cwd":home.root(),"id":ID,"source":"cli"}});
    let user = json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","id":"m1","content":[{"type":"text","text":"orange slice"}]}}});
    let first = home.write(&format!(".codex/sessions/2026/01/01/rollout-a-{ID}.jsonl"), &[
        meta.clone(),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions for excluded"}]}}),
        user.clone(),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"orange slice"}]}}),
        json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","content":[{"type":"Text","text":"violet answer"}]}}}),
        json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","aggregated_output":"excluded"}}}),
    ]);
    home.write(
        &format!(".codex/sessions/2026/01/02/rollout-b-{ID}-split.jsonl"),
        &[
            meta.clone(),
            user.clone(),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"orange tree"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"old format"}}),
        ],
    );
    home.write(
        &format!(".codex-reserve/archived_sessions/rollout-{ID}.jsonl"),
        &[meta, user],
    );
    home.write(
        ".codex/session_index.jsonl",
        &[json!({"id":ID,"thread_name":"Citrus archive"})],
    );
    home.write(&format!(".codex/sessions/rollout-{SECOND}.jsonl"), &[
        json!({"type":"session_meta","payload":{"cwd":home.root(),"id":SECOND,"source":{"subagent":{}}}}),
        json!({"type":"event_msg","payload":{"type":"user_message","message":"excluded"}}),
    ]);
    home.run(json!({"op":"refresh"}));
    let row = home.query("citrus").remove(0);
    assert_eq!(row["profile"], "codex");
    assert_eq!(home.query("you:orange").len(), 2);
    let read = home.run(json!({"op":"read","key":row["key"]}));
    let texts: Vec<_> = read["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| &m["text"])
        .collect();
    assert_eq!(
        texts,
        ["orange slice", "violet answer", "orange tree", "old format"]
    );
    assert!(home.query("excluded").is_empty());
    fs::remove_file(first).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(home.query("violet").is_empty());
}

#[test]
fn live_overlay_counts_identity_and_recovery() {
    let home = Home::new();
    let transcript = home.claude("claude-mode1", ID, "Same");
    home.claude("claude", ID, "Same");
    home.write(
        ".claude-mode1/sessions/42.json",
        &[json!({"pid":42,"sessionId":ID,"cwd":home.root()})],
    );
    let live = json!([{"pid":42,"tool":"claude","name":"Same","cwd":home.root(),"terminal":"studio/t2","time":1,"state":"blocked"}]);
    let current = home.run(json!({"op":"identify","live":live}));
    assert_eq!(current["live"][0]["profile"], "claude-mode1");
    home.run(json!({"op":"refresh"}));
    let page = home.run(json!({"op":"query","state":"blocked","live":live,"limit":1}));
    assert_eq!(
        page["counts"],
        json!({"all":2,"blocked":1,"completed":0,"running":0})
    );
    assert_eq!(page["rows"][0]["profile"], "claude-mode1");
    assert_eq!(page["rows"][0]["terminal"], "studio/t2");
    let mut renamed = live.clone();
    renamed[0]["time"] = json!(4_000_000_000_000_i64);
    renamed[0]["name"] = json!("Terminal label");
    for title in ["Same", "Terminal label"] {
        let result = home.run(json!({"op":"query","state":"blocked","live":renamed,"q":title}));
        assert_eq!(result["rows"][0]["name"], title);
        assert_eq!(result["rows"][0]["terminal"], "studio/t2");
        assert_eq!(result["rows"][0]["time"], renamed[0]["time"]);
        assert_eq!(result["rows"][0]["savedTime"], page["rows"][0]["time"]);
    }
    assert_eq!(
        home.run(json!({"op":"query","q":"is:saved","live":live}))["rows"][0]["profile"],
        "claude"
    );
    assert_eq!(
        home.run(json!({"op":"query","q":"is:running","live":live}))["rows"],
        json!([])
    );
    let same_name = json!([
        {"tool":"claude","name":"Review","terminal":"t3","state":"running","cwd":"/src/project/fix"},
        {"tool":"claude","name":"Review","terminal":"t4","state":"running","cwd":"/src/other/fix"}
    ]);
    let targeted =
        home.run(json!({"op":"query","q":"is:running tool:claude repo:project","live":same_name}));
    assert_eq!(targeted["rows"][0]["terminal"], "t3");
    assert_eq!(targeted["counts"]["all"], 1);
    let key = &page["rows"][0]["key"];
    fs::remove_file(transcript).unwrap();
    assert!(home.run(json!({"op":"validate","key":key}))["error"].is_string());
}

#[test]
fn only_trust_a_recovery_record_for_the_current_rollout() {
    let home = Home::new();
    support::lsof(home.root(), &[]);
    let root = home.root().canonicalize().unwrap();
    let path = home.write(
        &format!(".codex-reserve/sessions/2026/01/03/rollout-a-{ID}.jsonl"),
        &[
            json!({"type":"session_meta","payload":{"id":ID,"cwd":root,"source":"cli"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"inspect"}}),
        ],
    );
    home.write(
        ".local/state/workbench/recovery/t3.json",
        &[json!({
            "id":ID,"cwd":root,"terminal":"t3","pid":22,"created_ms":42,"tool":"codex",
            "socket":home.root().join(".local/state/herdr-core/default/default.sock"),
            "file":path.canonicalize().unwrap()
        })],
    );
    let mut live =
        json!([{"tool":"codex","terminal":"remote/t3","terminalPid":22,"created":42,"cwd":root}]);
    home.run(json!({"op":"refresh"}));
    let row = home.query("inspect").remove(0);
    let validated = home.run(json!({"op":"validate","key":row["key"]}));
    assert_eq!(
        validated["argv"],
        json!([
            "env",
            format!("CODEX_HOME={}/.codex-reserve", home.root().display()),
            "codex",
            "--no-daemon",
            "--yolo",
            "resume",
            ID
        ])
    );
    let config = home.write(".codex-reserve/config.toml", &[]);
    fs::create_dir_all(home.root().join(".codex")).unwrap();
    let alias = home.root().join(".codex/config.toml");
    symlink(config, &alias).unwrap();
    assert!(home.run(json!({"op":"validate","key":row["key"]}))["error"].is_string());
    fs::remove_file(alias).unwrap();
    live[0]["state"] = json!("running");
    let identify = |live: &Value| {
        home.run(json!({"op":"query","live":live,"state":"running"}))["rows"][0].clone()
    };
    assert_eq!(identify(&live)["profile"], "codex-reserve");
    live[0]["created"] = json!(99);
    assert_ne!(identify(&live)["id"], ID);
    live[0]["created"] = json!(42);
    fs::write(
        path,
        json!({"type":"session_meta","payload":{"id":SECOND,"cwd":root,"source":"cli"}})
            .to_string(),
    )
    .unwrap();
    assert_ne!(identify(&live)["id"], ID);
    assert!(home.run(json!({"op":"validate","key":row["key"]}))["error"].is_string());
}

#[test]
fn queued_and_mirrored_events_are_one_message_but_repeated_prompts_remain() {
    let home = Home::new();
    let path = home.claude("claude", ID, "Chat");
    for row in [
        json!({"type":"attachment","attachment":{"type":"queued_command","commandMode":"prompt","prompt":"repeat me"}}),
        json!({"type":"user","uuid":"one","message":{"content":"repeat me"}}),
        json!({"type":"user","uuid":"two","message":{"content":"repeat me"}}),
    ] {
        append(&path, row);
    }
    home.run(json!({"op":"refresh"}));
    assert_eq!(home.query("you:repeat")[0]["count"], 2);
}

#[test]
fn a_worker_brief_excludes_the_entire_split_session() {
    let home = Home::new();
    for (name, text) in [
        (
            "a",
            "Brief: inspect. Report: file. Coordinator: t1. Mode: worker",
        ),
        ("b", "followup"),
    ] {
        home.write(
            &format!(".codex/sessions/rollout-{name}-{ID}.jsonl"),
            &[
                json!({"type":"session_meta","payload":{"cwd":home.root(),"id":ID,"source":"cli"}}),
                json!({"type":"event_msg","payload":{"type":"user_message","message":text}}),
            ],
        );
    }
    home.run(json!({"op":"refresh"}));
    assert!(home.query("followup").is_empty());
}

#[test]
fn a_middle_edit_and_append_do_not_preserve_deleted_text() {
    let home = Home::new();
    let file = home.claude("claude", ID, "Chat");
    let pad = json!({"type":"assistant","message":{"content":"x".repeat(2000)}});
    append(&file, pad.clone());
    append(&file, json!({"type":"user","message":{"content":"secret"}}));
    append(&file, pad);
    home.run(json!({"op":"refresh"}));
    assert_eq!(home.query("secret").len(), 1);
    let data = fs::read_to_string(&file)
        .unwrap()
        .replace("secret", "public");
    fs::write(&file, data).unwrap();
    append(&file, json!({"type":"user","message":{"content":"next"}}));
    home.run(json!({"op":"refresh"}));
    assert!(home.query("secret").is_empty());
    assert_eq!(home.query("public").len(), 1);
    assert_eq!(home.query("next").len(), 1);
}

#[test]
fn private_cache_append_partial_replace_truncate_delete_and_links() {
    let home = Home::new();
    let file = home.claude("claude", ID, "Before");
    let cache = home.root().join(".cache/workbench-search");
    home.run(json!({"op":"refresh"}));
    assert_eq!(
        cache.metadata().unwrap().permissions().mode() & 0o777,
        0o700
    );
    let row = json!({"type":"user","message":{"content":"appended"}});
    let mut out = OpenOptions::new().append(true).open(&file).unwrap();
    write!(out, "{{").unwrap();
    home.run(json!({"op":"refresh"}));
    writeln!(out, "{}", &row.to_string()[1..]).unwrap();
    home.run(json!({"op":"refresh"}));
    let found = home.query("appended").remove(0);
    assert_eq!(found["at"], 1);
    let read = json!({"op":"read","key":found["key"],"at":1,"anchor":found["anchor"]});
    assert_eq!(home.run(read.clone())["messages"][1]["text"], "appended");
    let before = home.query("before")[0]["key"].clone();
    home.claude("claude", ID, "After");
    append(
        &file,
        json!({"type":"user","message":{"content":"different"}}),
    );
    home.run(json!({"op":"refresh"}));
    assert!(home.run(read)["error"].is_string());
    assert!(home.query("appended").is_empty());
    assert_eq!(home.query("after")[0]["key"], before);
    fs::remove_file(&file).unwrap();
    symlink(home.write("outside", &[row]), &file).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(home.query("").is_empty());
    fs::rename(&cache, home.root().join("old")).unwrap();
    symlink(home.root().join("old"), &cache).unwrap();
    assert!(home.run(json!({"op":"refresh"}))["error"].is_string());
}

#[test]
fn refresh_is_atomic_while_another_view_opens() {
    use std::process::Stdio;
    let home = Home::new();
    home.claude("claude", ID, "Initial");
    home.run(json!({"op":"refresh"}));
    let path = home.claude("claude", SECOND, "Second");
    let mut output = OpenOptions::new().append(true).open(&path).unwrap();
    writeln!(output, "{{damaged record").unwrap();
    for i in 0..2500 {
        writeln!(
            output,
            "{}",
            json!({"type":"assistant","message":{"content":format!("hit {i}")}})
        )
        .unwrap();
    }
    let process = home
        .command(json!({"op":"refresh"}))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let count = home.query("").len();
    assert!(matches!(count, 1 | 2));
    let update = home.run(json!({"op":"refresh"}));
    assert!(update["error"].is_null());
    let output = process.wait_with_output().unwrap();
    assert!(output.stderr.is_empty());
    assert!(serde_json::from_slice::<Value>(&output.stdout).unwrap()["error"].is_null());
    assert_eq!(home.query("hit")[0]["count"], 2500);
}

#[test]
fn an_unreadable_project_does_not_hide_readable_siblings() {
    let home = Home::new();
    let dir = home.root().join(".claude/projects");
    for name in ["one", "two"] {
        home.write(
            &format!(".claude/projects/{name}/{ID}.jsonl"),
            &[json!({"type":"user","cwd":home.root(),"message":{"content":name}})],
        );
    }
    let mut projects = dir.read_dir().unwrap().map(|entry| entry.unwrap().path());
    let first = projects.next().unwrap();
    let second = projects.next().unwrap();
    fs::set_permissions(&first, fs::Permissions::from_mode(0o000)).unwrap();
    let refresh = home.run(json!({"op":"refresh"}));
    let inaccessible = first.read_dir().is_err();
    fs::set_permissions(first, fs::Permissions::from_mode(0o700)).unwrap();
    if inaccessible {
        assert_eq!(
            refresh["warnings"],
            json!(["Could not read all claude sessions."])
        );
    }
    assert_eq!(
        home.query(second.file_name().unwrap().to_str().unwrap())
            .len(),
        1
    );
}

#[test]
fn a_failed_folder_read_keeps_the_sessions_it_already_indexed() {
    let home = Home::new();
    home.claude("claude", ID, "Kept");
    let projects = home.root().join(".claude/projects");
    home.run(json!({"op":"refresh"}));
    fs::set_permissions(&projects, fs::Permissions::from_mode(0o000)).unwrap();
    home.run(json!({"op":"refresh"}));
    fs::set_permissions(&projects, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(home.query("kept").len(), 1);
    fs::remove_dir_all(projects).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(home.query("kept").is_empty());
}

#[test]
fn an_index_from_another_version_is_empty_until_a_refresh_rebuilds_it() {
    let home = Home::new();
    home.claude("claude", ID, "Rebuilt");
    home.run(json!({"op":"refresh"}));
    let db = rusqlite::Connection::open(home.root().join(".cache/workbench-search/index.sqlite3"))
        .unwrap();
    db.execute_batch("ALTER TABLE parts ADD COLUMN extra; PRAGMA user_version=0")
        .unwrap();
    drop(db);
    assert!(home.query("rebuilt").is_empty());
    assert!(home.run(json!({"op":"refresh"}))["error"].is_null());
    assert_eq!(home.query("rebuilt").len(), 1);
}

#[test]
fn title_index_upgrades_in_place_and_tracks_renames_and_deletions() {
    let home = Home::new();
    let file = home.claude("claude", ID, "Café notes");
    home.claude("claude", SECOND, "Café notes");
    home.run(json!({"op":"refresh"}));
    let db = rusqlite::Connection::open(home.root().join(".cache/workbench-search/index.sqlite3"))
        .unwrap();
    assert!(db.table_exists(None, "titles").unwrap());
    db.execute_batch(
        "DROP TRIGGER title_replace;
         DROP TRIGGER title_insert;
         DROP TRIGGER title_update;
         DROP TRIGGER title_delete;
         DROP TABLE titles;
         INSERT INTO insight_feedback SELECT 'test',key,revision,'useful' FROM insight_sessions;",
    )
    .unwrap();
    let page =
        |offset| home.run(json!({"op":"query","q":"\"cafe notes\"","limit":1,"offset":offset}));
    let before = page(0);
    assert_eq!(before["counts"]["all"], 2);
    assert!(!db.table_exists(None, "titles").unwrap());
    assert_eq!(home.run(json!({"op":"refresh"}))["changed"], false);
    let matches: usize = db
        .query_row(
            "SELECT count(*) FROM titles WHERE titles MATCH 'cafe'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(matches, 2);
    let feedback: usize = db
        .query_row("SELECT count(*) FROM insight_feedback", [], |r| r.get(0))
        .unwrap();
    assert_eq!(feedback, 2);
    assert_eq!(page(0), before);
    assert_eq!(page(1)["revision"], before["revision"]);
    assert_ne!(page(1)["rows"][0]["key"], before["rows"][0]["key"]);

    home.claude("claude", ID, "Edited");
    home.run(json!({"op":"refresh"}));
    assert_eq!(home.query("cafe").len(), 1);
    assert_eq!(home.query("edi")[0]["id"], ID);
    db.execute("UPDATE sessions SET name='Renamed' WHERE id=?", [ID])
        .unwrap();
    assert!(home.query("edited").is_empty());
    assert_eq!(home.query("renamed")[0]["id"], ID);
    db.execute(
        "INSERT OR REPLACE INTO sessions
         SELECT key,tool,profile,id,cwd,'Legacy',time,path FROM sessions WHERE id=?",
        [ID],
    )
    .unwrap();
    assert!(home.query("renamed").is_empty());
    assert_eq!(home.query("legacy")[0]["id"], ID);
    fs::remove_file(file).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(home.query("legacy").is_empty());
    db.execute(
        "INSERT INTO titles(titles,rank) VALUES('integrity-check',1)",
        [],
    )
    .unwrap();
}

#[test]
fn text_search_does_not_decode_unrelated_saved_sessions() {
    let home = Home::new();
    let file = home.claude("claude", ID, "Rare title");
    append(&file, json!({"type":"user","message":{"content":"needle"}}));
    home.claude("claude", SECOND, "Common");
    home.run(json!({"op":"refresh"}));
    let db = rusqlite::Connection::open(home.root().join(".cache/workbench-search/index.sqlite3"))
        .unwrap();
    // Both the summary decoder and the full session decoder require an integer time.
    db.execute("UPDATE sessions SET time='invalid' WHERE id=?", [SECOND])
        .unwrap();
    for q in ["absent", "ai:", "rare", "needle", "you:needle"] {
        for live in [json!([]), json!([{"terminal":"t1","name":"Rare live"}])] {
            let page = home.run(json!({"op":"query","q":q,"live":live}));
            let count = match q {
                "absent" | "ai:" => 0,
                "rare" if live[0].is_object() => 2,
                _ => 1,
            };
            assert_eq!(page["counts"]["all"], count, "{page}");
        }
    }
}

#[test]
fn a_deleted_transcript_leaves_no_text_in_the_index_files() {
    let home = Home::new();
    let file = home.claude("claude", ID, "zebratoken99 Chat");
    home.claude("claude", SECOND, "Other");
    append(
        &file,
        json!({"type":"user","message":{"content":"zebratoken99 leaked"}}),
    );
    let cache = home.root().join(".cache/workbench-search");
    let stored = || {
        cache.read_dir().unwrap().any(|f| {
            let bytes = fs::read(f.unwrap().path()).unwrap();
            bytes.windows(12).any(|w| w == b"zebratoken99")
        })
    };
    home.run(json!({"op":"refresh"}));
    assert!(stored());
    fs::remove_file(file).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(!stored());
}

#[test]
fn slash_commands_keep_their_arguments_and_injected_rules_are_no_prompt() {
    let home = Home::new();
    let user = |text: &str| json!({"type":"user","cwd":home.root(),"message":{"content":text}});
    home.write(&format!(".claude/projects/test/{ID}.jsonl"), &[
        user("<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>"),
        user("<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>the login fix</command-args>"),
    ]);
    home.write(&format!(".codex/sessions/rollout-{SECOND}.jsonl"), &[
        json!({"type":"session_meta","payload":{"cwd":home.root(),"id":SECOND,"source":"cli"}}),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<user_instructions>house rules"}]}}),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"paint it"}]}}),
    ]);
    home.run(json!({"op":"refresh"}));
    let row = home.query("you:login").remove(0);
    assert_eq!(row["name"], "/review the login fix");
    assert_eq!(row["at"], 0);
    assert!(home.query("house").is_empty());
    assert_eq!(home.query("paint")[0]["name"], "paint it");
}

#[test]
fn names_match_without_accents_as_messages_do() {
    let home = Home::new();
    home.claude("claude", ID, "Café plan");
    home.run(json!({"op":"refresh"}));
    let live =
        json!([{"tool":"claude","name":"Résumé","terminal":"t1","state":"running","cwd":"/src"}]);
    for q in ["cafe", "CAFÉ pl", "\"cafe plan\""] {
        assert_eq!(home.query(q).len(), 1, "{q}");
    }
    assert!(home.query("\"cafe pl\"").is_empty());
    let page = home.run(json!({"op":"query","q":"resume","live":live}));
    assert_eq!(page["rows"][0]["terminal"], "t1");
}

#[test]
fn two_terminals_on_one_session_keep_their_own_rows() {
    let home = Home::new();
    home.claude("claude", ID, "Shared");
    let live: Vec<_> = [(41, "blocked"), (42, "running")]
        .iter()
        .map(|(pid, state)| {
            home.write(
                &format!(".claude/sessions/{pid}.json"),
                &[json!({"pid":pid,"sessionId":ID,"cwd":home.root()})],
            );
            json!({"pid":pid,"tool":"claude","name":"Shared","cwd":home.root(),"terminal":format!("t{pid}"),"state":state})
        })
        .collect();
    home.run(json!({"op":"refresh"}));
    let page = home.run(json!({"op":"query","live":live}));
    assert_eq!(
        page["counts"],
        json!({"all":2,"blocked":1,"completed":0,"running":1})
    );
}

#[test]
fn linked_homes_are_reported_and_a_linked_cache_root_works() {
    let home = Home::new();
    home.claude("claude", ID, "Main");
    symlink(
        home.root().join(".claude"),
        home.root().join(".claude-work"),
    )
    .unwrap();
    fs::create_dir(home.root().join("disk")).unwrap();
    symlink(home.root().join("disk"), home.root().join(".cache")).unwrap();
    assert_eq!(
        home.run(json!({"op":"refresh"}))["warnings"],
        json!(["~/.claude-work is a link, so search skips it."])
    );
    assert_eq!(home.query("main").len(), 1);
}

#[test]
fn a_large_first_record_can_still_resume() {
    let home = Home::new();
    support::lsof(home.root(), &[]);
    home.write(&format!(".claude/projects/test/{ID}.jsonl"), &[
        json!({"type":"user","cwd":home.root(),"sessionId":ID,"message":{"content":[
            {"type":"image","source":{"data":"x".repeat(5 * 1024 * 1024)}},{"type":"text","text":"describe it"}]}}),
    ]);
    home.run(json!({"op":"refresh"}));
    let key = home.query("describe")[0]["key"].clone();
    assert_eq!(
        home.run(json!({"op":"validate","key":key}))["row"]["id"],
        ID
    );
}

#[test]
fn named_claude_profiles_allow_unicode() {
    let home = Home::new();
    home.claude("claude-équipe", ID, "Design");
    home.run(json!({"op":"refresh"}));
    assert_eq!(home.query("design")[0]["profile"], "claude-équipe");
}

#[test]
fn validates_current_owner_cwd_and_id_without_starting_a_process() {
    let home = Home::new();
    support::lsof(home.root(), &[]);
    let file = home.claude("claude-mode1", ID, "Saved");
    home.claude("claude", SECOND, "Default");
    home.run(json!({"op":"refresh"}));
    let primary = home.query("default")[0]["key"].clone();
    assert_eq!(
        home.run(json!({"op":"validate","key":primary}))["argv"],
        json!([
            "env",
            "-u",
            "CLAUDE_CONFIG_DIR",
            "-u",
            "CLAUDE_CODE_PLUGIN_CACHE_DIR",
            "claude",
            "--resume",
            SECOND
        ])
    );
    let key = home.query("saved")[0]["key"].clone();
    let request = json!({"op":"validate","key":key});
    let result = home.run(request.clone());
    assert_eq!(result["row"]["id"], ID);
    let argv = result["argv"].as_array().unwrap();
    assert_eq!(argv.last().unwrap(), ID);
    assert!(argv.contains(&json!(format!(
        "CLAUDE_CONFIG_DIR={}/.claude-mode1",
        home.root().display()
    ))));
    assert!(argv.contains(&json!(format!(
        "CLAUDE_CODE_PLUGIN_CACHE_DIR={}/.claude/plugins",
        home.root().display()
    ))));
    fs::write(
        file,
        format!(
            "{}\n",
            json!({"type":"user","sessionId":SECOND,"cwd":home.root()})
        ),
    )
    .unwrap();
    assert!(home.run(request)["error"].is_string());
}

#[test]
fn benchmark_search() {
    let home = Home::new();
    let size = if cfg!(debug_assertions) { 4 } else { 1000 };
    for i in 0..size {
        let file = home.claude(
            "claude",
            &format!("01942906-c44c-7501-90cb-{i:012}"),
            &format!("Project {i}"),
        );
        for j in 0..50 {
            append(
                &file,
                json!({"type":"assistant","message":{"content":format!("Testing row {i} transaction case {j} with a useful reply")}}),
            );
        }
    }
    let start = Instant::now();
    home.run(json!({"op":"refresh"}));
    eprintln!("build {:?}", start.elapsed());
    let key = home.query("project")[0]["key"].clone();
    for query in [
        json!({"op":"identify"}),
        json!({"op":"query"}),
        json!({"op":"query","q":"project"}),
        json!({"op":"query","q":"transaction"}),
        json!({"op":"read","key":key,"at":22}),
        json!({"op":"refresh"}),
    ] {
        let mut times = Vec::new();
        for _ in 0..if cfg!(debug_assertions) { 1 } else { 21 } {
            let start = Instant::now();
            assert!(home.run(query.clone())["error"].is_null());
            times.push(start.elapsed());
        }
        times.sort();
        eprintln!(
            "{query} median {:?}, p95 {:?}",
            times[times.len() / 2],
            times[times.len() * 95 / 100]
        );
    }
}

// Keep the original search workload unchanged. This one exercises user-only counts
// and pages, including a second process refreshing the same index.
#[test]
fn benchmark_insights() {
    let home = Home::new();
    let sessions = if cfg!(debug_assertions) { 2 } else { 1000 };
    for i in 0..sessions {
        let id = format!("01942906-c44c-7501-90cb-{i:012}");
        let turns = (0..50).map(|j| json!({
            "type":"user","sessionId":id,"cwd":home.root(),
            "message":{"content":format!("Project {i} task {j}. Check the release summary.")}
        })).collect::<Vec<_>>();
        home.write(&format!(".claude/projects/test/{id}.jsonl"), &turns);
    }
    let refresh = json!({"op":"refresh"});
    let start = Instant::now();
    assert!(home.run(refresh.clone())["error"].is_null());
    eprintln!("build {sessions} sessions {:?}", start.elapsed());
    for concurrent in [false, true] {
        for view in ["overview", "prompts"] {
            let request = json!({"op":"insights","view":view,"limit":30});
            let mut samples = Vec::new();
            for _ in 0..if cfg!(debug_assertions) { 1 } else { 21 } {
                let writer = concurrent.then(|| {
                    home.command(refresh.clone())
                        .stdout(std::process::Stdio::piped())
                        .spawn()
                        .unwrap()
                });
                let start = Instant::now();
                let reply = home.run(request.clone());
                samples.push(start.elapsed());
                if let Some(child) = writer {
                    let out = child.wait_with_output().unwrap();
                    assert!(out.status.success());
                    assert!(
                        serde_json::from_slice::<Value>(&out.stdout).unwrap()["error"].is_null()
                    );
                }
                assert_eq!(reply["counts"]["prompts"], sessions * 50, "{reply}");
                assert_eq!(reply["counts"]["sessions"], sessions);
                if view == "prompts" {
                    assert_eq!(reply["rows"].as_array().unwrap().len(), 30);
                }
            }
            samples.sort();
            eprintln!(
                "{view} concurrent={concurrent} median {:?}, p95 {:?}",
                samples[samples.len() / 2],
                samples[samples.len() * 95 / 100]
            );
        }
    }
}
