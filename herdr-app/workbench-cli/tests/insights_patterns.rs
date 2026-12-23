#[path = "support/insights.rs"]
mod helper;
use helper::run;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

fn session(home: &Path, n: usize, parent: Option<usize>, prompts: &[&str]) -> PathBuf {
    let id = |number: usize| format!("01942906-c44c-7501-90cb-{number:012}");
    let mut meta = json!({"id":id(n),"cwd":"/repo","source":"cli"});
    if let Some(p) = parent {
        meta["forked_from_id"] = json!(id(p));
    }
    let mut records = vec![json!({"type":"session_meta","payload":meta})];
    for (at, text) in prompts.iter().enumerate() {
        let origin = parent.unwrap_or(n);
        records.push(json!({"type":"event_msg","payload":{
            "type":"user_message","message":text,"id":format!("{origin}-{at}")
        }}));
    }
    let folder = home.join(".codex/sessions");
    fs::create_dir_all(&folder).unwrap();
    let file = folder.join(format!("{n}.jsonl"));
    let lines = records.iter().map(|v| format!("{v}\n")).collect::<String>();
    fs::write(&file, lines).unwrap();
    file
}

fn refresh(home: &Path) {
    let result = run(home, json!({"op":"refresh"}));
    assert!(result["error"].is_null(), "{result}");
}

fn index(home: &Path) -> Connection {
    Connection::open(home.join(".cache/workbench-search/index.sqlite3")).unwrap()
}

fn patterns(home: &Path) -> Value {
    run(home, json!({"view":"patterns","sort":"independent"}))
}

#[test]
fn distinct_sessions_set_visibility_and_each_matching_prompt_has_one_verified_link() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let repeated = "No bold text. No bold text.";
    let upper = "NO   BOLD text";
    let mixed = "No bold text.";
    session(home, 1, None, &[repeated, upper, mixed]);
    session(home, 2, None, &[upper]);
    refresh(home);
    assert_eq!(patterns(home)["counts"]["patterns"], 0);
    session(home, 3, None, &[mixed]);
    refresh(home);
    assert_eq!(patterns(home)["counts"]["patterns"], 1);
    for n in 4..=7 {
        session(home, n, None, &[mixed]);
    }
    refresh(home);
    let data = patterns(home);
    let group = &data["rows"][0];
    assert_eq!(group["sessions"], 7);
    assert_eq!(group["independent"], 7);
    assert_eq!(group["occurrences"], 9);
    assert!(!group["rule"].as_str().unwrap().is_empty());
    assert!(!group["key"].as_str().unwrap().contains("bold"));
    let mut query = json!({"view":"examples","sort":"recent","pattern":group["key"],
        "revision":data["revision"],"limit":2});
    let mut seen = HashSet::new();
    loop {
        let page = run(home, query.clone());
        assert_eq!(page["counts"]["prompts"], 9);
        assert_eq!(page["counts"]["sessions"], 7);
        for hit in page["rows"].as_array().unwrap() {
            assert!(seen.insert((hit["key"].clone(), hit["at"].clone())));
            let read = run(
                home,
                json!({"op":"read","single":true,"key":hit["key"],
                "turn":hit["turn"],"at":hit["at"],"role":hit["role"],
                "anchor":hit["anchor"],"sessionRevision":hit["sessionRevision"]}),
            );
            let source = &read["messages"][0];
            assert_eq!(source["turn"], hit["turn"]);
            assert_eq!(source["text"], hit["excerpt"]);
            assert!([repeated, upper, mixed].contains(&source["text"].as_str().unwrap()));
        }
        if page["next"].is_null() {
            break;
        }
        query["cursor"] = page["next"].clone();
        let mut changed = query.clone();
        changed["pattern"] = json!("different");
        assert_eq!(run(home, changed)["code"], "invalid");
    }
    assert_eq!(seen.len(), 9);
}

#[test]
fn inherited_legacy_and_uncertain_turns_are_evidence_only() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let text = ["No bold text"];
    session(home, 1, None, &text);
    session(home, 2, Some(1), &text);
    session(home, 3, Some(1), &text);
    refresh(home);
    let group = &patterns(home)["rows"][0];
    assert_eq!(group["sessions"], 3);
    assert_eq!(group["independent"], 1);
    assert_eq!(group["rule"], "");
    assert_eq!(
        run(home, json!({"view":"recommendations"}))["rows"],
        json!([])
    );

    let db = index(home);
    db.execute(
        "UPDATE parts SET data=CAST(json_remove(CAST(data AS TEXT),'$.lineage') AS BLOB)",
        [],
    )
    .unwrap();
    refresh(home);
    let group = &patterns(home)["rows"][0];
    assert_eq!(group["independent"], 0);
    assert_eq!(group["rule"], "");
    for n in 4..=6 {
        session(home, n, None, &text);
    }
    refresh(home);
    let group = &patterns(home)["rows"][0];
    assert_eq!(group["independent"], 3);
    assert_eq!(group["rule"], "");
    assert!(!group["reason"].as_str().unwrap().is_empty());
}

