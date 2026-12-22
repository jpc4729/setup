use super::*;
use crate::{index, query};
use std::cell::RefCell;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::rc::Rc;
use tempfile::TempDir;

const ID: &str = "01942906-c44c-7501-90cb-a471bc665c89";
const SIX: [&str; 6] = [
    "Plan",
    "Add a test?",
    "Keep going.",
    "I can implement it.",
    "Yes!",
    "Done",
];

struct Fixture {
    home: TempDir,
    reservations: Connection,
    log: PathBuf,
    request: Value,
}

impl Fixture {
    fn new(messages: &[&str], at: usize, kind: &str) -> Self {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join(".codex/sessions");
        fs::create_dir_all(&dir).unwrap();
        let log = dir.join("part.jsonl");
        let header = json!({"type":"session_meta","payload":{"id":ID,"cwd":"/synthetic"}});
        let mut body = format!("{header}\n");
        for (i, text) in messages.iter().enumerate() {
            let ty = if i % 2 == 0 {
                "user_message"
            } else {
                "agent_message"
            };
            let row = json!({"type":"event_msg","payload":{"type":ty,"message":text}});
            body.push_str(&format!("{row}\n"));
        }
        fs::write(&log, body).unwrap();
        let mut db = Connection::open(home.path().join("index")).unwrap();
        index::refresh(home.path(), &mut db, "main").unwrap();
        let request = db
            .query_row(
                "SELECT role,text,key,revision,turn FROM messages JOIN insight_turns USING(key,at)
             JOIN insight_sessions USING(key) WHERE at=?",
                [at],
                |r| {
                    Ok(
                        json!({"op":"assess-prepare","machine":"","kind":kind,"at":at,
                "key":r.get::<_,String>(2)?,"sessionRevision":r.get::<_,String>(3)?,
                "role":r.get::<_,String>(0)?,"turn":r.get::<_,String>(4)?,
                "anchor":query::fingerprint(r)?}),
                    )
                },
            )
            .unwrap();
        Self {
            home,
            log,
            request,
            reservations: Connection::open_in_memory().unwrap(),
        }
    }

    fn db(&self) -> Connection {
        Connection::open(self.home.path().join("index")).unwrap()
    }

    fn call(&self, provider: &dyn Provider, req: &Value) -> Value {
        Reviews {
            home: self.home.path(),
            db: &self.reservations,
            provider,
        }
        .handle(req, || Ok(self.db()))
        .unwrap_or_else(failure)
    }

    fn prepare(&self, provider: &dyn Provider) -> Value {
        let preview = self.call(provider, &self.request);
        assert!(preview["reference"].is_string(), "{preview}");
        preview
    }

    fn op(&self, provider: &dyn Provider, preview: &Value, op: &str) -> Value {
        self.call(provider, &json!({"op":op,"reference":preview["reference"]}))
    }

    fn saved(&self) -> Value {
        let mut req = self.request.clone();
        req["op"] = json!("assess-result");
        self.call(&Unavailable, &req)
    }
}

struct Fake<'a> {
    supervised: bool,
    route: Rc<RefCell<Route>>,
    received: RefCell<Vec<String>>,
    action: RefCell<Option<Box<dyn FnOnce() + 'a>>>,
}

impl Default for Fake<'_> {
    fn default() -> Self {
        Self {
            supervised: false,
            route: Rc::new(RefCell::new(Route {
                recipient: "Test endpoint".into(),
                provider: "Fake".into(),
                model: "Fake 1".into(),
                account: "Personal · default".into(),
                account_suffix: "1290".into(),
                organization: "Test".into(),
                billing: "Test only".into(),
                input_limit: 512 * 1024,
                isolated: true,
                fixed_route: true,
            })),
            received: RefCell::default(),
            action: RefCell::default(),
        }
    }
}

impl Provider for Fake<'_> {
    fn route(&self) -> Option<Route> {
        Some(self.route.borrow().clone())
    }
    fn dispatch(
        &self,
        route: &Route,
        input: &str,
        active: &mut dyn FnMut() -> bool,
    ) -> Result<String, &'static str> {
        assert!(&*self.route.borrow() == route && active());
        if self.supervised {
            return watchdog::tests::send(Path::new("."), input, active);
        }
        self.received.borrow_mut().push(input.to_owned());
        if let Some(action) = self.action.borrow_mut().take() {
            action()
        }
        Ok(json!({"abstain":"No supported improvement."}).to_string())
    }
}

