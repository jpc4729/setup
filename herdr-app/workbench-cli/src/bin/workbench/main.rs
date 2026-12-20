mod cli;
mod launch;
mod picker;

use anyhow::{Context, Result, ensure};
use cli::{Args, Mode};
use std::env;
use std::ffi::OsStr;
use std::io::{self, IsTerminal, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::sync::LazyLock;

struct Workbench {
    home: PathBuf,
    dir: PathBuf,
    cd_file: Option<PathBuf>,
}

struct Images {
    rgb: String,
    upload: String,
    delete: String,
}

fn auto_logos() -> bool {
    cfg!(target_os = "macos")
        && env::var_os("WORKBENCH_LOGOS").is_none()
        && !["SSH_CLIENT", "SSH_CONNECTION", "SSH_TTY"]
            .into_iter()
            .any(env_set)
}

// fzf preserves the 24-bit foreground on Kitty placeholder cells. Use the
// picker's PID for the first two bytes of the image ID and the tool for the last.
static IMAGES: LazyLock<Option<Images>> = LazyLock::new(|| {
    if !auto_logos()
        || !env_set("HC_TERMINAL_ID")
        || env_set("TMUX")
        || env_set("HERDR_ENV")
        || !io::stdin().is_terminal()
        || !io::stdout().is_terminal()
        || !io::stderr().is_terminal()
    {
        return None;
    }
    let prefix = std::process::id() % 65535 + 1;
    let (upload, delete) = image_commands(prefix);
    Some(Images {
        rgb: format!("{};{}", prefix >> 8, prefix & 255),
        upload,
        delete,
    })
});

fn image_commands(prefix: u32) -> (String, String) {
    // Herdr app icons, rendered with rsvg-convert -w 32 and encoded with base64.
    let pngs = [
        include_str!("../../../assets/claude.png.b64"),
        include_str!("../../../assets/codex.png.b64"),
        include_str!("../../../assets/antigravity.png.b64"),
    ];
    let mut upload = String::new();
    let mut delete = String::new();
    for (png, tool) in pngs.into_iter().zip(1..) {
        let id = (prefix << 8) | tool;
        let data = png.trim();
        upload.push_str(&format!(
            "\x1b_Ga=T,U=1,f=100,c=2,r=1,q=2,i={id};{data}\x1b\\"
        ));
        delete.push_str(&format!("\x1b_Ga=d,d=I,q=2,i={id}\x1b\\"));
    }
    (upload, delete)
}

// The start binding transmits these after fzf enters its alternate screen.
fn write_logos(tmp: &Path) -> Result<bool> {
    if let Some(images) = IMAGES.as_ref() {
        std::fs::write(tmp.join("logos"), &images.upload)?;
        return Ok(true);
    }
    Ok(false)
}

// A single match can bypass the UI. Only the start binding empties this file.
fn clear_logos(tmp: &Path) -> Result<()> {
    if let Some(images) = IMAGES.as_ref()
        && std::fs::metadata(tmp.join("logos"))?.len() == 0
    {
        io::stderr().write_all(images.delete.as_bytes())?;
    }
    Ok(())
}

// Resolve the inherited home once. An alias of another account can disappear
// while fzf is open, and every process that lists or starts primary Codex must agree.
fn child(program: impl AsRef<OsStr>) -> Command {
    static PRIMARY: LazyLock<Option<PathBuf>> = LazyLock::new(|| {
        let home = PathBuf::from(env::var_os("HOME")?);
        let inherited = PathBuf::from(env::var_os("CODEX_HOME").filter(|v| !v.is_empty())?);
        cli::inherited_account(&home, &inherited).then(|| home.join(".codex"))
    });
    let mut cmd = Command::new(program);
    cmd.env_remove("WORKBENCH_HELPERS")
        .env_remove("WORKBENCH_CD_FILE")
        .env_remove("WORKBENCH_STANDALONE");
    if let Some(home) = PRIMARY.as_ref() {
        cmd.env("CODEX_HOME", home);
    }
    cmd
}

// Only the picker and its helpers need the installation and display settings.
fn command(program: impl AsRef<OsStr>) -> Command {
    let mut cmd = child(program);
    if env::var_os("WORKBENCH_CD_FILE").is_none() {
        cmd.env("WORKBENCH_STANDALONE", "1");
    }
    cmd.env_remove("WORKBENCH_LOGO_RGB");
    if let Some(images) = IMAGES.as_ref() {
        cmd.env("WORKBENCH_LOGOS", "kitty")
            .env("WORKBENCH_LOGO_RGB", &images.rgb);
    } else if auto_logos()
        && let Some(home) = env::var_os("HOME")
        && PathBuf::from(home)
            .join("Library/Fonts/HerdrTools.ttf")
            .is_file()
    {
        cmd.env("WORKBENCH_LOGOS", "font");
    }
    cmd
}

fn env_set(name: &str) -> bool {
    env::var_os(name).is_some_and(|v| !v.is_empty())
}

fn exec(cmd: &mut Command) -> Result<ExitCode> {
    Err(cmd.exec()).with_context(|| format!("cannot run {}", cmd.get_program().to_string_lossy()))
}

fn listed(profiles: &[u8], id: &str) -> bool {
    profiles.split(|b| *b == b'\n').any(|line| {
        let mut fields = line.splitn(2, |b| *b == b'\t');
        fields.next() == Some(id.as_bytes()) && fields.next().is_some()
    })
}

// The row of workbench --here for the saved session target, from the lines of
// workbench --list sessions: kind, target, tool, profile, age, folder and title.
// The folder of the line keeps the logical path of the shell.
fn saved(sessions: &[u8], target: &str, chosen: &str) -> Option<picker::Selection> {
    sessions.split(|b| *b == b'\n').find_map(|line| {
        let fields: Vec<_> = std::str::from_utf8(line).ok()?.split('\t').collect();
        let [kind, found, _, owner, _, folder, _] = fields[..] else {
            return None;
        };
        // Each Codex account can own one thread ID, so a chosen account picks its own.
        let account =
            kind != "x" || !(chosen == "codex" || chosen.starts_with("codex-")) || owner == chosen;
        (found == target && account).then(|| picker::Selection {
            key: String::new(),
            kind: kind.to_owned(),
            target: found.to_owned(),
            folder: folder.to_owned(),
            owner: owner.to_owned(),
            pick: chosen.to_owned(),
            fixed: !chosen.is_empty(),
        })
    })
}

impl Workbench {
    fn data(&self, action: &str) -> Command {
        let mut cmd = command("zsh");
        cmd.arg("-f")
            .arg(self.dir.join("workbench-data.zsh"))
            .arg(action);
        cmd
    }

    fn read_list(&self, kind: &str, chosen: &str) -> io::Result<Option<Vec<u8>>> {
        let output = self
            .data(kind)
            .arg(chosen)
            .stderr(Stdio::inherit())
            .output()?;
        Ok(output.status.success().then_some(output.stdout))
    }

    fn run(&self, args: Args) -> Result<ExitCode> {
        let (layout, info) = match args.mode {
            Mode::Profiles => return exec(self.data("profiles").arg(args.chosen)),
            Mode::Accounts { refresh } => {
                let mut cmd = self.data("accounts");
                if refresh {
                    cmd.arg("--refresh");
                }
                return exec(&mut cmd);
            }
            Mode::Repos => return exec(&mut self.data("repos")),
            Mode::Sessions => return exec(self.data("sessions").arg(args.chosen)),
            Mode::Start(id) => {
                let Some(profiles) = self.read_list("profiles", &args.chosen)? else {
                    return Ok(ExitCode::FAILURE);
                };
                ensure!(
                    listed(&profiles, &id),
                    "{id} is not a profile of workbench --here"
                );
                return self.start(None, &id, &args.claude);
            }
            Mode::Session(target) => {
                let Some(sessions) = self.read_list("sessions", &args.chosen)? else {
                    return Ok(ExitCode::FAILURE);
                };
                let row = saved(&sessions, &target, &args.chosen)
                    .with_context(|| format!("{target} is not a saved session of this folder"))?;
                return self.open(row, &args.claude);
            }
            Mode::Here => ("here".to_owned(), String::new()),
            Mode::Browse => cli::layout()?,
        };
        let Some(row) = picker::pick(&self.dir, &layout, &args.chosen, &args.query, &info)? else {
            return Ok(ExitCode::FAILURE);
        };
        self.open(row, &args.claude)
    }
}

fn run() -> Result<ExitCode> {
    let home = PathBuf::from(env::var_os("HOME").context("HOME is unset")?);
    let args = Args::parse(&home, env::args_os().skip(1))?;
    let dir = match env::var_os("WORKBENCH_HELPERS") {
        Some(path) => std::path::absolute(path)?,
        None => env::current_exe()?
            .parent()
            .context("missing workbench directory")?
            .to_owned(),
    };
    Workbench {
        home,
        dir,
        cd_file: env::var_os("WORKBENCH_CD_FILE")
            .map(std::path::absolute)
            .transpose()?,
    }
    .run(args)
}

fn main() -> ExitCode {
    run().unwrap_or_else(|err| {
        eprintln!("workbench: {err:#}");
        ExitCode::FAILURE
    })
}

#[test]
fn upload_and_delete_only_the_three_picker_images() {
    let (upload, delete) = image_commands(0x1234);
    assert_eq!(upload.matches("\x1b_G").count(), 3);
    assert_eq!(delete.matches("\x1b_G").count(), 3);
    for id in [1192961, 1192962, 1192963] {
        assert!(upload.contains(&format!("\x1b_Ga=T,U=1,f=100,c=2,r=1,q=2,i={id};iVBOR")));
        assert!(delete.contains(&format!("\x1b_Ga=d,d=I,q=2,i={id}\x1b\\")));
    }
}

#[test]
fn session_finds_only_the_entire_target_with_its_owner_and_folder() {
    let sessions = b"r\t/h/.claude/projects/-w/abc.jsonl\tclaude\tdefault\t5m\t/w/link\tTidy\n\
        x\t0194\tcodex\tcodex-reserve\t1h\t/w/link\tAudit\n";
    let row = saved(sessions, "/h/.claude/projects/-w/abc.jsonl", "").unwrap();
    assert_eq!(
        (row.key.as_str(), row.kind.as_str(), row.owner.as_str()),
        ("", "r", "default")
    );
    assert_eq!((row.folder.as_str(), row.pick.as_str()), ("/w/link", ""));
    assert!(!row.fixed);
    let row = saved(sessions, "0194", "team").unwrap();
    assert_eq!(
        (row.kind.as_str(), row.target.as_str(), row.owner.as_str()),
        ("x", "0194", "codex-reserve")
    );
    assert_eq!(row.pick, "team");
    assert!(row.fixed);
    for absent in ["019", "abc", "codex", "", "0194\tcodex"] {
        assert!(saved(sessions, absent, "").is_none());
    }
}

#[test]
fn session_of_several_codex_accounts_goes_to_the_chosen_one() {
    let sessions = b"x\t0194\tcodex\tcodex\t1h\t/w\tAudit\n\
        x\t0194\tcodex\tcodex-reserve\t2h\t/w\tAudit\n\
        x\t0194\tcodex\tcodex-team\t3h\t/w\tAudit\n";
    for owner in ["codex", "codex-reserve", "codex-team"] {
        assert_eq!(saved(sessions, "0194", owner).unwrap().owner, owner);
    }
    assert_eq!(saved(sessions, "0194", "").unwrap().owner, "codex");
    assert!(saved(&sessions[..30], "0194", "codex-reserve").is_none());
}
