#[path = "../cli.rs"]
mod cli;
#[path = "../launch.rs"]
mod launch;
#[path = "../picker.rs"]
mod picker;

use anyhow::{Context, Result, ensure};
use cli::{Args, Mode};
use std::env;
use std::ffi::OsStr;
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, ExitCode, Stdio};
use std::sync::LazyLock;

struct Cs {
    home: PathBuf,
    dir: PathBuf,
    cd_file: Option<PathBuf>,
}

// Resolve the inherited home once. A reserve alias can disappear while fzf is
// open, and every process that lists or starts primary Codex must agree.
fn child(program: impl AsRef<OsStr>) -> Command {
    static PRIMARY: LazyLock<Option<PathBuf>> = LazyLock::new(|| {
        let home = PathBuf::from(env::var_os("HOME")?);
        let inherited = PathBuf::from(env::var_os("CODEX_HOME").filter(|v| !v.is_empty())?);
        cli::inherited_reserve(&home, &inherited).then(|| home.join(".codex"))
    });
    let mut cmd = Command::new(program);
    cmd.env_remove("CS_HELPERS")
        .env_remove("CS_CD_FILE")
        .env_remove("CS_STANDALONE");
    if let Some(home) = PRIMARY.as_ref() {
        cmd.env("CODEX_HOME", home);
    }
    cmd
}

// Only the picker and its helpers need the installation and display settings.
fn command(program: impl AsRef<OsStr>) -> Command {
    let mut cmd = child(program);
    if env::var_os("CS_CD_FILE").is_none() {
        cmd.env("CS_STANDALONE", "1");
    }
    if cfg!(target_os = "macos")
        && env::var_os("CS_LOGOS").is_none()
        && !["SSH_CLIENT", "SSH_CONNECTION", "SSH_TTY"]
            .into_iter()
            .any(env_set)
        && let Some(home) = env::var_os("HOME")
        && PathBuf::from(home)
            .join("Library/Fonts/HerdrTools.ttf")
            .is_file()
    {
        cmd.env("CS_LOGOS", "font");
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

impl Cs {
    fn data(&self, action: &str) -> Command {
        let mut cmd = command("zsh");
        cmd.arg("-f").arg(self.dir.join("cs-data.zsh")).arg(action);
        cmd
    }

    fn run(&self, args: Args) -> Result<ExitCode> {
        let (layout, info) = match args.mode {
            Mode::Profiles => return exec(self.data("profiles").arg(args.chosen)),
            Mode::Repos => return exec(&mut self.data("repos")),
            Mode::Start(id) => {
                let profiles = self
                    .data("profiles")
                    .arg(args.chosen)
                    .stderr(Stdio::inherit())
                    .output()?;
                if !profiles.status.success() {
                    return Ok(ExitCode::FAILURE);
                }
                ensure!(
                    listed(&profiles.stdout, &id),
                    "{id} is not a profile of cs --here"
                );
                return self.start(None, &id, &args.claude);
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
    let dir = match env::var_os("CS_HELPERS") {
        Some(path) => std::path::absolute(path)?,
        None => env::current_exe()?
            .parent()
            .context("missing cs directory")?
            .to_owned(),
    };
    Cs {
        home,
        dir,
        cd_file: env::var_os("CS_CD_FILE")
            .map(std::path::absolute)
            .transpose()?,
    }
    .run(args)
}

fn main() -> ExitCode {
    run().unwrap_or_else(|err| {
        eprintln!("cs: {err:#}");
        ExitCode::FAILURE
    })
}

#[test]
fn start_checks_only_the_entire_profile_id() {
    let profiles = b"default\tdefault\tclaude\nteam\tteam\tclaude\n";
    assert!(listed(profiles, "team"));
    for invalid in ["tea", "team\tteam", "claude"] {
        assert!(!listed(profiles, invalid));
    }
}