#[test]
fn killing_assess_run_cleans_up_the_group_and_expires_its_reservation() {
    if std::env::args().next().as_deref() == Some("fake-assessment") {
        let home = PathBuf::from(std::env::var_os("TEST_REVIEW_HOME").unwrap());
        let db = Connection::open(home.join("reservations")).unwrap();
        let reference: String = db
            .query_row("SELECT reference FROM reservations", [], |r| r.get(0))
            .unwrap();
        let provider = Fake {
            supervised: true,
            ..Fake::default()
        };
        let _ = Reviews {
            home: &home,
            db: &db,
            provider: &provider,
        }
        .handle(&json!({"op":"assess-run","reference":reference}), || {
            Ok(Connection::open(home.join("index"))?)
        });
        return;
    }
    let mut f = Fixture::new(&SIX, 2, "prompt");
    let dir = f.home.path().join("process");
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("mode"), "block\n").unwrap();
    f.reservations = Connection::open(f.home.path().join("reservations")).unwrap();
    let fake = Fake::default();
    let page = f.prepare(&fake);
    assert_eq!(f.op(&fake, &page, "assess-consent")["authorized"], true);
    watchdog::tests::kill_during_run(
        &dir,
        "review::tests::killing_assess_run_cleans_up_the_group_and_expires_its_reservation",
    );
    assert_eq!(f.saved(), json!({"result":null}));
    assert_eq!(
        f.reservations
            .execute("UPDATE reservations SET lease=0 WHERE state='running'", [])
            .unwrap(),
        1
    );
    let next = f.prepare(&fake);
    assert_eq!(f.op(&fake, &next, "assess-consent")["authorized"], true);
    assert!(f.op(&fake, &next, "assess-run")["result"].is_object());
    assert_eq!(fake.received.borrow().len(), 1);
    assert!(
        !f.reservations
            .prepare("SELECT 1 FROM reservations")
            .unwrap()
            .exists([])
            .unwrap()
    );
}

#[test]
fn release_never_selects_a_provider() {
    assert!(Unavailable.route().is_none());
}

#[test]
fn whole_turn_budgets_and_exact_paged_dispatch() {
    for (kind, limit) in [("prompt", 32768), ("session", 65536)] {
        let text = "🐦".repeat(limit / 4);
        let f = Fixture::new(&[&text, "The reply"], 0, kind);
        let fake = Fake::default();
        let first = f.prepare(&fake);
        assert_eq!(first["allowed"], true);
        assert_eq!(first["included"], 1);
        assert_eq!(first["omittedAt"], 1);
        assert_eq!(first["bodyBytes"], limit);
        assert_eq!(first["omitted"], 1);
        let mut page = first.clone();
        let mut input = String::new();
        loop {
            input.push_str(field(&page, "input"));
            if page["next"].is_null() {
                break;
            }
            page = f.call(
                &fake,
                &json!({"op":"assess-prepare","machine":"",
                "reference":first["reference"],"cursor":page["next"]}),
            );
            assert_eq!(page["reference"], first["reference"]);
        }
        assert_eq!(
            serde_json::from_str::<Value>(&input).unwrap()["messages"][0]["text"],
            text
        );
        assert_eq!(first["inputBytes"], input.len());
        assert_eq!(f.op(&fake, &first, "assess-consent")["authorized"], true);
        let result = f.op(&fake, &first, "assess-run");
        assert_eq!(result["result"]["kind"], kind);
        assert_eq!(f.saved(), result);
        assert_eq!(&*fake.received.borrow(), &[input]);
        assert!(f.op(&fake, &first, "assess-run")["error"].is_string());
        let oversized = Fixture::new(&[&format!("{text}x")], 0, kind);
        let blocked = oversized.prepare(&fake);
        assert_eq!(blocked["included"], 0);
        assert_eq!(blocked["allowed"], false);
        assert!(field(&blocked, "gaps").contains("too large"));
    }
}