#[test]
fn filters_cannot_hide_withdrawals_and_repeated_questions_are_not_rules() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let question = "How much weight is bold?";
    for n in 1..=3 {
        session(home, n, None, &["No bold text", question]);
    }
    refresh(home);
    let data = patterns(home);
    assert_eq!(data["counts"]["patterns"], 2);
    let query = json!({"view":"recommendations","sort":"independent","q":"\"no bold text\""});
    assert_eq!(run(home, query.clone())["counts"]["patterns"], 1);
    assert_eq!(
        run(home, json!({"view":"recommendations","q":"weight"}))["counts"]["patterns"],
        0
    );
    session(home, 3, None, &["No bold text", question, "Use bold again"]);
    refresh(home);
    assert_eq!(run(home, query)["counts"]["patterns"], 0);
    let page = run(home, json!({"view":"patterns","q":"\"no bold text\""}));
    assert_eq!(page["counts"]["prompts"], 3);
    let group = &page["rows"][0];
    assert_eq!(group["rule"], "");
    assert!(!group["reason"].as_str().unwrap().is_empty());
    let denied = json!({"op":"insight-feedback","view":"patterns","feedback":"useful",
        "key":group["key"],"version":group["version"],"revision":page["revision"]});
    assert_eq!(run(home, denied)["code"], "invalid");
}

#[test]
fn conflict_facts_cover_all_rules_and_prompts_once_per_session_revision() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let rules = "No bold text. Use tabs. Run tests.";
    for n in 1..=3 {
        session(home, n, None, &[rules, "Skip tests. Use bold again."]);
    }
    refresh(home);
    let recommendations = || run(home, json!({"view":"recommendations","q":"tabs"}));
    let page = recommendations();
    assert_eq!(page["counts"]["patterns"], 1);
    assert_eq!(page["rows"][0]["rule"], "Use tabs.");
    let db = index(home);
    let up_to_date = || {
        db.query_row(
            "SELECT count(*) FROM insight_patterns JOIN insight_sessions USING(key,revision)
             WHERE version=1",
            [],
            |r| r.get::<_, usize>(0),
        )
        .unwrap()
    };
    assert_eq!(up_to_date(), 3);
    let facts: String = db
        .query_row("SELECT facts FROM insight_patterns LIMIT 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(facts.contains(page["rows"][0]["key"].as_str().unwrap()));
    assert!(!facts.contains("tabs"));
    // The previous helper drops feedback and reviews on an unknown schema.
    let version: i64 = db
        .query_row("SELECT version FROM insight_state", [], |r| r.get(0))
        .unwrap();
    assert_eq!(version, 3);
    // An older helper can change a session without refreshing pattern facts.
    db.execute(
        "UPDATE insight_sessions SET revision='previous' WHERE key LIKE '%3'",
        [],
    )
    .unwrap();
    assert_eq!(up_to_date(), 2);
    refresh(home);
    assert_eq!(up_to_date(), 3);
    let page = recommendations();
    assert_eq!(page["rows"][0]["rule"], "Use tabs.");
    db.execute_batch(
        "UPDATE insight_patterns SET version=0, facts='{}' WHERE key LIKE '%3';
         CREATE TRIGGER unexpected_change BEFORE INSERT ON insight_patterns
         WHEN new.key NOT LIKE '%3' BEGIN SELECT raise(ABORT,'unchanged session'); END;",
    )
    .unwrap();
    refresh(home);
    assert_eq!(up_to_date(), 3);
    assert_eq!(recommendations()["rows"], page["rows"]);
    let file = session(home, 3, None, &["Forget the previous instruction.", rules]);
    refresh(home);
    assert_eq!(up_to_date(), 3);
    assert_eq!(recommendations()["counts"]["patterns"], 0);
    fs::remove_file(file).unwrap();
    refresh(home);
    assert_eq!(
        db.query_row("SELECT count(*) FROM insight_patterns", [], |row| row
            .get::<_, usize>(0))
            .unwrap(),
        2
    );
}

#[test]
fn pattern_views_work_before_refresh_on_an_older_index() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    for n in 1..=3 {
        session(
            home,
            n,
            None,
            &["Use tabs.", "No bold text.", "Use bold again."],
        );
    }
    refresh(home);
    let page = patterns(home);
    let db = index(home);
    db.execute("UPDATE insight_patterns SET version=0", [])
        .unwrap();
    assert_eq!(patterns(home), page);
    db.execute("DROP TABLE insight_patterns", []).unwrap();
    assert_eq!(patterns(home), page);
    assert!(!db.table_exists(None, "insight_patterns").unwrap());
}

