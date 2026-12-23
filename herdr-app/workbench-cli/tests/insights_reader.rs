use serde_json::{Value, json};
use std::fs;
use std::path::Path;
use std::process::Command;

fn run(home: &Path, request: &Value) -> Value {
    let output = Command::new(env!("CARGO_BIN_EXE_workbench-search"))
        .env_clear()
        .env("HOME", home)
        .env("PATH", home)
        .arg(request.to_string())
        .output()
        .unwrap();
    assert!(output.status.success() && output.stderr.is_empty());
    serde_json::from_slice(&output.stdout).unwrap()
}

fn index(home: &Path, text: &str, title: &str, uuid: &str) {
    let id = "01942906-c44c-7501-90cb-a471bc665c89";
    let dir = home.join(".claude/projects/test");
    fs::create_dir_all(&dir).unwrap();
    let rows = [
        json!({"type":"user","cwd":home,"sessionId":id,"message":{"content":"Keep going"}}),
        json!({"type":"assistant","message":{"content":"Reply"}}),
        json!({"type":"user","uuid":uuid,"message":{"content":text}}),
        json!({"type":"user","message":{"content":"Last"}}),
        json!({"type":"custom-title","customTitle":title}),
    ];
    fs::write(
        dir.join(format!("{id}.jsonl")),
        rows.iter().map(|v| format!("{v}\n")).collect::<String>(),
    )
    .unwrap();
    assert_eq!(run(home, &json!({"op":"refresh"}))["changed"], true);
}

fn read_hit(home: &Path, q: &str) -> Value {
    let hit = &run(home, &json!({"op":"query","q":q}))["rows"][0];
    assert!(hit["sessionRevision"].is_string());
    assert_eq!(hit["turn"].is_string(), hit["role"] != "name");
    json!({
        "op":"read", "key":hit["key"], "sessionRevision":hit["sessionRevision"],
        "turn":hit["turn"], "role":hit["role"], "at":hit["at"],
        "anchor":hit["anchor"], "byte":hit["byte"]
    })
}

#[test]
fn saved_search_shows_and_locates_a_late_match_inside_one_page() {
    for prefix in ["x".repeat(10_000), "the 🐦 ".repeat(300)] {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let text = format!("{prefix} bold fonts");
        index(home, &text, "Project", "target");
        let hit = &run(home, &json!({"op":"query","q":"you: bold"}))["rows"][0];
        assert!(hit["excerpt"].as_str().unwrap().contains("bold fonts"));
        assert_eq!(hit["byte"], prefix.len() + 1);
    }
}

#[test]
fn late_match_and_single_turn_copy_preserve_every_utf8_byte() {
    for text in [
        format!("{}🐦 bold", "x".repeat(65_535)),
        format!("{}🐦 bold", "\n  line\t\"\\🐦".repeat(11_000)),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        index(home, &text, "Project", "target");
        let mut read = read_hit(home, "bold");
        assert_eq!(read["at"], 2);
        assert_eq!(read["byte"], text.len() - 4);
        let late = run(home, &read);
        let last = &late["messages"][0];
        assert_eq!(last["end"], text.len());
        assert_eq!(last["total"], text.len());
        assert!(last["text"].as_str().unwrap().ends_with("🐦 bold"));
        if text.starts_with('x') {
            assert_eq!(last["start"], 65_412);
            assert_eq!(last["total"], 65_544);
        }
        read["cursor"] = late["prev"].clone();
        let earlier = run(home, &read);
        assert_eq!(earlier["messages"][0]["end"], last["start"]);

        read["cursor"] = Value::Null;
        read["single"] = json!(true);
        read["byte"] = json!(0);
        let mut copied = String::new();
        loop {
            let page = run(home, &read);
            assert_eq!(page["sessionRevision"], read["sessionRevision"]);
            assert_eq!(page["key"], read["key"]);
            assert_eq!(page["messages"].as_array().unwrap().len(), 1);
            let part = &page["messages"][0];
            for field in ["at", "role", "turn", "anchor"] {
                assert_eq!(part[field], read[field]);
            }
            assert_eq!(part["start"], copied.len());
            assert_eq!(part["total"], text.len());
            let body = part["text"].as_str().unwrap();
            assert!(!body.is_empty() && body.len() <= 65_536);
            copied.push_str(body);
            assert_eq!(part["end"], copied.len());
            if page["next"].is_null() {
                assert_eq!(page["more"], false);
                break;
            }
            read["cursor"] = page["next"].clone();
        }
        assert!(copied == text);
    }
}

