#[path = "support/insights.rs"]
mod helper;
use helper::run;
use serde_json::json;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::time::{Duration, UNIX_EPOCH};

fn claude(home: &Path, n: usize, cwd: &str, ms: u64, turns: &[(&str, &str)]) {
    let id = format!("01942906-c44c-7501-90cb-{n:012}");
    let dir = home.join(".claude/projects/test");
    fs::create_dir_all(&dir).unwrap();
    let mut file = fs::File::create(dir.join(format!("{id}.jsonl"))).unwrap();
    for &(role, text) in turns {
        let event = json!({"type":role,"cwd":cwd,"sessionId":id,"message":{"content":text}});
        writeln!(file, "{event}").unwrap();
    }
    file.set_modified(UNIX_EPOCH + Duration::from_millis(ms))
        .unwrap();
}

#[test]
fn scoped_counts_include_title_only_but_never_live_turns_or_replies() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path();
    claude(
        home,
        1,
        "/app",
        1000,
        &[
            ("user", "quick green apple"),
            ("assistant", "quick green apple"),
            ("user", "quick green apple"),
            ("user", "pear"),
        ],
    );
    claude(home, 2, "/app/web", 2000, &[("user", "quick apple")]);
    let id = "98bb4599-a282-4c3d-9189-b46bf77b1c6e";
    let dir = home.join(format!(".grok/agent-host/sessions/{id}"));
    fs::create_dir_all(&dir).unwrap();
    let meta = json!({"sessionId":id,"title":"quick green apple","workspacePaths":["/app"]});
    fs::write(dir.join("meta.json"), meta.to_string()).unwrap();
    run(home, json!({"op":"refresh"}));

    let all = run(home, json!({"live":[{"terminal":"a"},{"terminal":"b"}]}));
    assert_eq!(
        all["counts"],
        json!({"projects":2,"sessions":3,"prompts":4})
    );
    assert_eq!(all["tools"]["claude"], json!({"sessions":2,"prompts":4}));
    assert_eq!(all["tools"]["grok"], json!({"sessions":1,"prompts":0}));
    assert_eq!(all["coverage"]["titleOnly"], 1);
    assert_eq!(all["coverage"]["withoutReplies"], 1);
    assert_eq!(all["rows"][0]["time"], 2000);
    assert_eq!(all["rows"][2]["time"], 0);
    assert_eq!(
        run(home, json!({"from":1000,"to":2000}))["counts"]["prompts"],
        3
    );
    assert_eq!(run(home, json!({"to":1000}))["counts"]["sessions"], 0);
    assert_eq!(
        run(home, json!({"project":"/app"}))["counts"]["sessions"],
        2
    );
    assert_eq!(run(home, json!({"tool":"grok"}))["counts"]["prompts"], 0);

    let filtered = run(home, json!({"view":"sessions","q":"\"green apple\""}));
    assert_eq!(
        filtered["counts"],
        json!({"projects":1,"sessions":1,"prompts":2})
    );
    assert_eq!(filtered["rows"][0]["at"], 0);
    assert_eq!(filtered["rows"][0]["prompts"], 3);
    assert_eq!(filtered["rows"][0]["messages"], 4);
    assert_eq!(run(home, json!({"q":"quic app"}))["counts"]["prompts"], 3);
    assert_eq!(run(home, json!({"q":"!!!"}))["counts"]["prompts"], 0);
}

#[test]
fn codex_filters_target_the_matching_turn_and_refuse_dirty_coverage() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path();
    let dir = home.join(".codex/sessions");
    fs::create_dir_all(&dir).unwrap();
    let id = "01942906-c44c-7501-90cb-a471bc665c89";
    let meta = json!({"type":"session_meta","payload":{"id":id,"cwd":"/repo","source":"cli"}});
    let prompt =
        |text: &str| json!({"type":"event_msg","payload":{"type":"user_message","message":text}});
    fs::write(
        dir.join("rollout.jsonl"),
        format!("{meta}\n{}\n{}\n", prompt("first"), prompt("next café")),
    )
    .unwrap();
    let req = json!({"view":"prompts","q":"cafe"});
    run(home, json!({"op":"refresh"}));
    let page = run(home, req.clone());
    assert_eq!(page["tools"]["codex"], json!({"sessions":1,"prompts":1}));
    assert_eq!(page["rows"][0]["at"], 1);
    assert_eq!(page["rows"][0]["byte"], 5);
    let db =
        rusqlite::Connection::open(home.join(".cache/workbench-search/index.sqlite3")).unwrap();
    db.execute("UPDATE sessions SET name='Edited'", []).unwrap();
    let dirty = run(home, req);
    assert_eq!(dirty["code"], "upgrade");
    assert!(dirty["counts"].is_null());
}

