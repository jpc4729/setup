use crate::{Workbench, child, cli, env_set, exec, picker::Selection};
use anyhow::{Context, Result, bail, ensure};
use std::ffi::OsString;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::{env, fs};

impl Workbench {
    // The zsh function changes the parent shell's folder after workbench exits.
    // Standalone Ctrl-T instead starts a shell in that folder.
    fn enter(&self, folder: &Path, mut cmd: Option<Command>) -> Result<ExitCode> {
        env::set_current_dir(folder)
            .with_context(|| format!("cannot enter {}", folder.display()))?;
        if let Some(file) = &self.cd_file {
            fs::write(file, folder.as_os_str().as_encoded_bytes())?;
        } else if cmd.is_none() {
            let shell = env::var_os("SHELL")
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "zsh".into());
            cmd = Some(child(shell));
        }
        match cmd {
            Some(mut cmd) => exec(cmd.env("PWD", folder)),
            None => Ok(ExitCode::SUCCESS),
        }
    }

    fn codex(&self, owner: &str) -> Result<Command> {
        let mut cmd = if owner == "codex" {
            child("codex")
        } else {
            let home = cli::codex_home(&self.home, owner).context("unknown Codex account")?;
            ensure!(
                cli::codex_ready(&self.home, owner),
                "{owner} is no longer available."
            );
            if owner == "codex-reserve" && self.cd_file.is_none() {
                child(self.dir.join("codex-reserve"))
            } else {
                let mut cmd = child("codex");
                cmd.env("CODEX_HOME", home);
                cmd
            }
        };
        if env_set("HERDR_ENV") || env_set("HC_TERMINAL_ID") {
            cmd.arg("--no-daemon");
        }
        // Resume can restore both the saved approval policy and sandbox.
        cmd.arg("--yolo");
        Ok(cmd)
    }

    fn claude(&self, profile: &str) -> Result<Command> {
        let mut cmd = child("claude");
        match profile {
            "" => {}
            "default" => {
                // Setting even the default path selects a different login.
                cmd.env_remove("CLAUDE_CONFIG_DIR");
            }
            name => {
                let path = if name.starts_with('/') {
                    Path::new(name).to_owned()
                } else {
                    if self.cd_file.is_some() {
                        cmd.env(
                            "CLAUDE_CODE_PLUGIN_CACHE_DIR",
                            self.home.join(".claude/plugins"),
                        );
                    }
                    self.home.join(format!(".claude-{name}"))
                };
                ensure!(path.is_dir(), "{} does not exist", path.display());
                cmd.env("CLAUDE_CONFIG_DIR", path);
            }
        }
        Ok(cmd)
    }

    pub fn start(
        &self,
        folder: Option<&Path>,
        profile: &str,
        args: &[OsString],
    ) -> Result<ExitCode> {
        let mut cmd = if self.is_agent(profile)? {
            match profile {
                "agy" => agy(),
                _ => self.codex(profile)?,
            }
        } else {
            let mut cmd = self.claude(profile)?;
            cmd.args(args);
            cmd
        };
        match folder {
            Some(folder) => self.enter(folder, Some(cmd)),
            // --here already has the right directory. Keep the shell's logical PWD.
            None => exec(&mut cmd),
        }
    }

    // Never let a lost Codex login turn a choice into a Claude destination.
    // The transcript copy would create a new Claude home.
    fn is_agent(&self, profile: &str) -> Result<bool> {
        let agent = cli::agent(&self.home, profile);
        if profile.starts_with("codex-") && !agent {
            ensure!(
                self.home.join(format!(".claude-{profile}")).is_dir(),
                "{profile} is no longer available."
            );
        }
        Ok(agent)
    }

    pub fn open(&self, row: Selection, args: &[OsString]) -> Result<ExitCode> {
        let folder = Path::new(&row.folder);
        match row.key.as_str() {
            "ctrl-t" => return self.enter(folder, None),
            "ctrl-g" => return self.enter(folder, Some(self.codex("codex")?)),
            "" => {}
            _ => bail!("unknown picker key"),
        }
        if row.kind == "n" {
            return self.start(None, &row.target, args);
        }
        if matches!(row.kind.as_str(), "p" | "c") {
            return self.start(Some(folder), &row.pick, args);
        }
        let agent = self.is_agent(&row.pick)?;
        let cmd = match row.kind.as_str() {
            "s" => return focus(&row.target),
            "x" => {
                let mut cmd = self.codex(&row.owner)?;
                cmd.args(["resume", &row.target]);
                cmd
            }
            "a" => {
                let mut cmd = agy();
                cmd.args(["--conversation", &row.target]);
                cmd
            }
            "r" => {
                let owner = if row.owner.is_empty() {
                    "default"
                } else {
                    &row.owner
                };
                let profile = if row.fixed && !agent {
                    &row.pick
                } else {
                    owner
                };
                let mut cmd = self.claude(profile)?;
                let id = Path::new(&row.target)
                    .file_stem()
                    .context("missing transcript id")?;
                if profile != owner
                    && !self
                        .data("copy")
                        .args([&row.target, profile])
                        .status()?
                        .success()
                {
                    return Ok(ExitCode::FAILURE);
                }
                cmd.arg("--resume").arg(id).args(args);
                cmd
            }
            _ => bail!("unknown picker row"),
        };
        self.enter(folder, Some(cmd))
    }
}

fn agy() -> Command {
    let mut cmd = child("agy");
    cmd.arg("--dangerously-skip-permissions");
    cmd
}

fn focus(target: &str) -> Result<ExitCode> {
    let mut cmd = if env_set("HERDR_ENV") {
        let mut cmd = child("herdr");
        cmd.args(["agent", "focus", target]);
        cmd
    } else if env_set("HC_TERMINAL_ID") {
        let mut cmd = child("herdr-app");
        cmd.args(["do", "pane.focus", "--terminal", target]);
        cmd
    } else {
        bail!("go to an open session from inside herdr");
    };
    exec(cmd.stdout(Stdio::null()))
}