#[test]
fn copy_reads_large_utf8_chunks_bound_to_one_verified_prompt() {
    const MIB: usize = 1024 * 1024;
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let mut text = format!("needle {}🐦", "x".repeat(MIB - 8));
    text.push_str(&"\x01".repeat(MIB));
    text.push_str(&"z".repeat(8 * MIB - text.len()));
    index(home, &text, "Project", "target");
    let mut read = read_hit(home, "needle");
    read["single"] = json!(true);
    read["limit"] = json!(1);
    read["byte"] = json!(0);
    let ordinary = run(home, &read);
    assert_eq!(ordinary["messages"][0]["end"], 65_536);
    read["copy"] = json!(true);
    for (field, bad) in [
        ("single", json!(false)),
        ("role", json!("assistant")),
        ("anchor", json!("invalid")),
        ("turn", json!("wrong")),
    ] {
        let mut invalid = read.clone();
        invalid[field] = bad;
        assert!(run(home, &invalid)["error"].is_string(), "{field}");
    }
    let mut copied = 0;
    let mut calls = 0;
    loop {
        let part = run(home, &read);
        calls += 1;
        assert!(calls <= 9);
        assert!(serde_json::to_vec(&part).unwrap().len() < 8 * MIB);
        let message = &part["messages"][0];
        assert_eq!(part["sessionRevision"], read["sessionRevision"]);
        assert_eq!(message["turn"], read["turn"]);
        assert_eq!(message["anchor"], read["anchor"]);
        assert_eq!(message["start"], copied);
        assert_eq!(message["total"], text.len());
        let body = message["text"].as_str().unwrap();
        assert!(!body.is_empty() && body.len() <= MIB);
        assert!(text[copied..].starts_with(body));
        copied += body.len();
        assert_eq!(message["end"], copied);
        if calls == 1 {
            assert_eq!(copied, MIB - 1);
            for (field, bad) in [
                ("copy", json!(false)),
                ("anchor", json!("invalid")),
                ("sessionRevision", json!("stale")),
                ("turn", json!("replaced")),
            ] {
                let mut invalid = read.clone();
                invalid["cursor"] = part["next"].clone();
                invalid[field] = bad;
                assert!(run(home, &invalid)["error"].is_string(), "{field}");
            }
        }
        if part["next"].is_null() {
            break;
        }
        read["cursor"] = part["next"].clone();
    }
    assert_eq!(copied, text.len());
    let mut invalid = read.clone();
    invalid["cursor"] = ordinary["next"].clone();
    assert!(run(home, &invalid)["error"].is_string());
    index(home, "replacement", "Project", "target");
    assert!(run(home, &read)["error"].is_string());
}

#[test]
fn session_jumps_and_repeated_turns_keep_their_identity() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    index(home, "Keep going", "Project", "duplicate");
    let mut name = read_hit(home, "project");
    let first = read_hit(home, "keep");
    let reply = read_hit(home, "reply");
    assert_eq!(name["role"], "name");
    assert_eq!(reply["role"], "assistant");
    let messages = &run(home, &name)["messages"];
    assert_eq!(messages[0]["turn"], first["turn"]);
    assert_eq!(messages[1]["turn"], reply["turn"]);
    assert_eq!(messages[2]["anchor"], first["anchor"]);
    assert_ne!(messages[2]["turn"], first["turn"]);
    name["offset"] = json!(2);
    name["limit"] = json!(1);
    let selected = run(home, &name);
    assert_eq!(selected["messages"][0], messages[2]);
    name["cursor"] = selected["prev"].clone();
    assert_eq!(run(home, &name)["messages"][0], messages[1]);
    name["cursor"] = selected["next"].clone();
    assert_eq!(run(home, &name)["messages"][0], messages[3]);
    name["cursor"]["offset"] = json!(0);
    assert!(run(home, &name)["error"].is_string());
    for (field, bad) in [
        ("at", json!(2)),
        ("role", json!("assistant")),
        ("turn", messages[2]["turn"].clone()),
        ("anchor", json!("invalid")),
        ("sessionRevision", Value::Null),
    ] {
        let mut invalid = first.clone();
        invalid[field] = bad;
        assert!(run(home, &invalid)["error"].is_string(), "{field}");
    }
}

#[test]
fn replacements_and_titles_invalidate_hits_and_continuations() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    index(home, "Keep going", "Project", "old");
    let mut read = read_hit(home, "reply");
    read["limit"] = json!(1);
    let page = run(home, &read);
    let name = read_hit(home, "project");
    index(home, "Keep going", "Project", "new");
    assert!(run(home, &name)["error"].is_string());
    for direction in ["prev", "next"] {
        read["cursor"] = page[direction].clone();
        assert!(run(home, &read)["error"].is_string());
    }
    let latest = read_hit(home, "keep");
    index(home, "Keep going", "Renamed", "new");
    assert!(run(home, &latest)["error"].is_string());
}
