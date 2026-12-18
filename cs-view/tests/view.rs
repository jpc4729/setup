use std::{env, fs, process::Command};
use unicode_width::UnicodeWidthStr;

const TREE: &str = concat!(
    "c\t/a\t\t/a\t\ta/api/dev\t\t\t0\tr\tapi\tdev\t\t\t\t\t\ta/api/dev\0",
    "p\t/b\t\t/b\t\tb/api\t\t1\t0\tr\tapi\t\tblocked\t\t\t\t\tb/api\0",
    "c\t/m\t\t/m\t\tb/api/main\tb/api\t1\t1\tb\tmain\t\tblocked\t\t\x1b[38;5;180m±1\x1b[0m\t\t\tb/api/main\0",
    "s\tp1\t\t/m\t\t\tb/api|b/api/main\t\t2\ts\t✻ Test\t\tblocked\t\t\t\t\tb/api/main\0",
    "s\tp2\t\t/m\t\t\tb/api|b/api/main\t\t2\ts\t⬡ Ship\t\tdone\t\t\t\t\tb/api/main\0",
    "s\tp3\t\t/m\t\t\tb/api|b/api/main\t\t2\ts\t✦ Run\t\tworking\t\t\t\t\tb/api/main\0",
    "s\tp4\t\t/m\t\t\tb/api|b/api/main\t\t2\ts\tWait\t\tidle\t\t\t\t\tb/api/main\0",
);

const SAVED: &str = "x\tthread\t\t/src\tcodex-reserve\t\t\t\t0\ts\t⬡ 漢👩‍💻évery long title\x1b[2J\r\t\tresume\t\t\t2h\treserve\t\0";

struct View {
    title: String,
    rows: Vec<Vec<String>>,
    positions: String,
    open: String,
    next: String,
}

fn plain(s: &str) -> String {
    let mut parts = s.split("\x1b[");
    let mut text = parts.next().unwrap().to_owned();
    for part in parts {
        text.push_str(part.split_once('m').unwrap().1);
    }
    text
}

fn view(rows: &str, width: u16, open: &str, pins: &str) -> View {
    run(rows, width, open, pins, None, "")
}

