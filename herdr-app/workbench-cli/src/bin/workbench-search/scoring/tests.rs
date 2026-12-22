use super::*;
use crate::{index, insights, provenance};
use rusqlite::Connection;
use serde_json::{Value, json};

fn messages() -> Vec<Message> {
    [
        ("user", "Make this cleaner."),
        ("assistant", "Which file?"),
        ("user", "Fix tests."),
        ("assistant", "Understood."),
    ]
    .into_iter()
    .enumerate()
    .map(|(at, (role, text))| Message {
        at,
        role: role.into(),
        text: text.into(),
    })
    .collect()
}

fn proposal() -> Value {
    let criteria = ["clarity", "context", "scope", "concision"]
        .into_iter()
        .zip([7, 5, 8, 10])
        .map(|(name, score)| {
            json!({
                "name":name,"score":score,"reason":"A file name would help.",
                "at":0,"role":"user","start":10,"quote":"cleaner"
            })
        })
        .collect::<Vec<_>>();
    json!({
        "criteria":criteria,"score":100,"model":"forged","rubric":"wrong",
        "improvement":"Give the file name.","improvementCriterion":"clarity",
        "rewrite":"Make the index cleaner.","assumptions":"Assumes you meant the index."
    })
}

fn review(raw: &Value) -> Value {
    validate(
        raw.to_string().as_bytes(),
        "prompt",
        Evidence {
            target: 0,
            messages: &messages(),
            ordered: true,
        },
        "fake",
    )
    .unwrap()
}

#[test]
fn only_unique_and_exact_criteria_support_an_estimate_or_a_rewrite() {
    let mut input = proposal();
    let rated = review(&input);
    assert_eq!(rated["score"], 75);
    assert_eq!(rated["model"], "fake");
    assert_ne!(rated["rubric"], "wrong");
    assert_eq!(rated["coverage"], 4);
    assert_eq!(
        rated["cannotAssess"],
        json!([
            "specificity",
            "constraints",
            "verification",
            "autonomy",
            "consistency",
            "efficiency"
        ])
    );
    assert_eq!(rated["rewrite"], "Make the index cleaner.");
    for (key, bad) in [
        ("quote", json!("Cleaner")),
        ("quote", json!("never said")),
        ("quote", json!(" cleaner")),
        ("quote", json!("")),
        ("start", json!(11)),
        ("start", json!(u64::MAX)),
        ("at", json!(2)),
        ("role", json!("assistant")),
        ("score", json!(-1)),
        ("score", json!(11)),
        ("score", json!(7.5)),
        ("score", json!("10")),
        ("score", json!("Cannot assess")),
        ("applicable", json!(false)),
        ("reason", json!(" ")),
        ("reason", json!("Bad \u{1b}[31m control")),
        ("name", json!("friendliness")),
    ] {
        let mut bad_input = input.clone();
        bad_input["criteria"][0][key] = bad;
        let rejected = review(&bad_input);
        assert_eq!(rejected["coverage"], 3);
        assert_eq!(rejected["score"], Value::Null);
        assert_eq!(rejected["rewrite"], "");
        assert_ne!(rejected["abstain"], "");
    }
    let duplicate = input["criteria"][0].clone();
    input["criteria"].as_array_mut().unwrap().push(duplicate);
    assert_eq!(review(&input)["coverage"], 3);
}

#[test]
fn round_half_up_and_require_both_clarity_and_context() {
    let mut input = proposal();
    input["criteria"][0]["score"] = json!(6);
    assert_eq!(review(&input)["score"], 73);
    for index in [0, 1] {
        let mut missing = input.clone();
        missing["criteria"][index]["name"] = json!("constraints");
        let unrated = review(&missing);
        assert_eq!(unrated["coverage"], 4);
        assert_eq!(unrated["score"], Value::Null);
    }
}

