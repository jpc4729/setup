"""Check shared skills and test account overrides without starting an agent."""

import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STEPS = ("build-plan", "review-work", "finish", "workbench")
# src/AGENTS.md names worktree, not the main rules files.
SKILLS = (*STEPS, "worktree")
RULES = ("claude/CLAUDE.md", "codex/AGENTS.md", "grok/AGENTS.md")


def yq(path, *options):
    # Use the installer's YAML and TOML reader, including on macOS Python 3.9.
    return json.loads(
        subprocess.check_output(
            ["yq", *options, "-o=json", ".", path], stderr=subprocess.DEVNULL
        )
    )


def check_sources():
    for rules in RULES:
        path = ROOT / rules
        text = path.read_text()
        for name in STEPS:
            assert f"`{name}` skill" in text, (rules, name)
        assert "/usr/bin/trash" in text, rules
        roles = path.parent / "agents"
        suffix = ".toml" if rules.startswith("codex/") else ".md"
        assert "## Claims" in (roles / f"planner{suffix}").read_text(), rules
        assert "/usr/bin/trash" in (roles / f"worker{suffix}").read_text(), rules
    assert "/usr/bin/trash" in (ROOT / "claude/agents/clerk.md").read_text()
    assert "`worktree` skill" in (ROOT / "src/AGENTS.md").read_text()
    disabled = yq(ROOT / "grok/config.toml", "-p=toml")["skills"]["disabled"]
    for name in SKILLS:
        folder = ROOT / "skills/my-skills" / name
        skill = folder / "SKILL.md"
        front = yq(skill, "--front-matter=extract")
        assert front["name"] == name and front["description"].strip(), name
        assert skill.read_text().split("---", 2)[2].strip(), name
        assert not front.get("disable-model-invocation") and name not in disabled, name
        policy = yq(folder / "agents/openai.yaml")["policy"]
        assert policy["allow_implicit_invocation"] is True, name
    assert "## Claims" in (ROOT / "skills/my-skills/build-plan/SKILL.md").read_text()
    assert (
        "`review-work` skill" in (ROOT / "skills/my-skills/finish/SKILL.md").read_text()
    )
    docs = [
        *RULES,
        "README.md",
        "docs/agents.md",
        "skills/README.md",
        "claude/README.md",
        "claude/WORKFLOWS.md",
    ]
    docs.extend(f"skills/my-skills/{name}/SKILL.md" for name in SKILLS)
    for path in map(ROOT.joinpath, docs):
        text = path.read_text()
        assert "plan-build.md" not in text and "review.md" not in text, path


def claude_rules(path):
    settings = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(settings, dict) or not isinstance(
        settings.get("skillOverrides", {}), dict
    ):
        raise TypeError
    rules = {}
    for name, mode in settings.get("skillOverrides", {}).items():
        if mode not in ("on", "name-only", "off", "user-invocable-only"):
            raise ValueError
        rules[name] = mode in ("on", "name-only")
    return rules


def codex_rules(path, home, source):
    settings = yq(path, "-p=toml") or {}
    if not isinstance(settings, dict):
        raise TypeError
    skills = settings.get("skills", {})
    if not isinstance(skills, dict) or not isinstance(skills.get("config", []), list):
        raise TypeError
    rules = {}
    root = (home / ".agents/skills").resolve()
    config_dir = home / ".codex" if source else path.parent
    for rule in skills.get("config", []):
        if not isinstance(rule, dict) or not isinstance(rule.get("enabled"), bool):
            raise TypeError
        selector = rule.get("name", rule.get("path"))
        if (
            not isinstance(selector, str)
            or not selector.strip()
            or ("name" in rule and "path" in rule)
        ):
            raise TypeError
        if "path" in rule:
            if source:
                selector = selector.replace("@HOME@", str(home))
            target = (
                home / selector[2:]
                if selector.startswith("~/")
                else config_dir / selector
            )
            if target.name != "SKILL.md":
                continue
            directory = target.parent.resolve()
            if directory.parent != root:
                continue
            selector = directory.name
        # The last match wins across name and path selectors.
        rules[selector] = rule["enabled"]
    return rules


def check_settings(path, home, *, source=False):
    try:
        if not source and not path.exists() and not path.is_symlink():
            return []
        if not path.is_file():
            raise ValueError
        if path.suffix == ".json":
            rules = claude_rules(path)
        else:
            rules = codex_rules(path, home, source)
    except (
        OSError,
        TypeError,
        ValueError,
        RuntimeError,
        subprocess.CalledProcessError,
    ):
        # Parse errors can contain private settings. Report only the file.
        return [f"{path}: cannot read settings or invalid skill overrides"]
    return [
        f"{path}: blocks model invocation of {name}"
        for name in SKILLS
        if not rules.get(name, True)
    ]


def account_errors(home):
    # Match install_agent_homes in install.sh, including its test for a direct link.
    script = r"""
        source "$1"
        for file in "$HOME"/.claude-?*/settings.json "$HOME"/.codex-?*/AGENTS.md; do
            dir="${file%/*}"
            [[ -d "$dir" && ! -L "$dir" ]] || continue
            case "${dir##*/}" in
                .claude-*) points_to "$file" "$HOME/.claude/settings.json" || continue ;;
                .codex-reserve) continue ;;
                *) points_to "$file" "$HOME/.codex/AGENTS.md" || continue ;;
            esac
            printf '%s\0' "$dir"
        done
    """
    helper = ROOT / "herdr-app/mods/accounts/agent-home.sh"
    output = subprocess.check_output(
        ["bash", "-ec", script, "bash", helper], env=dict(os.environ, HOME=str(home))
    )
    accounts = [home / ".claude", home / ".codex", home / ".codex-reserve"]
    accounts.extend(Path(os.fsdecode(p)) for p in output.split(b"\0") if p)
    errors = []
    for account in accounts:
        filename = (
            "settings.json" if account.name.startswith(".claude") else "config.toml"
        )
        errors.extend(check_settings(account / filename, home))
    return errors