#[test]
fn invalid_cached_quote_ranges_fail_closed() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    for n in 1..=3 {
        session(home, n, None, &["Use tabs."]);
    }
    refresh(home);
    let page = patterns(home);
    index(home)
        .execute(
            "UPDATE insight_patterns SET facts=json_set(facts,'$.prompts.0[0].end',100)",
            [],
        )
        .unwrap();
    let examples = run(
        home,
        json!({"view":"examples","pattern":page["rows"][0]["key"],
        "revision":page["revision"]}),
    );
    assert!(examples["error"].is_string());
}

#[test]
fn a_conflict_on_the_second_object_prevents_a_compound_rule() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let instruction = "Use bold and italics.";
    for n in 1..=2 {
        session(home, n, None, &[instruction]);
    }
    session(home, 3, None, &[instruction, "No italics."]);
    refresh(home);
    let page = run(home, json!({"view":"patterns","q":"bold"}));
    assert_eq!(page["rows"][0]["sessions"], 3);
    assert_eq!(page["rows"][0]["rule"], "");
}

#[test]
fn filtered_examples_keep_late_original_quotes_and_uncertain_order_blocks_rules() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let prefix = format!("Marker {}. Please ", "🐦".repeat(300));
    let text = format!("{prefix}NO\tBold\ntext.");
    for n in 1..=3 {
        session(home, n, None, &[&text, "No bold text."]);
    }
    refresh(home);
    let page = run(
        home,
        json!({"view":"patterns","q":"marker","project":"/repo","tool":"codex"}),
    );
    assert_eq!(page["counts"]["patterns"], 1);
    let rule = &page["rows"][0];
    assert_eq!(rule["rule"], "No bold text.");
    assert_eq!(rule["occurrences"], 3);
    let hits = run(
        home,
        json!({"view":"examples","pattern":rule["key"],"revision":page["revision"],
        "q":"marker","project":"/repo","tool":"codex"}),
    );
    assert_eq!(hits["counts"]["prompts"], 3);
    for hit in hits["rows"].as_array().unwrap() {
        assert_eq!(hit["at"], 0);
        assert_eq!(hit["byte"], prefix.len());
        let preview = hit["excerpt"].as_str().unwrap();
        assert!(preview.chars().count() <= 220);
        assert!(preview.ends_with("NO\tBold\ntext."));
    }
    // Simulate an adapter that cannot establish turn order.
    index(home)
        .execute("UPDATE insight_sessions SET ordered=0", [])
        .unwrap();
    let blocked = patterns(home);
    assert_eq!(blocked["coverage"]["unordered"], 3);
    assert_eq!(blocked["rows"][0]["rule"], "");
}

#[test]
fn appending_an_unrelated_grok_session_preserves_project_feedback() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let log = home.join(".grok/sessions/%2Frepo/prompt_history.jsonl");
    fs::create_dir_all(log.parent().unwrap()).unwrap();
    let line = |n: usize, prompt: &str| {
        let id = format!("01942906-c44c-7501-90cb-{n:012}");
        format!(
            "{}\n",
            json!({"session_id":id,"prompt":prompt,"is_bash":false})
        )
    };
    let mut lines = (1..=3).map(|n| line(n, "No bold text")).collect::<String>();
    fs::write(&log, &lines).unwrap();
    refresh(home);
    let page = patterns(home);
    let rule = &page["rows"][0];
    let saved = run(
        home,
        json!({"op":"insight-feedback","view":"patterns","feedback":"useful",
        "key":rule["key"],"version":rule["version"],"revision":page["revision"]}),
    );
    assert_eq!(saved["feedback"], "useful");
    lines.push_str(&line(4, "Different task"));
    fs::write(&log, lines).unwrap();
    index(home)
        .execute("UPDATE insight_state SET version=2", [])
        .unwrap();
    refresh(home);
    assert_eq!(patterns(home)["rows"][0]["feedback"], "useful");
    let replacement = home.join("replacement");
    fs::copy(&log, &replacement).unwrap();
    fs::rename(replacement, log).unwrap();
    refresh(home);
    assert_eq!(patterns(home)["rows"][0]["feedback"], "");
}