#[test]
fn low_scores_need_a_verified_later_effect_and_overall_needs_order_and_reply() {
    let mut input = proposal();
    input["criteria"][0]["score"] = json!(3);
    assert_eq!(review(&input)["coverage"], 3);
    input["criteria"][0]["effect"] = json!({"at":0,"role":"user","start":0,"quote":"Make"});
    assert_eq!(review(&input)["coverage"], 3);
    input["criteria"][0]["effect"] =
        json!({"at":1,"role":"assistant","start":0,"quote":"Which file?"});
    assert_eq!(review(&input)["score"], 65);
    let raw = proposal().to_string();
    let mut turns = messages();
    for (source, ordered) in [(&turns[..1], true), (&turns[..], false)] {
        let result = validate(
            raw.as_bytes(),
            "prompt",
            Evidence {
                target: 0,
                messages: source,
                ordered,
            },
            "fake",
        )
        .unwrap();
        assert_eq!(result["coverage"], 4);
        assert_eq!(result["score"], Value::Null);
    }
    turns.remove(1);
    assert_eq!(
        validate(
            raw.as_bytes(),
            "prompt",
            Evidence {
                target: 0,
                messages: &turns,
                ordered: true
            },
            "fake"
        )
        .unwrap()["score"],
        Value::Null
    );
}

#[test]
fn a_short_continuation_can_use_a_clear_proposal_and_exact_utf8_offsets() {
    let mut turns = messages();
    turns[1].text = "I can fix the index now. Proceed?".into();
    turns[2].text = "✓ Go.".into();
    let mut input = proposal();
    for criterion in input["criteria"].as_array_mut().unwrap() {
        criterion["at"] = json!(2);
        criterion["quote"] = json!("Go.");
        criterion["start"] = json!(4);
        criterion["reason"] = json!("Confirms the preceding proposal.");
        criterion["score"] = json!(10);
    }
    let rate = |raw: &Value| {
        validate(
            raw.to_string().as_bytes(),
            "prompt",
            Evidence {
                target: 2,
                messages: &turns,
                ordered: true,
            },
            "fake",
        )
        .unwrap()
    };
    assert_eq!(rate(&input)["score"], 100);
    input["criteria"][1]["start"] = json!(1);
    assert_eq!(rate(&input)["coverage"], 3);
    assert!(instructions("prompt").contains("brevity"));
}

#[test]
fn a_session_action_must_point_to_an_observation_with_two_distinct_verified_turns() {
    let user = json!({"at":0,"role":"user","start":0,"quote":"Make"});
    let reply = json!({"at":1,"role":"assistant","start":0,"quote":"Which file?"});
    let mut raw = json!({
        "score":99,"action":"Name the file.","actionObservation":0,
        "observations":[{"text":"The reply asks for the missing file.","citations":[user,reply]}]
    });
    let read = |raw: &Value, ordered| {
        validate(
            raw.to_string().as_bytes(),
            "session",
            Evidence {
                target: 0,
                messages: &messages(),
                ordered,
            },
            "fake",
        )
        .unwrap()
    };
    let supported = read(&raw, true);
    assert_eq!(supported["action"], "Name the file.");
    assert_eq!(supported["score"], Value::Null);
    assert!(supported.get("cannotAssess").is_none());
    assert_eq!(read(&raw, false)["observations"], json!([]));
    raw["actionObservation"] = json!(1);
    let unsupported = read(&raw, true);
    assert_eq!(unsupported["action"], "");
    assert_ne!(unsupported["abstain"], "");
    raw["actionObservation"] = json!(0);
    for invalid in [
        json!([user, user]),
        json!([reply,{"at":3,"role":"assistant","start":0,"quote":"Understood."}]),
        json!([user,{"at":1,"role":"assistant","start":0,"quote":"I tested it."}]),
    ] {
        raw["observations"][0]["citations"] = invalid;
        let rejected = read(&raw, true);
        assert_eq!(rejected["observations"], json!([]));
        assert_eq!(rejected["action"], "");
        assert_ne!(rejected["abstain"], "");
    }
}