fn run(rows: &str, width: u16, open: &str, pins: &str, next: Option<&str>, logos: &str) -> View {
    let id = std::thread::current().id();
    let dir = env::temp_dir().join(format!("cs-view-{}-{id:?}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("rows"), rows).unwrap();
    fs::write(dir.join("open"), open).unwrap();
    fs::write(dir.join("pins"), pins).unwrap();
    if open == "*" {
        fs::write(dir.join("all"), "").unwrap();
    }
    let mut command = Command::new(env!("CARGO_BIN_EXE_cs-view"));
    if let Some(current) = next {
        fs::write(dir.join("next"), "stale").unwrap();
        command.arg(format!("--next={current}"));
    }
    let output = command
        .env("CS_LOGOS", logos)
        .env("CS_LOGO_RGB", "18;52")
        .arg(&dir)
        .arg(width.to_string())
        .arg("--pins")
        .arg(dir.join("pins"))
        .output()
        .unwrap();
    let title = fs::read_to_string(dir.join("title"));
    let positions = fs::read_to_string(dir.join("positions")).unwrap_or_default();
    let open = fs::read_to_string(dir.join("open")).unwrap();
    let next = fs::read_to_string(dir.join("next")).unwrap_or_default();
    fs::remove_dir_all(dir).unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout).unwrap();
    assert!(stdout.is_empty() || stdout.ends_with('\0'));
    let rows = stdout
        .split_terminator('\0')
        .map(|r| r.split('\t').map(str::to_owned).collect())
        .collect();
    View {
        title: plain(title.unwrap().trim_end_matches('\n')),
        rows,
        positions,
        open,
        next,
    }
}

#[test]
fn folded_counts_and_positions_follow_visible_pinned_rows() {
    let pins = " b/api \r\n\n a/api\nb/api\n";
    let folded = view(TREE, 90, "", pins);
    assert_eq!(folded.rows.len(), 2);
    assert!(plain(&folded.rows[0][2]).starts_with("▸ b/api ★"));
    assert!(plain(&folded.rows[0][2]).contains("×1 ✓1 ◐1 ○1"));
    assert!(folded.title.contains("State"));
    assert!(folded.rows[0][2].contains("\x1b[38;2;133;133;133m◐"));
    assert!(folded.rows[0][2].contains("\x1b[38;2;133;133;133m○"));
    assert!(plain(&folded.rows[1][2]).starts_with("  a/api ★ · dev"));
    assert!(folded.title.starts_with("Spaces   × 1  ✓ 1   ^O next"));
    let branch = view(TREE, 90, "b/api\n", pins);
    assert_eq!(branch.rows.len(), 3);
    assert!(plain(&branch.rows[1][2]).starts_with("  ▸ main"));
    assert!(plain(&branch.rows[1][2]).contains("×1 ✓1 ◐1 ○1"));
    let opened = view(TREE, 90, "b/api\nb/api/main\n", pins);
    assert_eq!(opened.positions, "b/api\0\x31\0b/api/main\0\x32\0");
    assert_eq!(opened.rows.len(), 7);
    assert!(plain(&opened.rows[1][2]).contains("±1"));
    assert!(!plain(&opened.rows[0][2]).contains('×'));
    let live = &opened.rows[2];
    assert_eq!(&live[3..], ["/m", "", "", "b/api|b/api/main", "", "b/api"]);
    assert!(!opened.title.contains("State"));
    assert!(plain(&live[2]).starts_with("    × ✻ Test"));
    assert!(live[2].contains("\x1b[38;2;244;135;113m×"));
    assert!(live[2].contains("\x1b[38;2;217;119;87m✻"));
    assert!(live[2].contains("\x1b[38;2;170;178;190mTest"));
    assert!(!live[2].contains("48;"));
    let query = view(TREE, 90, "*", pins);
    assert_eq!(query.rows, opened.rows);
    assert!(query.positions.is_empty());
    let blocked: Vec<_> = query
        .rows
        .iter()
        .filter(|r| r[2].contains("blocked"))
        .map(|r| r[1].as_str())
        .collect();
    assert_eq!(blocked, ["p1"]);
}

#[test]
fn session_titles_align_with_and_without_a_logo() {
    let rows = format!("{TREE}s\tp5\t\t/m\t\t\t\t\t2\ts\tShell\t\tpaused\t\t\t\t\t\0");
    for (logos, marks) in [
        ("", ["✻", "⬡", "✦"]),
        ("font", ["\u{fc001}", "\u{fc002}", "\u{fc003}"]),
    ] {
        let opened = run(&rows, 90, "*", "", None, logos);
        assert_eq!(opened.rows.len(), 8);
        for (row, (glyph, mark, title, tool, state)) in opened.rows[3..].iter().zip([
            ("×", marks[0], "Test", "Claude", "blocked"),
            ("✓", marks[1], "Ship", "Codex", "done"),
            ("◐", marks[2], "Run", "Agy", "working"),
            ("○", " ", "Wait", "", "idle"),
            ("·", " ", "Shell", "", "unknown"),
        ]) {
            let display = plain(&row[2]);
            let visible: String = display.chars().take(90).collect();
            assert!(visible.starts_with(&format!("    {glyph} {mark} {title}")));
            assert!(!visible.contains(state));
            assert!(display.contains(tool) && display.contains(state));
        }
        assert!(opened.rows[7][2].contains("paused"));
    }
}

#[test]
fn kitty_logos_keep_their_image_ids_and_title_alignment() {
    let image = "\u{10eeee}\u{305}\u{305}\u{10eeee}\u{305}\u{30d}";
    let opened = run(TREE, 90, "*", "", None, "kitty");
    for (row, (id, title, search)) in opened.rows[3..].iter().zip([
        (1, "Test", "Claude blocked"),
        (2, "Ship", "Codex done"),
        (3, "Run", "Agy working"),
        (0, "Wait", "idle"),
    ]) {
        if id != 0 {
            assert!(row[2].contains(&format!("\x1b[38;2;18;52;{id}m{image}\x1b[0m")));
        }
        let display = plain(&row[2]);
        assert_eq!(display.split_once(title).unwrap().0.width(), 9);
        assert!(display.ends_with(search));
    }
    let narrow = run(TREE, 3, "*", "", None, "kitty");
    assert!(plain(&narrow.rows[3][2]).starts_with("× ✻"));
    let saved = run(SAVED, 17, "", "", None, "kitty");
    let display = plain(&saved.rows[0][2]);
    assert!(display.starts_with(&format!("↺ {image} 漢")));
    assert!(display.contains("Codex-reserve saved resume"));
}

#[test]
fn narrow_session_rows_keep_the_state_and_logo_before_indentation() {
    for (width, prefix) in [(1, "×"), (2, "× "), (3, "× ✻"), (7, "    × ✻")] {
        let opened = view(TREE, width, "*", "");
        let display = plain(&opened.rows[3][2]);
        let (visible, search) = display.split_once("Claude").unwrap();
        assert_eq!(visible, format!("{prefix}        "));
        assert!(search.contains("blocked") && search.contains("Test"));
    }
}

#[test]
fn long_profiles_leave_room_for_owner_and_stay_searchable() {
    let row = "r\tfile\t\t/m\tprivate\t\t\t\t0\ts\t✻ Task\t\tresume\t\t\t2m\tmaximum-plan-with-a-very-long-name\torg/service/a-very-deeply-nested-folder/with-spaces\0";
    let result = view(row, 117, "", "");
    assert!(result.title.contains("Owner"));
    let text = plain(&result.rows[0][2]);
    assert!(text.contains("maximum-pla…  org"));
    assert!(text.contains("maximum-plan-with-a-very-long-name"));
    assert!(!text.contains("private"));
}

#[test]
fn next_opens_only_missing_ancestors_and_cycles_by_urgency_then_pin_order() {
    let second_repo = TREE
        .split_once('\0')
        .unwrap()
        .1
        .replace("b/api", "z/ui")
        .replace("p1", "-z1")
        .replace("p2", "z2");
    let rows = format!("{TREE}{second_repo}");
    let pick = |id, open| run(&rows, 90, open, "z/ui\n", Some(id), "");
    let first = pick("", "other\nz/ui");
    assert_eq!(first.open, "other\nz/ui\nz/ui/main\n");
    assert_eq!(first.next, "3");
    assert_eq!(first.rows[2][1], "-z1");
    let second = pick("-z1", &first.open);
    assert_eq!(second.open, "other\nz/ui\nz/ui/main\nb/api\nb/api/main\n");
    assert_eq!(second.next, "10");
    assert_eq!(second.rows[9][1], "p1");
    assert_eq!(pick("p1", &second.open).next, "4");
    assert_eq!(pick("z2", &second.open).next, "11");
    assert_eq!(pick("p2", &second.open).next, "3");
    assert_eq!(pick("p3", &second.open).next, "3");
    assert_eq!(run(SAVED, 90, "", "", Some(""), "").next, "");
    let filtered = run(TREE, 90, "*", "", Some("p1"), "");
    assert_eq!(filtered.next, "");
    assert_eq!(filtered.open, "*");
}

#[test]
fn flat_pins_move_only_checkouts_and_never_reorder_sessions() {
    let rows = concat!(
        "c\t/b\t\t/b\t\t\t\t\t0\tr\tbee\tdev\t+ new\t\t\t\t\tb/bee/dev\0",
        "c\t/a\t\t/a\t\t\t\t\t0\tr\tace\tmain\t+ new\t\t\t\t\ta/ace/main\0",
        "s\t1\t\t/b\t\t\t\t\t0\ts\tOne\t\tdone\t\t\t\t\tb/bee/dev\0",
        "s\t2\t\t/a\t\t\t\t\t0\ts\tTwo\t\tidle\t\t\t\t\ta/ace/main\0",
        "s\t3\t\t/b\t\t\t\t\t0\ts\tThree\t\tworking\t\t\t\t\tb/bee/dev\0",
    );
    let flat = view(rows, 72, "", "a/ace\n");
    let order: Vec<_> = flat.rows.iter().map(|r| r[1].as_str()).collect();
    assert_eq!(order, ["/a", "/b", "1", "2", "3"]);
    assert!(plain(&flat.rows[0][2]).starts_with("  ace ★ · main"));
    assert!(flat.rows[1..].iter().all(|r| !r[2].contains('★')));
}

#[test]
fn here_clips_at_graphemes_keeps_search_terms_and_hides_private_fields() {
    for width in [1, 3, 10, 17, 36, 80] {
        let here = view(SAVED, width, "", "");
        let row = &here.rows[0];
        assert_eq!(&row[..2], ["x", "thread"]);
        assert_eq!(&row[3..], ["/src", "codex-reserve", "", "", "", ""]);
        let display = plain(&row[2]);
        assert_eq!(here.title.width(), usize::from(width));
        assert!(!here.title.contains("Owner") && !here.title.contains("Path"));
        assert!(!here.title.contains("State"));
        for hidden in ["●", "/src", "thread", "\r"] {
            assert!(!display.contains(hidden));
        }
        assert!(!row[2].contains("\x1b[2J"));
        let (visible, search) = display.split_once("Codex-reserve").unwrap();
        assert_eq!(visible.width(), usize::from(width) + 8);
        assert!(visible.starts_with(if width < 3 { "↺" } else { "↺ ⬡" }));
        assert!(!visible.contains("saved"));
        assert!(search.contains("saved") && search.contains("resume"));
        assert!(display.contains("漢👩‍💻évery long title"));
        if width == 17 {
            assert!(display.starts_with("↺ ⬡ 漢👩‍💻évery lo…        "));
        }
        if width == 80 {
            assert!(display.contains("2h  reserve"));
        }
    }
}
