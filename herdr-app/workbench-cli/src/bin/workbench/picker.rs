use crate::command;
use anyhow::{Context, Result, bail, ensure};
use signal_hook::consts::{SIGCHLD, SIGHUP, SIGINT, SIGTERM};
use signal_hook::flag::register_conditional_default;
use signal_hook::iterator::Signals;
use std::ffi::OsString;
use std::io::{self, IsTerminal};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;
use std::time::Duration;
use std::{env, fs, thread};

#[derive(Debug)]
pub struct Selection {
    pub key: String,
    pub kind: String,
    pub target: String,
    pub folder: String,
    pub owner: String,
    pub pick: String,
    pub fixed: bool,
}

pub fn pick(
    dir: &Path,
    layout: &str,
    chosen: &str,
    query: &str,
    info: &str,
) -> Result<Option<Selection>> {
    let interrupts = [SIGINT, SIGHUP, SIGTERM];
    let mut signals = Signals::new(interrupts.into_iter().chain([SIGCHLD]))?;
    // The snapshot can include private prompts and account data.
    let workspace = tempfile::Builder::new()
        // The full path to fzf.sock must fit in 103 bytes on macOS.
        .prefix("wb.")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir()?;
    let tmp = workspace.path();
    let result = run(dir, tmp, layout, chosen, query, info, &mut signals);
    if tmp.join("job").try_exists()? {
        let status = command("zsh")
            .arg("-f")
            .arg(tmp.join("ctl"))
            .arg("cleanup")
            .status()?;
        ensure!(status.success(), "cannot stop the limits refresh");
    }
    workspace
        .close()
        .context("cannot remove the picker directory")?;
    // Dropping Signals leaves the handlers installed. Let an interrupt stop
    // workbench during the transcript copy or any other work before exec.
    static ALWAYS: AtomicBool = AtomicBool::new(true);
    for signal in interrupts {
        register_conditional_default(signal, &ALWAYS)?;
    }
    if signals.pending().any(|sig| sig != SIGCHLD) {
        return Ok(None);
    }
    result
}

enum Stage {
    Prepare,
    Fzf,
}

fn run_child(cmd: &mut Command, signals: &mut Signals, stage: Stage) -> io::Result<Option<i32>> {
    // A supervisor may signal only workbench. Isolate the readers so we can stop
    // them together, but keep fzf in the terminal's foreground group.
    if matches!(stage, Stage::Prepare) {
        cmd.process_group(0).stdin(Stdio::null());
    }
    let mut child = cmd.spawn()?;
    while !signals.wait().any(|sig| sig != SIGCHLD) {
        if let Some(status) = child.try_wait()? {
            return Ok(status.code());
        }
    }

    // Give fzf time to restore the tty. Keep the PID reserved until we
    // have also stopped readers that ignored TERM or were suspended.
    let target = match stage {
        Stage::Prepare => format!("-{}", child.id()),
        Stage::Fzf => child.id().to_string(),
    };
    let send = |signal| {
        Command::new("/bin/kill")
            .args([signal, "--", &target])
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    };
    if send("-TERM") {
        thread::sleep(Duration::from_millis(200));
    }
    let group_killed = match stage {
        Stage::Prepare => send("-KILL"),
        Stage::Fzf => false,
    };
    if !group_killed {
        child.kill()?;
    }
    child.wait()?;
    Ok(None)
}