#[test]
fn every_unrated_prompt_criterion_is_named_even_if_the_model_abstains() {
    let all = [
        "clarity",
        "specificity",
        "context",
        "scope",
        "concision",
        "constraints",
        "verification",
        "autonomy",
        "consistency",
        "efficiency",
    ];
    let empty = review(&json!({"abstain":"No relevant reply."}));
    assert_eq!(empty["cannotAssess"], json!(all));
    let mut input = proposal();
    input["criteria"] = Value::Array(
        all.map(|name| {
            let mut item = input["criteria"][0].clone();
            item["name"] = json!(name);
            item
        })
        .into(),
    );
    assert_eq!(review(&input)["cannotAssess"], json!([]));
    input["criteria"][0]["quote"] = json!("Cleaner");
    input["criteria"][9]["score"] = json!("Cannot assess");
    assert_eq!(
        review(&input)["cannotAssess"],
        json!(["clarity", "efficiency"])
    );
}

fn index() -> Connection {
    let db = Connection::open_in_memory().unwrap();
    index::schema(&db).unwrap();
    provenance::prepare(&db).unwrap();
    db.execute_batch(
        "INSERT INTO sessions VALUES('agent:id','claude','agent','id','/app','Project',100,'path');
         INSERT INTO messages VALUES('agent:id',0,'user','Make this cleaner.'),
                                    ('agent:id',1,'assistant','Which file?'),
                                    ('agent:id',2,'user','Fix tests.'),
                                    ('agent:id',3,'assistant','Understood.');",
    )
    .unwrap();
    provenance::reconcile(&db, &Default::default(), "").unwrap();
    db
}

#[test]
fn ratings_are_local_and_opt_in() {
    let db = index();
    let local = insights::query(&db, &json!({"view":"prompts","ratings":true})).unwrap();
    assert_eq!(local["ratings"], json!([]));
    assert!(local["rows"][0].get("score").is_none());
    let remote = insights::query(&db, &json!({"ratings":true,"machine":"remote"})).unwrap();
    assert!(remote.get("ratings").is_none());
    let ordinary = insights::query(&db, &json!({})).unwrap();
    assert!(ordinary.get("ratings").is_none());
}

fn revision(db: &Connection) -> String {
    db.query_row("SELECT revision FROM insight_sessions", [], |row| {
        row.get(0)
    })
    .unwrap()
}

fn page(db: &Connection, q: &str) -> Value {
    insights::query(db, &json!({"view":"prompts","ratings":true,"q":q})).unwrap()
}

#[test]
fn a_misquote_replaces_the_prior_estimate_without_faking_zero() {
    let db = index();
    let version = revision(&db);
    let original = provenance::generation(&db).unwrap();
    let store =
        |result: &Value| save(&db, "agent:id", &version, 0, "opaque-input-hash", result).unwrap();
    let rated = review(&proposal());
    store(&rated);
    assert_ne!(original, provenance::generation(&db).unwrap());
    let scoped = page(&db, "");
    assert_eq!(
        scoped["ratings"],
        json!([{"model":"fake","rubric":"1","rated":1,"median":75}])
    );
    assert_eq!(scoped["rows"][0]["score"], 75);
    assert_eq!(scoped["rows"][0]["model"], "fake");
    assert!(scoped["rows"][1].get("score").is_none());
    assert_eq!(
        load(&db, "agent:id", &version, 0, "prompt").unwrap(),
        Some(rated)
    );
    assert!(
        load(&db, "agent:id", &version, 0, "session")
            .unwrap()
            .is_none()
    );
    let mut input = proposal();
    input["criteria"][0]["quote"] = json!("Cleaner");
    store(&review(&input));
    let updated = page(&db, "");
    assert_eq!(updated["ratings"], json!([]));
    assert!(updated["rows"][0].get("score").is_none());
    let saved = load(&db, "agent:id", &version, 0, "prompt")
        .unwrap()
        .unwrap();
    assert_eq!(saved["coverage"], 3);
    assert!(!saved.to_string().contains("Cleaner"));
    assert!(!saved.to_string().contains("opaque-input-hash"));
    assert!(!saved.to_string().contains("forged"));
}

