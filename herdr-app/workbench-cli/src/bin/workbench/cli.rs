use anyhow::{Context, Result, bail, ensure};
use std::env;
use std::ffi::OsString;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};

#[derive(Debug)]
pub enum Mode {
    Profiles,
    Accounts { refresh: bool },
    Repos,
    Sessions,
    Start(String),
    Session(String),
    Here,
    Browse,
}

#[derive(Debug)]
pub struct Args {
    pub mode: Mode,
    pub chosen: String,
    pub query: String,
    pub claude: Vec<OsString>,
}

impl Args {
    // A flag anywhere can name a local profile. Keep unknown flags and values
    // for Claude, including empty arguments and arguments with non-UTF-8 bytes.
    pub fn parse(home: &Path, args: impl Iterator<Item = OsString>) -> Result<Self> {
        let mut args = args.peekable();
        let mut here = false;
        let mut list = None;
        let mut start = None;
        let mut session = None;
        let mut config = None;
        let mut chosen = String::new();
        let mut claude = Vec::new();
        while let Some(arg) = args.next() {
            match arg.to_str() {
                Some("--here") => here = true,
                Some("--list") => {
                    list = Some(
                        match args.next().and_then(|v| v.into_string().ok()).as_deref() {
                            Some("profiles") => Mode::Profiles,
                            // Only here is --refresh an option of workbench, so it
                            // still names a ~/.claude-refresh profile elsewhere.
                            Some("accounts") => Mode::Accounts {
                                refresh: args.next_if(|v| v == "--refresh").is_some(),
                            },
                            Some("repos") => Mode::Repos,
                            Some("sessions") => Mode::Sessions,
                            _ => bail!("--list takes profiles, accounts, repos or sessions"),
                        },
                    );
                }
                Some("--start") => {
                    start = Some(nonempty_utf8(args.next()).context("--start needs a profile")?);
                }
                Some("--session") => {
                    session = Some(
                        nonempty_utf8(args.next()).context("--session needs a saved session")?,
                    );
                }
                Some("--config") => {
                    config = Some(PathBuf::from(
                        args.next()
                            .filter(|v| !v.is_empty())
                            .context("--config needs a path")?,
                    ));
                }
                Some(option) if option.starts_with("--config=") => {
                    let value = &option["--config=".len()..];
                    ensure!(!value.is_empty(), "--config needs a path");
                    config = Some(match value.strip_prefix('~') {
                        Some(tail) => PathBuf::from(format!("{}{tail}", home.display())),
                        None => PathBuf::from(value),
                    });
                }
                Some(option) if option.starts_with("--") && option.len() > 2 => {
                    let name = &option[2..];
                    let dir = home.join(format!(".claude-{name}"));
                    if dir.is_dir() {
                        chosen = account(home, &absolute(&dir)?)?;
                    } else if agent(home, name) {
                        chosen = name.to_owned();
                    } else if codex_home(home, name).is_some() {
                        bail!(
                            "{name} is unavailable. Check the Codex CLI, ~/.{name}, auth.json and config.toml."
                        );
                    } else {
                        claude.push(arg);
                    }
                }
                _ => claude.push(arg),
            }
        }
        if let Some(path) = config {
            chosen = account(home, &config_path(path)?)?;
        }
        let mut query = String::new();
        let mode = if let Some(target) = session {
            ensure!(here, "--session needs --here");
            ensure!(
                list.is_none(),
                "--session and --list cannot be used together"
            );
            ensure!(
                start.is_none(),
                "--session and --start cannot be used together"
            );
            Mode::Session(target)
        } else if let Some(id) = start {
            ensure!(here, "--start needs --here");
            ensure!(list.is_none(), "--start and --list cannot be used together");
            Mode::Start(id)
        } else if let Some(mode) = list {
            mode
        } else if here {
            Mode::Here
        } else {
            if claude
                .first()
                .is_some_and(|v| !v.as_encoded_bytes().starts_with(b"-"))
            {
                query = claude
                    .remove(0)
                    .into_string()
                    .ok()
                    .context("query must be UTF-8")?;
            }
            Mode::Browse
        };
        Ok(Self {
            mode,
            chosen,
            query,
            claude,
        })
    }
}