#[test]
fn context_stops_each_side_independently_and_discloses_gaps() {
    let fake = Fake::default();
    let prompt = Fixture::new(&SIX, 2, "prompt").prepare(&fake);
    assert_eq!(prompt["included"], 5);
    assert_eq!(prompt["omittedAt"], 5);
    assert!(field(&prompt, "gaps").contains("context"));
    for at in [2, 3] {
        let f = Fixture::new(&SIX, at, "session");
        let page = f.prepare(&fake);
        assert_eq!(page["included"], 6);
        assert_eq!(page["target"], if at == 2 { 2 } else { 0 });
        let input: Value = serde_json::from_str(field(&page, "input")).unwrap();
        for (i, expected) in SIX.iter().enumerate() {
            assert_eq!(input["messages"][i]["text"], *expected);
        }
        assert_eq!(page["gaps"], "");
    }
    let f = Fixture::new(
        &["First", &"x".repeat(32768), "Keep going.", "After"],
        2,
        "prompt",
    );
    let page = f.prepare(&fake);
    assert_eq!(page["included"], 2);
    assert_eq!(page["omitted"], 2);
    assert_eq!(page["omittedAt"], 1);
    assert_eq!(page["allowed"], false);
    assert!(field(&page, "gaps").contains("size"));
    assert!(field(&page, "reason").contains("preceding reply"));
    let f = Fixture::new(
        &[
            "First",
            &"x".repeat(20_000),
            "Implement",
            &"y".repeat(20_000),
        ],
        2,
        "prompt",
    );
    let page = f.prepare(&fake);
    assert_eq!(page["included"], 3);
    assert_eq!(page["omittedAt"], 3);
    let f = Fixture::new(&["Only"], 0, "session");
    assert!(field(&f.prepare(&fake), "gaps").contains("missing"));
    f.db()
        .execute("UPDATE insight_sessions SET ordered=0", [])
        .unwrap();
    let page = f.prepare(&fake);
    assert_eq!(page["allowed"], false);
    assert!(field(&page, "gaps").contains("uncertain"));
}

#[test]
fn invalid_routes_remote_sources_and_unverified_limits_are_refused() {
    let f = Fixture::new(&SIX, 2, "prompt");
    let fake = Fake::default();
    for (name, bad) in [
        ("machine", json!("remote")),
        ("anchor", json!("forged")),
        ("role", json!("assistant")),
        ("provider", json!("injected")),
    ] {
        let mut req = f.request.clone();
        req[name] = bad;
        assert!(f.call(&fake, &req)["error"].is_string());
    }
    let first = f.prepare(&fake);
    for field in [
        "account",
        "ambiguous",
        "organization",
        "model",
        "billing",
        "isolated",
        "fallback",
        "limit",
    ] {
        let invalid = Fake::default();
        {
            let mut route = invalid.route.borrow_mut();
            match field {
                "account" => route.account.clear(),
                "ambiguous" => route.account_suffix.clear(),
                "organization" => route.organization.clear(),
                "model" => route.model.clear(),
                "billing" => route.billing.clear(),
                "isolated" => route.isolated = false,
                "fallback" => route.fixed_route = false,
                _ => route.input_limit = first["bodyBytes"].as_u64().unwrap().try_into().unwrap(),
            }
        }
        let page = f.prepare(&invalid);
        assert_eq!(page["allowed"], false);
        if field == "limit" {
            assert!(crate::field(&page, "reason").contains("input limit"));
        }
        assert!(f.op(&invalid, &page, "assess-consent")["error"].is_string());
        assert!(f.op(&invalid, &page, "assess-run")["error"].is_string());
        assert!(invalid.received.borrow().is_empty());
    }
}

#[test]
fn consent_and_dispatch_require_the_exact_account_and_billing_route() {
    let f = Fixture::new(&SIX, 0, "prompt");
    for key in ["account", "billing"] {
        for before in ["assess-consent", "assess-run"] {
            let fake = Fake::default();
            let page = f.prepare(&fake);
            if before == "assess-run" {
                assert_eq!(f.op(&fake, &page, "assess-consent")["authorized"], true);
            }
            if key == "account" {
                fake.route.borrow_mut().account_suffix = "9834".into();
            } else {
                fake.route.borrow_mut().billing = "Other".into();
            }
            assert_ne!(page[key], f.prepare(&fake)[key]);
            assert_eq!(f.op(&fake, &page, before)["code"], "changed");
            assert!(fake.received.borrow().is_empty());
        }
    }
}

