#[path = "support/insights.rs"]
mod helper;
use helper::run as request;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::PermissionsExt;

#[test]
fn local_preview_has_no_release_send_path_or_transcript_reservation() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let logs = home.join(".claude/projects/demo");
    fs::create_dir_all(&logs).unwrap();
    let secret = format!("PRIVATE {}", "🐦\"\n".repeat(4_000));
    let row = json!({"type":"user","message":{"content":secret}});
    fs::write(
        logs.join("01942906-c44c-7501-90cb-a471bc665c89.jsonl"),
        format!(
            "{row}\n{}\n",
            json!({"type":"custom-title","customTitle":"Demo"})
        ),
    )
    .unwrap();
    assert_eq!(request(home, json!({"op":"refresh"}))["changed"], true);
    let hit = &request(home, json!({"op":"query","q":"private"}))["rows"][0];
    assert_eq!(hit["role"], "user");
    let mut prepare = json!({
        "op":"assess-prepare","machine":"","kind":"prompt",
        "key":hit["key"], "sessionRevision":hit["sessionRevision"],
        "role":hit["role"], "at":hit["at"], "anchor":hit["anchor"], "turn":hit["turn"]
    });
    let first = request(home, prepare.clone());
    assert_eq!(first["allowed"], false);
    assert!(first["reason"].as_str().unwrap().contains("provider"));
    let reference = &first["reference"];
    let mut page = first.clone();
    let mut input = String::new();
    assert!(page["next"].is_string());
    loop {
        input.push_str(page["input"].as_str().unwrap());
        if page["next"].is_null() {
            break;
        }
        page = request(
            home,
            json!({"op":"assess-prepare","machine":"",
            "reference":reference,"cursor":page["next"]}),
        );
        assert_eq!(page["reference"], *reference);
    }
    assert_eq!(first["inputBytes"], input.len());
    let preview: Value = serde_json::from_str(&input).unwrap();
    assert_eq!(preview["messages"][0]["text"], secret);
    prepare["machine"] = json!("remote");
    assert!(request(home, prepare)["error"].is_string());
    let cache = home.join(".cache/workbench-search");
    let file = cache.join("reviews.sqlite3");
    assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    assert!(!String::from_utf8_lossy(&fs::read(file).unwrap()).contains("PRIVATE"));
    let db = Connection::open(cache.join("index.sqlite3")).unwrap();
    db.execute_batch("BEGIN EXCLUSIVE").unwrap();
    for op in ["assess-run", "assess-consent", "assess-lease"] {
        assert!(request(home, json!({"op":op,"reference":reference}))["error"].is_string());
    }
    for _ in 0..2 {
        assert_eq!(
            request(home, json!({"op":"assess-cancel","reference":reference})),
            json!({"cancelled":true})
        );
    }
    assert!(request(home, json!({"op":"assess-run","reference":reference}))["error"].is_string());
}