fn nonempty_utf8(value: Option<OsString>) -> Option<String> {
    value?.into_string().ok().filter(|v| !v.is_empty())
}

fn config_path(mut path: PathBuf) -> Result<PathBuf> {
    let check_dir = |path: &Path| -> Result<()> {
        ensure!(
            path.is_dir(),
            "--config needs a folder that exists, not {}",
            path.display()
        );
        Ok(())
    };
    check_dir(&path)?;
    if path.is_relative()
        && let Some(pwd) = env::var_os("PWD").map(PathBuf::from)
        && pwd.is_absolute()
        && same_file(&pwd, Path::new("."))
    {
        // Claude keys its login to the logical path used by the shell.
        path = pwd.join(path);
    }
    let path = absolute(&path)?;
    check_dir(&path)?;
    Ok(path)
}

// Claude keys its login to the spelling of the home. Like zsh's :a, remove
// parent components without following symlinks.
fn absolute(path: &Path) -> std::io::Result<PathBuf> {
    let mut out = PathBuf::new();
    for part in std::path::absolute(path)?.components() {
        if part == Component::ParentDir {
            out.pop();
        } else {
            out.push(part);
        }
    }
    Ok(out)
}

fn account(home: &Path, path: &Path) -> Result<String> {
    let full = path.to_str().context("profile path must be UTF-8")?;
    if path.parent() == Some(home) {
        let name = path
            .file_name()
            .and_then(|v| v.to_str())
            .unwrap_or_default();
        if name == ".claude" {
            return Ok("default".to_owned());
        }
        if let Some(name) = name.strip_prefix(".claude-")
            && !matches!(name, "" | "default")
        {
            return Ok(name.to_owned());
        }
    }
    Ok(full.to_owned())
}

pub fn layout() -> Result<(String, String)> {
    let layout = env::var("WORKBENCH_LAYOUT")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "tree".to_owned());
    ensure!(
        matches!(layout.as_str(), "tree" | "flat"),
        "WORKBENCH_LAYOUT is tree or flat, not {layout}"
    );
    let info = env::var("WORKBENCH_BRANCH_INFO").unwrap_or_default();
    let fields: Vec<_> = info.split_ascii_whitespace().collect();
    let bad: Vec<_> = fields
        .iter()
        .copied()
        .filter(|v| !matches!(*v, "base" | "merged" | "pr"))
        .collect();
    ensure!(
        bad.is_empty(),
        "WORKBENCH_BRANCH_INFO takes base, merged and pr, not {}",
        bad.join(" ")
    );
    Ok((layout, fields.join(" ")))
}

fn same_file(a: &Path, b: &Path) -> bool {
    matches!((a.metadata(), b.metadata()), (Ok(a), Ok(b)) if a.dev() == b.dev() && a.ino() == b.ino())
}