#[test]
fn prompt_pages_bind_the_request_and_revision_across_equal_timestamps() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path();
    for n in 1..=2 {
        claude(home, n, "/app", 1000, &[("user", "Repeat"); 31]);
    }
    run(home, json!({"op":"refresh"}));
    let mut req = json!({"view":"prompts","limit":500,"q":"rep"});
    let first = run(home, req.clone());
    let rows = first["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 30);
    assert_eq!(rows[0]["anchor"], rows[1]["anchor"]);
    assert_ne!(rows[0]["turn"], rows[1]["turn"]);
    assert!(rows[0]["sessionRevision"].is_string());
    req["cursor"] = first["next"].clone();
    let second = run(home, req.clone());
    assert_eq!(second["rows"][0]["at"], 30);
    assert_eq!(second["rows"][0]["key"], rows[0]["key"]);
    assert_eq!(second["rows"][1]["at"], 0);
    assert!(second["rows"][1]["key"].as_str() > rows[0]["key"].as_str());
    let mut last = req.clone();
    last["cursor"] = second["next"].clone();
    let end = run(home, last);
    assert_eq!(end["rows"].as_array().unwrap().len(), 2);
    assert!(end["next"].is_null());
    let mut invalid = req.clone();
    invalid["cursor"]["offset"] = json!(1);
    assert_eq!(run(home, invalid)["code"], "invalid");
    let mut changed = req.clone();
    changed["project"] = json!("/app");
    assert_eq!(run(home, changed)["code"], "invalid");
    claude(home, 3, "/elsewhere", 3000, &[("user", "more")]);
    run(home, json!({"op":"refresh"}));
    assert_eq!(run(home, req)["code"], "changed");
    assert_eq!(
        run(home, json!({"revision":first["revision"]}))["code"],
        "changed"
    );
}

#[test]
fn preview_uses_the_tokenizer_and_utf8_byte_of_a_late_match() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path();
    let text = format!("{}🐦 bold {}", "x".repeat(65535), "馬".repeat(500));
    claude(home, 1, "/app", 1000, &[("user", &text)]);
    run(home, json!({"op":"refresh"}));
    let hit = &run(home, json!({"view":"prompts","q":"BOL"}))["rows"][0];
    assert_eq!(hit["byte"], 65540);
    assert_eq!(hit["excerptAt"], 81);
    assert_eq!(hit["role"], "user");
    let excerpt = hit["excerpt"].as_str().unwrap();
    assert!(excerpt.starts_with('…') && excerpt.ends_with('…'));
    assert!(excerpt.contains("🐦 bold 馬") && excerpt.chars().count() <= 220);
}

#[test]
fn previews_show_the_specific_search_term_after_repeated_prefixes() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path();
    let query = "overuse of bold fonts in the release summary";
    let prefix = "Check the instruction in this document. ".repeat(8);
    let text = format!("{prefix}{query}");
    claude(home, 1, "/app", 1000, &[("user", &text)]);
    run(home, json!({"op":"refresh"}));
    let hit = &run(home, json!({"view":"prompts","q":query}))["rows"][0];
    assert!(hit["excerpt"].as_str().unwrap().contains(query));
    assert_eq!(hit["byte"], prefix.len());
    claude(home, 2, "/app", 2000, &[("user", "… overuse AND bold")]);
    run(home, json!({"op":"refresh"}));
    let quoted = run(home, json!({"view":"prompts","q":"\"overuse AND bold\""}));
    assert_eq!(quoted["rows"][0]["byte"], 4);
    assert_eq!(quoted["rows"][0]["excerptAt"], 2);
}

#[test]
fn byte_cap_counts_json_escapes_and_stops_before_an_oversized_row() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path();
    let escaped = "\u{1}".repeat(300);
    claude(home, 1, "/app", 2000, &[("user", escaped.as_str()); 40]);
    claude(home, 2, &"x".repeat(65536), 1000, &[("user", "oversized")]);
    run(home, json!({"op":"refresh"}));
    let mut req = json!({"view":"prompts"});
    let mut seen = 0;
    while seen < 40 {
        let page = run(home, req.clone());
        let rows = page["rows"].as_array().unwrap();
        assert!(!rows.is_empty() && rows.len() < 30);
        for row in rows {
            assert_eq!(row["at"], seen);
            seen += 1;
        }
        assert!(page["next"].is_object());
        req["cursor"] = page["next"].clone();
    }
    let error = run(home, req);
    assert_eq!(error["code"], "oversized");
    assert!(error["next"].is_null());
}