#[test]
fn medians_count_one_rating_per_version_in_the_requested_scope() {
    let db = index();
    let version = revision(&db);
    let store = |at, result: &Value| save(&db, "agent:id", &version, at, "bound", result).unwrap();
    let first = review(&proposal());
    store(0, &first);
    store(0, &first);
    let mut raw = proposal();
    for item in raw["criteria"].as_array_mut().unwrap() {
        item["quote"] = json!("Fix");
        item["start"] = json!(0);
        item["at"] = json!(2);
        item["score"] = json!(7);
    }
    let second = validate(
        raw.to_string().as_bytes(),
        "prompt",
        Evidence {
            target: 2,
            messages: &messages(),
            ordered: true,
        },
        "fake",
    )
    .unwrap();
    store(2, &second);
    let mut other = second;
    other["rubric"] = json!("2");
    store(2, &other);
    other["model"] = json!("new");
    store(2, &other);
    let all = page(&db, "");
    assert_eq!(all["counts"]["prompts"], 2);
    assert_eq!(
        all["ratings"],
        json!([
            {"model":"fake","rubric":"1","rated":2,"median":73},
            {"model":"fake","rubric":"2","rated":1,"median":70},
            {"model":"new","rubric":"2","rated":1,"median":70}
        ])
    );
    assert_eq!(all["rows"][1]["model"], "new");
    assert_eq!(all["rows"][1]["rubric"], "2");
    assert_eq!(
        page(&db, "clean")["ratings"],
        json!([{"model":"fake","rubric":"1","rated":1,"median":75}])
    );
    for filter in [
        json!({"q":"!!!"}),
        json!({"q":"Which"}),
        json!({"tool":"other"}),
        json!({"project":"/other"}),
        json!({"from":101}),
        json!({"to":100}),
    ] {
        let mut request = filter;
        request["ratings"] = json!(true);
        let response = insights::query(&db, &request).unwrap();
        assert_eq!(response["ratings"], json!([]));
    }
    let mut histogram = [0; 101];
    histogram[0] = 1;
    histogram[90] = 1;
    histogram[100] = 1;
    assert_eq!(median(&histogram), (3, 90));
}

#[test]
fn stale_scores_are_hidden_and_replaced_or_deleted_sources_lose_all_feedback() {
    for change in [
        "UPDATE messages SET text='New prompt' WHERE at=0",
        "DELETE FROM messages; DELETE FROM sessions;",
    ] {
        let db = index();
        let version = revision(&db);
        save(&db, "agent:id", &version, 0, "bound", &review(&proposal())).unwrap();
        let saved = || load(&db, "agent:id", &version, 0, "prompt").unwrap();
        provenance::reconcile(&db, &["agent:id".into()].into(), "").unwrap();
        assert!(saved().is_none());
        assert_eq!(page(&db, "")["ratings"], json!([]));
        provenance::reconcile(&db, &Default::default(), "").unwrap();
        assert!(saved().is_some());
        db.execute_batch(change).unwrap();
        assert!(saved().is_none());
        provenance::reconcile(&db, &Default::default(), "").unwrap();
        assert_eq!(
            db.query_row("SELECT count(*) FROM insight_reviews", [], |row| row
                .get::<_, usize>(0))
                .unwrap(),
            0
        );
        assert!(save(&db, "agent:id", &version, 0, "bound", &review(&proposal())).is_err());
        provenance::reset(&db).unwrap();
        assert!(!db.table_exists(None, "insight_reviews").unwrap());
    }
}
