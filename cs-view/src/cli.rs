use anyhow::{Context, Result, bail, ensure};
use std::env;
use std::ffi::OsString;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};

#[derive(Debug)]
pub enum Mode {
    Profiles,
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
    pub fn parse(home: &Path, mut args: impl Iterator<Item = OsString>) -> Result<Self> {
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
                            Some("repos") => Mode::Repos,
                            Some("sessions") => Mode::Sessions,
                            _ => bail!("--list takes profiles, repos or sessions"),
                        },
                    );
                }
                Some("--start") => {
                    start = Some(
                        args.next()
                            .and_then(|v| v.into_string().ok())
                            .filter(|v| !v.is_empty())
                            .context("--start needs a profile")?,
                    );
                }
                Some("--session") => {
                    session = Some(
                        args.next()
                            .and_then(|v| v.into_string().ok())
                            .filter(|v| !v.is_empty())
                            .context("--session needs a saved session")?,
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
                    } else if name == "codex-reserve" {
                        bail!(
                            "codex-reserve is unavailable. Check the Codex CLI, reserve directory, auth.json and config.toml."
                        );
                    } else {
                        claude.push(arg);
                    }
                }
                _ => claude.push(arg),
            }
        }
        if let Some(path) = config {
            ensure!(
                path.is_dir(),
                "--config needs a folder that exists, not {}",
                path.display()
            );
            let path = if path.is_relative()
                && let Some(pwd) = env::var_os("PWD").map(PathBuf::from)
                && pwd.is_absolute()
                && same_file(&pwd, Path::new("."))
            {
                // Claude keys its login to the logical path used by the shell.
                absolute(&pwd.join(path))?
            } else {
                absolute(&path)?
            };
            ensure!(
                path.is_dir(),
                "--config needs a folder that exists, not {}",
                path.display()
            );
            chosen = account(home, &path)?;
        }
        let mut query = String::new();
        let mode = if let Some(mode) = list {
            mode
        } else if let Some(target) = session {
            ensure!(here, "--session needs --here");
            ensure!(
                start.is_none(),
                "--session and --start cannot be used together"
            );
            Mode::Session(target)
        } else if let Some(id) = start {
            ensure!(here, "--start needs --here");
            Mode::Start(id)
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
    let layout = env::var("CS_LAYOUT")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "tree".to_owned());
    ensure!(
        matches!(layout.as_str(), "tree" | "flat"),
        "CS_LAYOUT is tree or flat, not {layout}"
    );
    let info = env::var("CS_BRANCH_INFO").unwrap_or_default();
    let fields: Vec<_> = info.split_ascii_whitespace().collect();
    let bad: Vec<_> = fields
        .iter()
        .copied()
        .filter(|v| !matches!(*v, "base" | "merged" | "pr"))
        .collect();
    ensure!(
        bad.is_empty(),
        "CS_BRANCH_INFO takes base, merged and pr, not {}",
        bad.join(" ")
    );
    Ok((layout, fields.join(" ")))
}

fn same_file(a: &Path, b: &Path) -> bool {
    matches!((a.metadata(), b.metadata()), (Ok(a), Ok(b)) if a.dev() == b.dev() && a.ino() == b.ino())
}

pub fn inherited_reserve(home: &Path, path: &Path) -> bool {
    let reserve = home.join(".codex-reserve");
    absolute(path).is_ok_and(|p| p == reserve) || same_file(path, &reserve)
}

fn separate_homes(home: &Path) -> bool {
    let primary = home.join(".codex");
    let reserve = home.join(".codex-reserve");
    reserve.is_dir()
        && !reserve.is_symlink()
        && !(primary.is_symlink() && !primary.is_dir())
        && !same_file(&reserve, &primary)
        && ["auth.json", "config.toml"].iter().all(|name| {
            let a = primary.join(name);
            let b = reserve.join(name);
            !b.is_symlink() && (!a.is_symlink() || a.exists()) && !same_file(&a, &b)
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

pub fn reserve_ready(home: &Path) -> bool {
    installed("codex")
        && (env::var_os("CS_CD_FILE").is_some() || installed("codex-reserve"))
        && separate_homes(home)
}

pub fn agent(home: &Path, name: &str) -> bool {
    matches!(name, "codex" | "codex-reserve" | "agy")
        && !home.join(format!(".claude-{name}")).exists()
        && if name == "codex-reserve" {
            reserve_ready(home)
        } else {
            installed(name)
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
    fn list_takes_profiles_repos_or_sessions() {
        let home = tempfile::tempdir().unwrap();
        let parse = |args: &[&str]| Args::parse(home.path(), args.iter().map(OsString::from));
        assert!(matches!(
            parse(&["--list", "sessions"]).unwrap().mode,
            Mode::Sessions
        ));
        assert_eq!(
            parse(&["--list", "panes"]).unwrap_err().to_string(),
            "--list takes profiles, repos or sessions"
        );
    }

    #[test]
    fn session_takes_a_target_and_here_but_not_start() {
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
            (
                &["--here", "--session", ""],
                "--session needs a saved session",
            ),
            (&["--session", "id"], "--session needs --here"),
            (
                &["--here", "--session", "id", "--start", "team"],
                "--session and --start cannot be used together",
            ),
        ] {
            assert_eq!(parse(args).unwrap_err().to_string(), error);
        }
    }

    #[test]
    fn reserve_must_not_share_login_or_config_with_primary() {
        let home = tempfile::tempdir().unwrap();
        let primary = home.path().join(".codex");
        let reserve = home.path().join(".codex-reserve");
        fs::create_dir(&primary).unwrap();
        fs::create_dir(&reserve).unwrap();
        assert!(separate_homes(home.path()));
        for name in ["auth.json", "config.toml"] {
            let login = primary.join(name);
            let other = reserve.join(name);
            symlink(&other, &login).unwrap();
            assert!(!separate_homes(home.path()));
            fs::remove_file(&login).unwrap();
            fs::write(&login, "").unwrap();
            fs::hard_link(&login, &other).unwrap();
            assert!(!separate_homes(home.path()));
            fs::remove_file(other).unwrap();
        }
    }
}