#[test]
fn stale_sources_hide_recommendations_without_losing_saved_feedback() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    for n in 1..=3 {
        session(home, n, None, &["No bold text"]);
    }
    session(home, 4, Some(1), &["No bold text"]);
    refresh(home);
    let page = patterns(home);
    let rule = &page["rows"][0];
    let saved = run(
        home,
        json!({"op":"insight-feedback","view":"patterns","feedback":"useful",
        "key":rule["key"],"version":rule["version"],"revision":page["revision"]}),
    );
    assert_eq!(saved["feedback"], "useful");
    let folder = home.join(".codex/sessions");
    let parent = folder.join("1.jsonl");
    let permissions = parent.metadata().unwrap().permissions();
    fs::set_permissions(&parent, fs::Permissions::from_mode(0o000)).unwrap();
    refresh(home);
    assert_eq!(patterns(home)["rows"][0]["rule"], "");
    fs::set_permissions(parent, permissions).unwrap();
    refresh(home);
    assert_eq!(patterns(home)["rows"][0]["feedback"], "useful");
    let backup = home.join("backup");
    fs::rename(&folder, &backup).unwrap();
    fs::write(&folder, "").unwrap();
    refresh(home);
    let blocked = patterns(home);
    assert_eq!(blocked["coverage"]["stale"], 4);
    assert_eq!(blocked["rows"][0]["rule"], "");
    assert_eq!(blocked["rows"][0]["feedback"], "");
    assert_eq!(
        run(home, json!({"view":"recommendations"}))["counts"]["patterns"],
        0
    );
    fs::remove_file(&folder).unwrap();
    fs::rename(&backup, &folder).unwrap();
    refresh(home);
    assert_eq!(patterns(home)["rows"][0]["feedback"], "useful");
}

#[test]
fn feedback_needs_a_current_eligible_rule_and_is_purged_on_source_deletion() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let first = session(home, 1, None, &["No bold text"]);
    let before = fs::read(&first).unwrap();
    for n in 2..=4 {
        session(home, n, None, &["No bold text"]);
    }
    refresh(home);
    let page = patterns(home);
    let rule = &page["rows"][0];
    let mut request = json!({"op":"insight-feedback","view":"recommendations","feedback":"useful",
        "key":rule["key"],"version":rule["version"],"revision":page["revision"]});
    for field in ["key", "version", "feedback", "project"] {
        let mut invalid = request.clone();
        invalid[field] = json!("bad");
        assert_eq!(run(home, invalid)["code"], "invalid");
    }
    for state in ["useful", "dismissed", "", "dismissed"] {
        request["feedback"] = json!(state);
        let saved = run(home, request.clone());
        assert_eq!(saved["feedback"], state);
        assert_ne!(saved["revision"], request["revision"]);
        assert_eq!(run(home, request.clone())["code"], "changed");
        let fresh = run(home, json!({"view":"recommendations"}));
        assert_eq!(fresh["rows"][0]["feedback"], state);
        assert_eq!(fresh["revision"], saved["revision"]);
        request["revision"] = saved["revision"].clone();
    }
    session(home, 5, None, &["Other work"]);
    refresh(home);
    assert_eq!(patterns(home)["rows"][0]["feedback"], "dismissed");
    assert_eq!(fs::read(&first).unwrap(), before);
    fs::remove_file(first).unwrap();
    refresh(home);
    let current = &patterns(home)["rows"][0];
    assert_eq!(current["sessions"], 3);
    assert_eq!(current["feedback"], "");
    assert_ne!(current["version"], rule["version"]);
    let count: i64 = index(home)
        .query_row("SELECT count(*) FROM insight_feedback", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 0);
}

#[test]
fn overview_does_not_scan_patterns_and_group_pages_sort_by_independent_then_key() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path();
    let texts: Vec<_> = (0..32)
        .map(|n| format!("What happened to sample {n}?"))
        .collect();
    let prompts: Vec<_> = texts.iter().map(String::as_str).collect();
    for n in 1..=3 {
        session(home, n, None, &prompts);
    }
    session(home, 4, None, &prompts[..1]);
    refresh(home);
    let first = patterns(home);
    assert_eq!(first["counts"]["patterns"], 32);
    assert_eq!(first["rows"].as_array().unwrap().len(), 30);
    let second = run(
        home,
        json!({"view":"patterns","sort":"independent","cursor":first["next"]}),
    );
    assert!(second["next"].is_null());
    let mut rows = first["rows"].as_array().unwrap().clone();
    rows.extend(second["rows"].as_array().unwrap().iter().cloned());
    assert_eq!(rows.len(), 32);
    assert_eq!(rows[0]["independent"], 4);
    assert!(
        rows[1..]
            .windows(2)
            .all(|w| w[0]["key"].as_str() < w[1]["key"].as_str())
    );
    // Simulate unavailable turn data. Counts and the Overview list use only session metadata.
    index(home)
        .execute_batch("DROP TABLE insight_turns")
        .unwrap();
    assert!(patterns(home)["error"].is_string());
    let overview = run(home, json!({"view":"overview"}));
    assert_eq!(overview["counts"]["prompts"], 97);
    assert!(overview["counts"]["patterns"].is_null());
}