#[test]
fn single_use_consent_cancel_expiry_and_concurrent_submit() {
    let f = Fixture::new(&SIX, 0, "prompt");
    let fake = Fake::default();
    for state in ["prepared", "authorized", "expired"] {
        let page = f.prepare(&fake);
        assert!(f.op(&fake, &page, "assess-run")["error"].is_string());
        if state != "prepared" {
            assert_eq!(f.op(&fake, &page, "assess-consent")["authorized"], true);
        }
        if state == "expired" {
            f.reservations
                .execute("UPDATE reservations SET expires=0", [])
                .unwrap();
            assert_eq!(f.op(&fake, &page, "assess-run")["code"], "expired");
        }
        for _ in 0..2 {
            assert_eq!(f.op(&fake, &page, "assess-cancel")["cancelled"], true);
        }
        assert!(f.op(&fake, &page, "assess-run")["error"].is_string());
    }
    assert!(fake.received.borrow().is_empty());
    let first = f.prepare(&fake);
    let second = f.prepare(&fake);
    for page in [&first, &second] {
        assert_eq!(f.op(&fake, page, "assess-consent")["authorized"], true);
        assert!(f.op(&fake, page, "assess-consent")["error"].is_string());
    }
    let other = Fake::default();
    let running = Fake::default();
    running.action.replace(Some(Box::new(|| {
        assert_eq!(f.op(&other, &first, "assess-lease")["active"], true);
        for page in [&first, &second] {
            assert!(f.op(&other, page, "assess-run")["error"].is_string());
        }
        assert!(other.received.borrow().is_empty());
        f.db().execute_batch("BEGIN IMMEDIATE; ROLLBACK").unwrap();
    })));
    assert_eq!(
        f.op(&running, &first, "assess-run")["result"]["kind"],
        "prompt"
    );
    assert_eq!(running.received.borrow().len(), 1);
    assert!(f.op(&running, &first, "assess-run")["error"].is_string());
}

#[test]
fn detect_raw_source_changes_without_refresh_before_send_and_before_save() {
    for change in [
        "edit",
        "new part",
        "moved split",
        "delete",
        "unreadable",
        "replace",
    ] {
        for timing in ["before", "after"] {
            let f = Fixture::new(&SIX, 0, "prompt");
            let split = f.log.with_file_name("other.jsonl");
            if change == "moved split" {
                let other = "01942906-c44c-7501-90cb-a471bc665c90";
                let text = fs::read_to_string(&f.log).unwrap().replace(ID, other);
                fs::write(&split, text).unwrap();
                index::refresh(f.home.path(), &mut f.db(), "main").unwrap();
            }
            let fake = Fake::default();
            let page = f.prepare(&fake);
            assert_eq!(f.op(&fake, &page, "assess-consent")["authorized"], true);
            let change_source = || {
                let file = &f.log;
                match change {
                    "edit" => {
                        let original = file.metadata().unwrap().modified().unwrap();
                        let text = fs::read_to_string(file).unwrap().replace("Plan", "Edit");
                        fs::write(file, text).unwrap();
                        fs::File::open(file)
                            .unwrap()
                            .set_modified(original)
                            .unwrap();
                    }
                    "new part" => {
                        fs::copy(file, file.with_file_name("added.jsonl")).unwrap();
                    }
                    "moved split" => {
                        let original = split.metadata().unwrap().modified().unwrap();
                        fs::write(&split, fs::read(file).unwrap()).unwrap();
                        fs::File::open(&split)
                            .unwrap()
                            .set_modified(original)
                            .unwrap();
                    }
                    "delete" => fs::remove_file(file).unwrap(),
                    "unreadable" => {
                        fs::set_permissions(file, fs::Permissions::from_mode(0o000)).unwrap()
                    }
                    _ => {
                        let replacement = file.with_file_name("replacement");
                        fs::copy(file, &replacement).unwrap();
                        fs::rename(replacement, file).unwrap();
                    }
                }
            };
            if timing == "before" {
                change_source()
            } else {
                fake.action.replace(Some(Box::new(change_source)));
            }
            assert_eq!(
                f.op(&fake, &page, "assess-run")["code"],
                "changed",
                "{change} {timing}"
            );
            assert_eq!(fake.received.borrow().len(), usize::from(timing == "after"));
            assert!(!f.db().table_exists(None, "insight_reviews").unwrap());
            if change == "moved split" {
                let mut db = f.db();
                index::refresh(f.home.path(), &mut db, "main").unwrap();
                let sessions: usize = db
                    .query_row("SELECT count(*) FROM sessions", [], |r| r.get(0))
                    .unwrap();
                assert_eq!(sessions, 1, "refresh must remove the previous split owner");
            }
        }
    }
}

