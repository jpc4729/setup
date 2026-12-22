use serde_json::{Value, json};
use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::Command;

fn run(home: &Path, request: &Value) -> Value {
    let out = Command::new(env!("CARGO_BIN_EXE_workbench-search"))
        .env("HOME", home)
        .env_remove("XDG_CACHE_HOME")
        .arg(request.to_string())
        .output()
        .unwrap();
    assert!(out.status.success() && out.stderr.is_empty());
    assert!(
        out.stdout.len() < 8 * 1024 * 1024,
        "Herdr would truncate the reply"
    );
    let reply: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(reply["error"].is_null());
    reply
}

enum View {
    Full,
    Prompts,
}

fn check_pages(texts: &[String], at: usize, view: View) {
    let prompts = matches!(view, View::Prompts);
    let home = tempfile::tempdir().unwrap();
    let root = home.path();
    let dir = root.join(".claude/projects/test");
    fs::create_dir_all(&dir).unwrap();
    let id = "01942906-c44c-7501-90cb-a471bc665c89";
    let mut file = fs::File::create(dir.join(format!("{id}.jsonl"))).unwrap();
    for (i, text) in texts.iter().enumerate() {
        let role = if i % 2 == 0 { "user" } else { "assistant" };
        let row = json!({"type":role,"cwd":root,"sessionId":id,"message":{"content":text}});
        writeln!(file, "{row}").unwrap();
    }
    run(root, &json!({"op":"refresh"}));
    let hit = &run(root, &json!({"op":"query","q":"needle"}))["rows"][0];
    assert_eq!(hit["at"], at);
    let mut read = json!({"op":"read","key":hit["key"],"at":at,"anchor":hit["anchor"],
        "byte":hit["byte"],"prompts":prompts});
    let center = run(root, &read);
    assert!(
        center["messages"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["at"] == at && m["text"].as_str().unwrap().contains("needle"))
    );
    let mut pages = std::collections::VecDeque::from([center]);
    for direction in ["prev", "next"] {
        loop {
            let earlier = direction == "prev";
            let page = if earlier { pages.front() } else { pages.back() }.unwrap();
            assert_eq!(page["more"], page["next"].is_object());
            if page[direction].is_null() {
                break;
            }
            assert!(pages.len() < 200, "paging did not finish");
            read["cursor"] = page[direction].clone();
            let reply = run(root, &read);
            if earlier {
                pages.push_front(reply);
            } else {
                pages.push_back(reply);
            }
        }
    }
    let mut actual = vec![String::new(); texts.len()];
    for page in pages {
        let messages = page["messages"].as_array().unwrap();
        assert!(!messages.is_empty());
        for m in messages {
            let i = m["at"].as_u64().unwrap();
            assert!(!prompts || m["role"] == "user");
            actual[usize::try_from(i).unwrap()].push_str(m["text"].as_str().unwrap());
        }
    }
    for (i, text) in texts.iter().enumerate() {
        let expected = if prompts && i % 2 == 1 { "" } else { text };
        assert!(actual[i] == expected, "text lost or repeated at {i}");
    }
}

#[test]
fn large_context_keeps_the_matching_reply_and_pages_both_ways() {
    let mut texts: Vec<_> = (0..30)
        .map(|i| format!("{i} {}", "\u{1}".repeat(50_000)))
        .collect();
    texts[15].push_str(" needle");
    check_pages(&texts, 15, View::Full);
}

#[test]
fn a_single_huge_prompt_opens_on_the_match_and_round_trips_utf8() {
    let pad = "\u{1}\u{1}\u{1}\u{1}🐦".repeat(160_000);
    let texts = [
        "first".into(),
        "one".into(),
        format!("{pad} needle {pad}"),
        "two".into(),
        "last".into(),
    ];
    check_pages(&texts, 2, View::Prompts);
}
