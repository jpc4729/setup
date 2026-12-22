use crate::field;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::BTreeMap;

#[derive(Default, Deserialize, Serialize)]
pub struct Part {
    pub id: String,
    pub cwd: String,
    pub name: String,
    pub fallback: String,
    pub skip: bool,
    pub turns: Vec<Turn>,
    // A session_index.jsonl maps many thread ids to user-assigned names.
    pub names: BTreeMap<String, String>,
}

#[derive(Deserialize, Serialize)]
pub struct Turn {
    pub role: String,
    pub text: String,
    pub id: String,
    fallback: bool,
    #[serde(default)]
    queued: bool,
}

// Match the first message that task_line in the Workbench skill's herd.py writes.
pub fn worker(text: &str) -> bool {
    text.lines().any(|line| {
        line.starts_with("Brief: ")
            && line.contains(". Report: ")
            && line.contains(". Coordinator: t")
            && (line.contains(". Mode: ") || text.contains("<coordinator>"))
    })
}

pub fn injected(text: &str) -> bool {
    [
        "# AGENTS.md instructions",
        "<environment_context",
        "<user_instructions>",
        "<system-reminder",
        "<system_instruction",
        "<codex_internal_context",
        "<task-notification",
        "<subagent_notification",
        "<local-command-",
        "<bash-stdout",
        "<bash-stderr",
        "<command-name>",
        "<user_shell_command",
        "<turn_aborted",
        "<skill>",
        "<hc ",
        "<hc>",
        "[Request interrupted by user",
        "This session is being continued from a previous conversation",
        "A previous model generated a summary",
        "Another language model started to solve this problem",
    ]
    .iter()
    .any(|prefix| text.trim_start().starts_with(prefix))
}

// Claude Code saves a slash command as tags. Keep what the user typed, and
// drop a command with no arguments, such as /clear.
fn typed(text: &str) -> Cow<'_, str> {
    let body = text.trim_start();
    if !body.starts_with("<command-name>") && !body.starts_with("<command-message>") {
        return text.into();
    }
    let tag = |name: &str| {
        let (_, rest) = body.split_once(&format!("<{name}>"))?;
        Some(rest.split_once(&format!("</{name}>"))?.0.trim())
    };
    match (tag("command-name"), tag("command-args")) {
        (Some(name), Some(args)) if !args.is_empty() => format!("{name} {args}").into(),
        _ => "".into(),
    }
}

fn content(v: &Value, role: &str) -> String {
    match v {
        Value::String(s) if role == "user" => typed(s).into_owned(),
        Value::String(s) => s.to_owned(),
        Value::Array(parts) => parts
            .iter()
            .filter(|p| {
                matches!(
                    field(p, "type"),
                    "text" | "Text" | "input_text" | "output_text"
                )
            })
            .filter_map(|p| p["text"].as_str())
            .map(|text| {
                if role == "user" {
                    typed(text)
                } else {
                    text.into()
                }
            })
            .filter(|text| {
                let body = text.trim();
                role != "user"
                    || !(injected(body)
                        || matches!(body, "<image>" | "</image>")
                        || body.starts_with("<image name=") && body.ends_with('>'))
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

impl Part {
    pub fn push(&mut self, role: &str, text: String, id: &str) {
        let body = text.trim();
        if body.is_empty() || role == "user" && injected(body) {
            return;
        }
        if role == "user" && worker(body) && !self.turns.iter().any(|t| t.role == "user") {
            self.skip = true;
            self.turns.clear();
            return;
        }
        self.turns.push(Turn {
            role: role.to_owned(),
            text,
            id: id.to_owned(),
            fallback: false,
            queued: false,
        });
    }

    pub fn claude(&mut self, record: &Value) {
        if record["isSidechain"] == true
            || record["isMeta"] == true
            || record["isCompactSummary"] == true
        {
            return;
        }
        if field(record, "entrypoint").starts_with("sdk") {
            self.skip = true;
            return;
        }
        if self.cwd.is_empty() {
            self.cwd = field(record, "cwd").to_owned();
        }
        match field(record, "type") {
            "custom-title" => self.name = field(record, "customTitle").to_owned(),
            "ai-title" => self.fallback = field(record, "aiTitle").to_owned(),
            role @ ("user" | "assistant") => {
                let message = &record["message"];
                if message["model"] == "<synthetic>"
                    || message["role"].as_str().is_some_and(|r| r != role)
                {
                    return;
                }
                let text = content(&message["content"], role);
                if role == "user"
                    && self
                        .turns
                        .last()
                        .is_some_and(|t| t.queued && t.text == text)
                {
                    self.turns.pop();
                }
                self.push(role, text, field(record, "uuid"));
            }
            "attachment" => {
                let a = &record["attachment"];
                if a["type"] == "queued_command"
                    && a["commandMode"] == "prompt"
                    && a["isMeta"] != true
                {
                    let before = self.turns.len();
                    self.push("user", content(&a["prompt"], "user"), field(record, "uuid"));
                    if let Some(turn) = self.turns.get_mut(before) {
                        turn.queued = true;
                    }
                }
            }
            _ => {}
        }
    }

    pub fn codex(&mut self, record: &Value) {
        let p = &record["payload"];
        match (field(record, "type"), field(p, "type")) {
            // A fork copies the records of its parent, so only the first one names this file.
            ("session_meta", _) if self.id.is_empty() => {
                self.id = field(p, "id").to_owned();
                self.cwd = field(p, "cwd").to_owned();
                self.name = field(p, "thread_name").to_owned();
                self.skip = p["source"].is_object()
                    || matches!(field(p, "source"), "subagent" | "exec" | "review")
                    || p["thread_source"] == "subagent"
                    || p["ephemeral"] == true;
            }
            ("event_msg", "item_completed") => {
                let item = &p["item"];
                let role = match field(item, "type") {
                    "UserMessage" => "user",
                    "AgentMessage" => "assistant",
                    _ => return,
                };
                self.push(role, content(&item["content"], role), field(item, "id"));
            }
            ("event_msg", "user_message") => {
                self.push("user", content(&p["message"], "user"), field(p, "id"))
            }
            ("event_msg", "agent_message") => self.push(
                "assistant",
                content(&p["message"], "assistant"),
                field(p, "id"),
            ),
            ("event_msg", "thread_name_updated") => self.name = field(p, "thread_name").to_owned(),
            ("response_item", "message") if matches!(field(p, "role"), "user" | "assistant") => {
                // Old rollouts can contain only response items. Modern ones mirror the
                // actual messages here and mix in developer instructions as user text.
                let before = self.turns.len();
                let role = field(p, "role");
                self.push(role, content(&p["content"], role), field(p, "id"));
                if let Some(turn) = self.turns.get_mut(before) {
                    turn.fallback = true;
                }
            }
            _ => {}
        }
    }

    pub fn messages(&self) -> impl Iterator<Item = &Turn> {
        // Codex can upgrade mid-rollout. User response items precede the
        // corresponding event, assistant items follow it, and ids can differ.
        self.turns.iter().enumerate().filter_map(|(i, turn)| {
            let mirror = |other: &Turn| {
                !other.fallback && turn.role == other.role && turn.text.trim() == other.text.trim()
            };
            let paired = turn.fallback
                && (self.turns[..i].last().is_some_and(mirror)
                    || self.turns.get(i + 1).is_some_and(mirror));
            (!paired).then_some(turn)
        })
    }
}