def source_errors(home, root=ROOT):
    errors = check_settings(root / "claude/settings.json", home, source=True)
    errors.extend(check_settings(root / "codex/config.toml", home, source=True))
    return errors


def test_overrides(home):
    def write(name, text):
        path = home / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def check(*expected):
        errors = "\n".join(account_errors(home))
        assert "private-value" not in errors
        assert len(errors.splitlines()) == len(expected), errors
        for marker in expected:
            assert marker in errors, (marker, errors)

    repo = home / "source"
    write(
        "source/claude/settings.json",
        '{"skillOverrides":{"finish":"user-invocable-only"}}',
    )
    write(
        "source/codex/config.toml",
        '[[skills.config]]\npath="@HOME@/.agents/skills/workbench/SKILL.md"\nenabled=false',
    )
    assert source_errors(home, repo) == [
        f"{repo}/claude/settings.json: blocks model invocation of finish",
        f"{repo}/codex/config.toml: blocks model invocation of workbench",
    ]

    check()
    dangling = home / ".codex/config.toml"
    dangling.parent.mkdir()
    dangling.symlink_to("missing.toml")
    check(".codex/config.toml: cannot read")
    dangling.unlink()
    write(".claude-local/settings.json", '{"skillOverrides":{"workbench":"off"}}')
    write(".codex-local/config.toml", '[[skills.config]]\nname="finish"\nenabled=false')
    write(".claude/settings.local.json", '{"skillOverrides":{"finish":"off"}}')
    check()

    settings = write(".claude/settings.json", '{"skillOverrides":{"finish":"off"}}')
    linked = home / ".claude-team/settings.json"
    linked.parent.mkdir()
    linked.symlink_to("../.claude/settings.json")
    check(
        ".claude/settings.json: blocks model invocation of finish",
        ".claude-team/settings.json: blocks model invocation of finish",
    )
    settings.write_text('{"skillOverrides":{"build-plan":"user-invocable-only"}}')
    check(
        ".claude/settings.json: blocks model invocation of build-plan",
        ".claude-team/settings.json: blocks model invocation of build-plan",
    )
    settings.write_text('{"skillOverrides":{"build-plan":"name-only","other":"off"}}')

    allow = '[[skills.config]]\nname="workbench"\nenabled=true\n'
    deny = '[[skills.config]]\npath="../.agents/skills/workbench/SKILL.md"\nenabled=false\n'
    config = write(".codex/config.toml", allow + deny)
    reserve = write(
        ".codex-reserve/config.toml", '[[skills.config]]\nname="finish"\nenabled=false'
    )
    team = write(
        ".codex-team/config.toml",
        f'[[skills.config]]\npath="{home}/.agents/skills/review-work/SKILL.md"\nenabled=false',
    )
    (team.parent / "AGENTS.md").symlink_to(home / ".codex/AGENTS.md")
    check(
        ".codex/config.toml: blocks model invocation of workbench",
        ".codex-reserve/config.toml: blocks model invocation of finish",
        ".codex-team/config.toml: blocks model invocation of review-work",
    )
    config.write_text(deny + allow)
    reserve.write_text(
        '[[skills.config]]\npath="/elsewhere/finish/SKILL.md"\nenabled=false'
    )
    team.write_text('[[skills.config]]\npath="../.agents/skills/finish"\nenabled=false')
    check()
    config.write_text(
        '[[skills.config]]\npath="~/.agents/skills/build-plan/SKILL.md"\nenabled=false'
    )
    check(".codex/config.toml: blocks model invocation of build-plan")

    settings.write_text('{"skillOverrides":{"finish":"private-value"}}')
    config.write_text('[[skills.config]]\nname="finish"\nenabled="private-value"')
    check(
        ".claude/settings.json: cannot read",
        ".claude-team/settings.json: cannot read",
        ".codex/config.toml: cannot read",
    )
    settings.write_text('{"skillOverrides":[]}')
    config.write_text(
        '[[skills.config]]\nname="finish"\npath="/private-value"\nenabled=false'
    )
    check(
        ".claude/settings.json: cannot read",
        ".claude-team/settings.json: cannot read",
        ".codex/config.toml: cannot read",
    )
    settings.write_text('{"skillOverrides":"private-value"')
    config.write_text("skills.config = [private-value")
    check(
        ".claude/settings.json: cannot read",
        ".claude-team/settings.json: cannot read",
        ".codex/config.toml: cannot read",
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--accounts", action="store_true", help="also check managed accounts in HOME"
    )
    args = parser.parse_args()
    check_sources()
    with tempfile.TemporaryDirectory() as folder:
        home = Path(folder) / "test home"
        home.mkdir()
        test_overrides(home)
    errors = source_errors(Path.home())
    if args.accounts:
        errors.extend(account_errors(Path.home()))
    if errors:
        raise SystemExit("\n".join(errors))


if __name__ == "__main__":
    main()