#[test]
fn late_output_does_not_save_after_loss_of_lease_route_or_window() {
    for mode in ["lease", "route", "stop"] {
        let f = Fixture::new(&SIX, 0, "prompt");
        let fake = Fake::default();
        let page = f.prepare(&fake);
        assert_eq!(f.op(&fake, &page, "assess-consent")["authorized"], true);
        let running = Fake {
            route: Rc::clone(&fake.route),
            ..Fake::default()
        };
        running.action.replace(Some(Box::new(|| match mode {
            "lease" => {
                f.reservations
                    .execute("UPDATE reservations SET lease=0", [])
                    .unwrap();
                assert!(f.op(&fake, &page, "assess-lease")["error"].is_string());
            }
            "route" => fake.route.borrow_mut().billing = "Other".into(),
            _ => {
                for _ in 0..2 {
                    assert_eq!(f.op(&fake, &page, "assess-cancel")["cancelled"], true);
                }
                let second = f.prepare(&fake);
                assert_eq!(f.op(&fake, &second, "assess-consent")["authorized"], true);
                assert!(f.op(&fake, &second, "assess-run")["error"].is_string());
                f.op(&fake, &second, "assess-cancel");
            }
        })));
        assert!(f.op(&running, &page, "assess-run")["error"].is_string());
        assert_eq!(running.received.borrow().len(), 1);
        assert_eq!(f.saved(), json!({"result":null}));
        assert_eq!(
            f.reservations
                .query_row("SELECT count(*) FROM reservations", [], |r| r
                    .get::<_, usize>(0))
                .unwrap(),
            0
        );
    }
}

#[test]
fn a_detected_source_change_hides_the_prior_result_before_refresh() {
    let f = Fixture::new(&SIX, 0, "prompt");
    let fake = Fake::default();
    let page = f.prepare(&fake);
    assert_eq!(f.op(&fake, &page, "assess-consent")["authorized"], true);
    assert_eq!(f.op(&fake, &page, "assess-run")["result"]["kind"], "prompt");
    fs::remove_file(&f.log).unwrap();
    assert_eq!(f.saved()["code"], "changed");
    assert_eq!(
        f.db()
            .query_row("SELECT stale FROM insight_sessions", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
    assert_eq!(f.saved(), json!({"result":null}));
}

#[test]
fn legacy_parts_with_unknown_ancestry_still_have_a_local_preview() {
    let mut f = Fixture::new(&SIX, 0, "session");
    let db = f.db();
    let encoded: Vec<u8> = db
        .query_row("SELECT data FROM parts", [], |r| r.get(0))
        .unwrap();
    let mut legacy: Value = serde_json::from_slice(&encoded).unwrap();
    for field in ["lineage", "ordered"] {
        legacy.as_object_mut().unwrap().remove(field);
    }
    for turn in legacy["turns"].as_array_mut().unwrap() {
        turn.as_object_mut().unwrap().remove("queued");
    }
    db.execute(
        "UPDATE parts SET data=?",
        [serde_json::to_vec(&legacy).unwrap()],
    )
    .unwrap();
    crate::provenance::reconcile(&db, &Default::default(), "main").unwrap();
    let (revision, turn) = db
        .query_row(
            "SELECT revision,turn FROM insight_sessions JOIN insight_turns USING(key) WHERE at=0",
            [],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .unwrap();
    f.request["sessionRevision"] = json!(revision);
    f.request["turn"] = json!(turn);
    assert_eq!(f.prepare(&Unavailable)["included"], 6);
}