fn run(
    dir: &Path,
    tmp: &Path,
    layout: &str,
    chosen: &str,
    query: &str,
    info: &str,
    signals: &mut Signals,
) -> Result<Option<Selection>> {
    // With an initial query, --select-1 needs the complete list.
    let discover = layout != "here" && query.is_empty() && io::stdin().is_terminal();
    let mut prepare = command("zsh");
    if dir.ends_with("workbench-cli/helpers") && dir.join("../Cargo.toml").is_file() {
        prepare.env(
            "WORKBENCH_RENDERER",
            env::current_exe()?.with_file_name("workbench-render"),
        );
    }
    prepare
        .arg("-f")
        .arg(dir.join("workbench-data.zsh"))
        .arg("prepare")
        .arg(tmp)
        .args([
            layout,
            chosen,
            info,
            if discover { "1" } else { "0" },
            query,
        ]);
    if run_child(&mut prepare, signals, Stage::Prepare).context("cannot run zsh")? != Some(0) {
        return Ok(None);
    }

    let mut fzf = command("fzf");
    // Run callbacks directly in fzf's zsh without sourcing .zshenv on every
    // keystroke. Keep custom shells and the private path out of command syntax.
    let ctl = if env::var_os("SHELL").is_none_or(|shell| Path::new(&shell).ends_with("zsh")) {
        fzf.arg("--with-shell=zsh -fc");
        r#"source "$WORKBENCH_TMP/ctl""#
    } else {
        r#"zsh -f "$WORKBENCH_TMP/ctl""#
    };
    if env::var_os("FZF_DEFAULT_OPTS").is_none() {
        fzf.env("FZF_DEFAULT_OPTS", r#"--prompt="❯ ""#);
    }
    fzf.env("WORKBENCH_TMP", tmp).stderr(Stdio::inherit()).args([
        "--layout=reverse",
        "--no-expect",
        "--read0",
        "--ansi",
        "--highlight-line",
        "--delimiter=\t",
        "--with-nth=3",
        "--accept-nth=1,2,4,5",
        "--height=100%",
        "--border=none",
        "--gutter= ",
        "--no-hscroll",
        "--ellipsis=",
        "--color=fg:#cccccc,fg+:#e5e5e5,bg+:#264f78,hl:#dcdcaa,hl+:#fff0ac:bold,query:#e5e5e5",
        "--color=pointer:#bd93f9,prompt:#bd93f9,spinner:#bd93f9,marker:#89d185,info:#9199a6,header:#9199a6,footer:#9199a6",
        "--color=border:#404854,preview-border:#404854,list-border:#404854,header-border:#404854,separator:#404854,scrollbar:#586473",
    ]);
    fzf.arg(format!("--footer={}", read(tmp, "footer")?));
    if tmp.join("job").try_exists()? {
        let mut listen = OsString::from("--listen=");
        listen.push(tmp.join("fzf.sock"));
        fzf.arg(listen);
    }
    if layout == "here" {
        here(&mut fzf, tmp, ctl)?;
    } else {
        sessions(&mut fzf, tmp, ctl, layout, query, info)?;
    }
    if crate::write_logos(tmp)? {
        // Append to the discovery guard. A single match can bypass start,
        // so record a successful upload before deleting any terminal images.
        fzf.arg(
            r#"--bind=start:+execute-silent(cat "$WORKBENCH_TMP/logos" >/dev/tty && : >"$WORKBENCH_TMP/logos")"#,
        );
    }
    // A pipe could fill while waiting for fzf to exit.
    let output = tmp.join("selection");
    fzf.stdout(fs::File::create(&output)?);
    let status = run_child(&mut fzf, signals, Stage::Fzf).context("cannot run fzf")?;
    crate::clear_logos(tmp)?;
    selection(tmp, query, status, &fs::read(output)?)
}

fn read(tmp: &Path, name: &str) -> Result<String> {
    let mut value = fs::read_to_string(tmp.join(name))
        .with_context(|| format!("cannot read picker file {name}"))?;
    if value.ends_with('\n') {
        value.pop();
    }
    Ok(value)
}

fn bind(fzf: &mut Command, ctl: &str, bindings: &[(&str, &str)]) {
    for (key, action) in bindings {
        fzf.arg(format!("--bind={key}:transform:{ctl} {action}"));
    }
}

fn here(fzf: &mut Command, tmp: &Path, ctl: &str) -> Result<()> {
    let records: usize = read(tmp, "records")?.parse()?;
    fzf.stdin(fs::File::open(tmp.join("items"))?).args([
        // All rows are ready. Position the cursor before showing the first frame.
        "--sync",
        "--no-sort",
        "--header-lines=1",
        "--info=inline-right",
        "--pointer=▸",
    ]);
    bind(
        fzf,
        ctl,
        &[
            ("load", "loaded"),
            ("enter", "enter {1}"),
            ("double-click", "enter {1}"),
            ("tab", "profile 1 {1} {5} {*f1..2}"),
            ("shift-tab", "profile -1 {1} {5} {*f1..2}"),
            ("resize", &format!("resize {records}")),
        ],
    );
    if records > 0 {
        bind(
            fzf,
            ctl,
            &[("focus", "focus {1} {5}"), ("change", "focus {1} {5}")],
        );
    }
    Ok(())
}

fn terminal_size() -> Option<(u16, u16)> {
    if let (Ok(cols), Ok(lines)) = (env::var("COLUMNS"), env::var("LINES"))
        && let (Ok(cols), Ok(lines)) = (cols.parse::<u16>(), lines.parse::<u16>())
        && cols > 0
        && lines > 0
    {
        return Some((cols, lines));
    }
    let size = command("stty")
        .arg("size")
        .stdin(Stdio::inherit())
        .output()
        .ok()?;
    let mut fields = str::from_utf8(&size.stdout).ok()?.split_whitespace();
    let lines = fields.next()?.parse().ok()?;
    let columns = fields.next()?.parse().ok()?;
    (lines > 0 && columns > 0).then_some((columns, lines))
}

fn sessions(
    fzf: &mut Command,
    tmp: &Path,
    ctl: &str,
    layout: &str,
    query: &str,
    info: &str,
) -> Result<()> {
    if tmp.join("loading").try_exists()? {
        // fzf must own discovery so Escape can cancel it.
        let (cols, lines) = terminal_size().unwrap_or((80, 24));
        fzf.stdin(Stdio::inherit())
            .env(
                "FZF_DEFAULT_COMMAND",
                format!("{ctl} discover {cols} {lines}"),
            )
            .arg("--bind=start:unbind(ctrl-t,enter,double-click)");
    } else {
        fzf.stdin(fs::File::open(tmp.join("first"))?)
            .env("FZF_DEFAULT_COMMAND", "");
    }
    let pr = u8::from(info.split_whitespace().any(|name| name == "pr"));
    fzf.args([
        "--header-border=line",
        "--info=inline",
        "--pointer=▌",
        "--id-nth=2,5",
        "--bind=ctrl-t:print(ctrl-t)+accept",
    ])
    .arg(format!("--header={}", read(tmp, "title")?))
    .arg(format!("--prompt={}", read(tmp, "prompt")?))
    .arg(format!("--preview-window={}", read(tmp, "pane")?))
    .arg(format!(
        "--preview={ctl} details {{1}} {{2}} {{4}} {{5}} {pr}"
    ))
    .arg(format!("--query={query}"));
    if !query.is_empty() {
        fzf.args(["--select-1", "--exit-0"]);
    }
    bind(
        fzf,
        ctl,
        &[
            ("load", "loaded {1} {5}"),
            ("enter", "enter"),
            ("double-click", "enter"),
            ("resize", "resize {1} {5}"),
            ("ctrl-/", "preview {1} {5}"),
            ("ctrl-g", "codex {1}"),
            ("ctrl-o", "next {1} {2}"),
            ("ctrl-s", "pin {9}"),
            ("focus", "focus {1} {5}"),
            ("tab", "profile 1 {1} {5}"),
            ("shift-tab", "profile -1 {1} {5}"),
        ],
    );
    if layout == "tree" {
        fzf.args(["--exact", "--no-sort"]).arg(format!(
            "--bind=change:untrack-current+transform:{ctl} change"
        ));
        bind(
            fzf,
            ctl,
            &[("right", "right {6} {7} {8}"), ("left", "left {6} {7} {8}")],
        );
    } else {
        fzf.arg("--bind=change:untrack-current");
        // Only flat searches can change the header without reloading the list.
        bind(fzf, ctl, &[("result", "result {1} {5}")]);
    }
    Ok(())
}

fn selection(
    tmp: &Path,
    query: &str,
    status: Option<i32>,
    output: &[u8],
) -> Result<Option<Selection>> {
    ensure!(
        !tmp.join("render-failed").try_exists()?,
        "workbench-render failed to render the list"
    );
    // Personal bindings can accept a partial stream or the row before a reload.
    if tmp.join("loading").try_exists()? || tmp.join("pending").try_exists()? {
        return Ok(None);
    }
    if status == Some(1) && !query.is_empty() {
        bail!("no match for {query}");
    }
    if status != Some(0) {
        return Ok(None);
    }
    let row = str::from_utf8(output)?.trim_end_matches('\n');
    let (key, row) = match row.split_once('\n') {
        Some((key @ ("ctrl-g" | "ctrl-t"), row)) => (key, row),
        _ => ("", row),
    };
    let fields: Vec<_> = row.split('\t').collect();
    let (kind, target, folder, owner) = match (key, fields.as_slice()) {
        ("", ["n", target]) if !target.is_empty() => ("n", *target, "", ""),
        (_, [kind @ ("c" | "p"), target, folder, owner])
        | ("" | "ctrl-t", [kind @ ("s" | "x" | "a" | "r"), target, folder, owner])
            if !target.is_empty() && !folder.is_empty() =>
        {
            (*kind, *target, *folder, *owner)
        }
        _ => return Ok(None),
    };
    let fixed = tmp.join("fixed").try_exists()?;
    Ok(Some(Selection {
        key: key.into(),
        kind: kind.into(),
        target: target.into(),
        folder: folder.into(),
        owner: owner.into(),
        pick: read(tmp, if fixed { "fixed" } else { "pick" })?,
        fixed,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_and_session_rows_keep_their_own_fields_and_actions() {
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path();
        fs::write(tmp.join("fixed"), "other\n").unwrap();
        let accept = |row: &[u8]| selection(tmp, "", Some(0), row).unwrap();
        let profile = accept(b"n\ttest\n").unwrap();
        assert_eq!(profile.kind, "n");
        assert_eq!(profile.target, "test");
        let saved = accept(b"x\tthread\t/my repo\tcodex-reserve\n").unwrap();
        assert_eq!(saved.owner, "codex-reserve");
        assert_eq!(saved.folder, "/my repo");
        assert_eq!(saved.pick, "other");
        assert!(saved.fixed);
        assert!(accept(b"-\t\n").is_none());
        assert!(accept(b"ctrl-g\ns\tpane\t/my repo\t\n").is_none());
        assert!(accept(b"ctrl-t\nn\ttest\n").is_none());
    }

    #[test]
    fn custom_accept_cannot_launch_an_incomplete_or_stale_row() {
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path();
        fs::write(tmp.join("pick"), "default\n").unwrap();
        let accept = || selection(tmp, "", Some(0), b"ctrl-t\nc\t/src\t/src\t\n");
        let ready = accept().unwrap().unwrap();
        assert_eq!(ready.key, "ctrl-t");
        assert_eq!(ready.folder, "/src");
        for marker in ["loading", "pending"] {
            fs::write(tmp.join(marker), "").unwrap();
            assert!(accept().unwrap().is_none(), "{marker}");
            fs::remove_file(tmp.join(marker)).unwrap();
        }
        fs::write(tmp.join("render-failed"), "").unwrap();
        assert_eq!(
            accept().unwrap_err().to_string(),
            "workbench-render failed to render the list"
        );
    }
}