// The home ~/.codex-<name> of the Codex account codex-<name>, for a name within
// the characters that the feeds of workbench can hold.
pub fn codex_home(home: &Path, account: &str) -> Option<PathBuf> {
    let name = account.strip_prefix("codex-")?;
    (!name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')))
    .then(|| home.join(format!(".{account}")))
}

// Whether the inherited CODEX_HOME is one of the ~/.codex-<name> homes, which
// leaves ~/.codex to primary Codex.
pub fn inherited_account(home: &Path, path: &Path) -> bool {
    let account = |p: &Path| {
        p.parent() == Some(home)
            && p.file_name()
                .and_then(|n| n.to_str())
                .and_then(|n| n.strip_prefix(".codex-"))
                .is_some_and(|n| !n.is_empty())
    };
    absolute(path).is_ok_and(|p| account(&p))
        || home.read_dir().is_ok_and(|entries| {
            entries
                .flatten()
                .any(|e| account(&e.path()) && same_file(path, &e.path()))
        })
}

fn separate_homes(home: &Path, other: &Path) -> bool {
    let primary = home.join(".codex");
    other.is_dir()
        && !other.is_symlink()
        && !(primary.is_symlink() && !primary.is_dir())
        && !same_file(other, &primary)
        && ["auth.json", "config.toml"].iter().all(|name| {
            let a = primary.join(name);
            let b = other.join(name);
            let private = match b.symlink_metadata() {
                Ok(file) => file.is_file() && file.nlink() == 1,
                Err(error) => error.kind() == std::io::ErrorKind::NotFound,
            };
            private && (!a.is_symlink() || a.exists()) && !same_file(&a, &b)
        })
}

fn installed(program: &str) -> bool {
    env::var_os("PATH").is_some_and(|path| {
        env::split_paths(&path).any(|dir| {
            dir.join(program)
                .metadata()
                .is_ok_and(|m| m.is_file() && m.mode() & 0o111 != 0)
        })
    })
}

// Keep this in sync with _workbench_codex_home_ready. install.sh sets up reserve,
// which a standalone workbench starts with its codex-reserve command. Another
// home needs a login, a config.toml or the AGENTS.md that agent-home.sh links.
pub fn codex_ready(home: &Path, account: &str) -> bool {
    let Some(dir) = codex_home(home, account) else {
        return false;
    };
    let set_up = if account == "codex-reserve" {
        env::var_os("WORKBENCH_CD_FILE").is_some() || installed("codex-reserve")
    } else {
        dir.join("auth.json").exists()
            || dir.join("config.toml").exists()
            || dir.join("AGENTS.md").is_symlink()
    };
    installed("codex") && set_up && separate_homes(home, &dir)
}

pub fn agent(home: &Path, name: &str) -> bool {
    !home.join(format!(".claude-{name}")).exists()
        && match name {
            "codex" | "agy" => installed(name),
            _ => codex_ready(home, name),
        }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;

    #[test]
    fn profile_flags_leave_the_query_and_claude_arguments_in_order() {
        let home = tempfile::tempdir().unwrap();
        for name in [".claude", ".claude-foo", ".claude-default", ".claude-codex"] {
            fs::create_dir(home.path().join(name)).unwrap();
        }
        let parse =
            |args: &[&str]| Args::parse(home.path(), args.iter().map(OsString::from)).unwrap();
        let missing = OsString::from("--config=~/missing/../.claude-foo");
        assert!(Args::parse(home.path(), [missing].into_iter()).is_err());
        let parsed = parse(&["--foo", "two words", "--model", "opus", "--codex", ""]);
        assert_eq!(parsed.chosen, "codex");
        assert_eq!(parsed.query, "two words");
        assert_eq!(parsed.claude, ["--model", "opus", ""]);
        let parsed = parse(&["--config=~/.claude", "--foo", "-c", "query"]);
        assert_eq!(parsed.chosen, "default");
        assert!(parsed.query.is_empty());
        assert_eq!(parsed.claude, ["-c", "query"]);
        let parsed = parse(&["--default", "--here", "prompt"]);
        assert_eq!(
            Path::new(&parsed.chosen),
            home.path().join(".claude-default")
        );
        assert!(parsed.query.is_empty());
        assert_eq!(parsed.claude, ["prompt"]);
    }

    #[test]
    fn direct_launch_requires_here_and_excludes_other_modes() {
        let home = tempfile::tempdir().unwrap();
        fs::create_dir(home.path().join(".claude-team")).unwrap();
        let parse = |args: &[&str]| Args::parse(home.path(), args.iter().map(OsString::from));
        let parsed = parse(&[
            "--session",
            "/a/b.jsonl",
            "--team",
            "--here",
            "--model",
            "opus",
        ])
        .unwrap();
        assert!(matches!(parsed.mode, Mode::Session(ref target) if target == "/a/b.jsonl"));
        assert_eq!(parsed.chosen, "team");
        assert_eq!(parsed.claude, ["--model", "opus"]);
        for (args, error) in [
            (
                &["--here", "--session"][..],
                "--session needs a saved session",
            ),
            (&["--session", "id"], "--session needs --here"),
            (
                &["--here", "--start", "team", "--list", "repos"],
                "--start and --list cannot be used together",
            ),
            (
                &["--list", "repos", "--here", "--session", "id"],
                "--session and --list cannot be used together",
            ),
            (
                &["--here", "--session", "id", "--start", "team"],
                "--session and --start cannot be used together",
            ),
        ] {
            assert_eq!(parse(args).unwrap_err().to_string(), error);
        }
    }

    #[test]
    fn only_list_accounts_takes_refresh() {
        let home = tempfile::tempdir().unwrap();
        fs::create_dir(home.path().join(".claude-refresh")).unwrap();
        let parse =
            |args: &[&str]| Args::parse(home.path(), args.iter().map(OsString::from)).unwrap();
        for (args, refresh, chosen) in [
            (&["--list", "accounts"][..], false, ""),
            (&["--list", "accounts", "--refresh"], true, ""),
            (&["--refresh", "--list", "accounts"], false, "refresh"),
        ] {
            let parsed = parse(args);
            assert!(
                matches!(parsed.mode, Mode::Accounts { refresh: r } if r == refresh),
                "{args:?}"
            );
            assert_eq!(parsed.chosen, chosen);
        }
        let error = Args::parse(home.path(), [OsString::from("--list")].into_iter());
        assert_eq!(
            error.unwrap_err().to_string(),
            "--list takes profiles, accounts, repos or sessions"
        );
    }

    #[test]
    fn codex_homes_must_not_share_login_or_config() {
        let home = tempfile::tempdir().unwrap();
        let primary = home.path().join(".codex");
        let reserve = home.path().join(".codex-reserve");
        let work = home.path().join(".codex-work");
        fs::create_dir(&primary).unwrap();
        fs::create_dir(&reserve).unwrap();
        fs::create_dir(&work).unwrap();
        assert!(separate_homes(home.path(), &reserve));
        for name in ["auth.json", "config.toml"] {
            let login = primary.join(name);
            let other = reserve.join(name);
            symlink(&other, &login).unwrap();
            assert!(!separate_homes(home.path(), &reserve));
            fs::remove_file(&login).unwrap();
            fs::write(&login, "").unwrap();
            fs::hard_link(&login, &other).unwrap();
            assert!(!separate_homes(home.path(), &reserve));
            fs::remove_file(&login).unwrap();
            assert!(separate_homes(home.path(), &reserve));
            let shared = work.join(name);
            fs::hard_link(&other, &shared).unwrap();
            assert!(!separate_homes(home.path(), &reserve));
            assert!(!separate_homes(home.path(), &work));
            fs::remove_file(shared).unwrap();
        }
    }

    #[test]
    fn codex_accounts_name_only_their_own_home() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        assert_eq!(
            codex_home(home, "codex-team.2_b"),
            Some(home.join(".codex-team.2_b"))
        );
        for account in [
            "codex",
            "codex-",
            "codex-a/b",
            "codex-a b",
            "codex-a\tb",
            "agy",
        ] {
            assert_eq!(codex_home(home, account), None, "{account:?}");
        }
        let team = home.join(".codex-team");
        fs::create_dir(&team).unwrap();
        symlink(&team, home.join("team")).unwrap();
        for path in [team, home.join("x/../.codex-team"), home.join("team")] {
            assert!(inherited_account(home, &path), "{path:?}");
        }
        for path in [
            home.join(".codex"),
            home.join(".codex-"),
            home.join("x/.codex-team"),
        ] {
            assert!(!inherited_account(home, &path), "{path:?}");
        }
    }
}
