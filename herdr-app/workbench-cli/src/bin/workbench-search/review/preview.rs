use super::{Provider, Route, changed};
use crate::scoring::Message;
use crate::{index, profile_tool, provenance, query, scoring, watchdog};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;

const PAGE: usize = 8192;
const USAGE: &str = "Sending shares the exact input with an external provider. It may contain secrets. Usage may count against your plan or incur charges.";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Selection {
    pub key: String,
    pub session_revision: String,
    pub kind: String,
    machine: String,
    role: String,
    turn: String,
    at: usize,
    anchor: String,
}

pub(super) struct Preview {
    pub details: Value,
    pub input: String,
    pub target: usize,
    pub messages: Vec<Message>,
    pub ordered: bool,
    pub route: Option<Route>,
    pub binding: String,
    pub checksum: String,
}

struct Session {
    target: usize,
    count: usize,
    ordered: bool,
    stale: bool,
}

impl Selection {
    pub fn parse(req: &Value) -> Result<Self> {
        let mut fields = req.clone();
        fields.as_object_mut().context("request")?.remove("op");
        let selection: Self = serde_json::from_value(fields)?;
        ensure!(selection.machine.is_empty());
        ensure!(matches!(
            (selection.kind.as_str(), selection.role.as_str()),
            ("prompt", "user") | ("session", "user" | "assistant")
        ));
        Ok(selection)
    }

    fn session(&self, db: &Connection) -> Result<Session> {
        ensure!(provenance::generation(db)?.is_some(), changed());
        let actual = query::turn_anchor(
            db,
            &self.key,
            &self.session_revision,
            u64::try_from(self.at)?,
            &self.turn,
            &self.role,
        )?;
        ensure!(actual.as_ref() == Some(&self.anchor), changed());
        let target = if self.role == "user" {
            self.at
        } else {
            db.query_row(
                "SELECT min(at) FROM messages WHERE role='user' AND key=?",
                [&self.key],
                |r| r.get(0),
            )?
        };
        Ok(db.query_row(
            "SELECT messages,ordered,stale FROM insight_sessions WHERE key=?",
            [&self.key],
            |r| {
                Ok(Session {
                    target,
                    count: r.get(0)?,
                    ordered: r.get(1)?,
                    stale: r.get(2)?,
                })
            },
        )?)
    }

    fn logs(&self) -> bool {
        self.key
            .split_once(':')
            .and_then(|(profile, _)| profile_tool(profile))
            .is_some()
    }

    fn verify<'a>(&self, home: &Path, tx: Transaction<'a>) -> Result<Transaction<'a>> {
        if index::verify_logs(home, &tx, &self.key).is_err() {
            // Keep the cached reader available, but hide any ratings and
            // recommendations immediately, even before the next refresh.
            tx.execute(
                "UPDATE insight_sessions SET stale=1 WHERE key=?",
                [&self.key],
            )?;
            provenance::advance_generation(&tx)?;
            tx.commit()?;
            return Err(changed());
        }
        Ok(tx)
    }

    pub fn result(&self, home: &Path, db: &Connection) -> Result<Value> {
        let tx = db.unchecked_transaction()?;
        let session = self.session(&tx)?;
        let result = if session.stale {
            None
        } else {
            scoring::load(
                &tx,
                &self.key,
                &self.session_revision,
                session.target,
                &self.kind,
            )?
        };
        if result.is_some() {
            ensure!(self.logs(), changed());
            self.verify(home, tx)?;
        }
        Ok(json!({"result":result}))
    }

    pub fn preview<'a>(
        &self,
        home: &Path,
        db: &'a Connection,
        provider: &dyn Provider,
    ) -> Result<(Transaction<'a>, Preview)> {
        let mut tx = db.unchecked_transaction()?;
        let session = self.session(&tx)?;
        let logs = self.logs();
        if logs && !session.stale {
            tx = self.verify(home, tx)?;
        }
        let target = session.target;
        let mut coverage = Coverage::read(&tx, self, &session)?;
        if session.stale {
            coverage.block("Source unavailable. This preview uses cached history.");
        } else if !logs {
            // A cached export is insufficient evidence. Never invoke an
            // adapter or a provider to generate a local preview.
            coverage.block("Fresh evidence from the original history is unavailable.");
        }
        let instructions = scoring::instructions(&self.kind);
        let route = provider.route().filter(Route::verified);
        let omitted = session.count - coverage.messages.len();
        let gaps = coverage.gaps.join(" ");
        let input = serde_json::to_string(&json!({
            "instructions":instructions,"kind":self.kind,"target":target,
            "ordered":session.ordered,"omitted":omitted,"gaps":gaps,"messages":coverage.messages
        }))?;
        let mut reasons = coverage.blocks;
        match &route {
            None => reasons.push(
                "No verified provider, isolated account or fixed billing route is available.",
            ),
            Some(r) if input.len() > r.input_limit.min(watchdog::MAX_INPUT) => {
                reasons.push("The complete request exceeds the provider input limit.")
            }
            _ => {}
        }
        let mut details = json!({
            "target":target, "included":coverage.messages.len(), "omitted":omitted,
            "gaps":gaps,"omittedAt":coverage.omitted_at, "usage":USAGE,
            "bodyBytes":coverage.bytes,"inputBytes":input.len(),"outputLimit":watchdog::MAX_OUTPUT,
            "instructionBytes":instructions.len(),
            "framingBytes":input.len()-instructions.len()-coverage.bytes,
            "allowed":reasons.is_empty(),"reason":reasons.join(" "),
            "recipient":"Unverified","provider":"Unavailable","model":"Unverified",
            "account":"Unverified","organization":"Unverified","billing":"Unverified"
        });
        if let Some(r) = &route {
            details["recipient"] = json!(r.recipient);
            details["provider"] = json!(r.provider);
            details["model"] = json!(r.model);
            details["account"] = json!(format!("{} · ••{}", r.account, r.account_suffix));
            details["organization"] = json!(r.organization);
            details["billing"] = json!(r.billing);
        }
        // This checksum detects formatting drift only. The reservation binds
        // the immutable revision and exact non-body fields independently.
        let mut hash = DefaultHasher::new();
        input.hash(&mut hash);
        let checksum = format!("{:x}", hash.finish());
        let binding = serde_json::to_string(&(self, &details, &route, &instructions, &checksum))?;
        Ok((
            tx,
            Preview {
                details,
                input,
                target,
                messages: coverage.messages.into(),
                ordered: session.ordered,
                route,
                binding,
                checksum,
            },
        ))
    }
}

struct Coverage {
    messages: VecDeque<Message>,
    bytes: usize,
    gaps: Vec<&'static str>,
    blocks: Vec<&'static str>,
    omitted_at: Option<usize>,
}

impl Coverage {
    fn block(&mut self, reason: &'static str) {
        self.blocks.push(reason);
        self.gaps.push(reason);
    }

    fn read(db: &Connection, selected: &Selection, session: &Session) -> Result<Self> {
        let mut budget = if selected.kind == "prompt" {
            32 * 1024
        } else {
            64 * 1024
        };
        let mut read = db.prepare(
            "SELECT role,CASE WHEN length(CAST(text AS BLOB))<=? THEN text END
             FROM messages WHERE key=? AND at=?",
        )?;
        let mut message = |at: usize, budget: usize| -> Result<Option<Message>> {
            Ok(read.query_row(params![budget, selected.key, at], |row| {
                let role = row.get(0)?;
                Ok(row
                    .get::<_, Option<String>>(1)?
                    .map(|text| Message { at, role, text }))
            })?)
        };
        let mut coverage = Self {
            messages: VecDeque::new(),
            bytes: 0,
            gaps: Vec::new(),
            blocks: Vec::new(),
            omitted_at: None,
        };
        let at = session.target;
        let Some(target) = message(at, budget)? else {
            coverage.omitted_at = Some(at);
            coverage.block("The target is too large. No part of it was included.");
            return Ok(coverage);
        };
        ensure!(target.role == "user", changed());
        let continuation = crate::history::continuation(&target.text);
        coverage.bytes = target.text.len();
        budget -= coverage.bytes;
        coverage.messages.push_back(target);
        let mut sides = [
            at.checked_sub(1),
            (at + 1 < session.count).then_some(at + 1),
        ];
        if !session.ordered {
            coverage.block("Message order is uncertain. Only the selected prompt is shown.");
            coverage.omitted_at = sides[0].or(sides[1]);
            sides = [None, None];
        }
        // Alternate outward from the target, preceding first. An omission
        // closes just that side. Never skip over a missing turn.
        let mut size_gap = false;
        let mut missing_reply = false;
        while sides.iter().any(Option::is_some) {
            for side in &mut sides {
                let Some(pos) = side.take() else { continue };
                if selected.kind == "prompt" && pos.abs_diff(at) > 2 {
                    coverage.omitted_at.get_or_insert(pos);
                    continue;
                }
                let Some(turn) = message(pos, budget)? else {
                    coverage.omitted_at.get_or_insert(pos);
                    size_gap = true;
                    continue;
                };
                let before = pos < at;
                let neighbor = if before {
                    coverage.messages.front()
                } else {
                    coverage.messages.back()
                };
                if turn.role == "user" && neighbor.is_some_and(|m| m.role == "user") {
                    coverage.omitted_at.get_or_insert(pos);
                    missing_reply = true;
                    continue;
                }
                coverage.bytes += turn.text.len();
                budget -= turn.text.len();
                if before {
                    coverage.messages.push_front(turn);
                    *side = pos.checked_sub(1);
                } else {
                    coverage.messages.push_back(turn);
                    *side = (pos + 1 < session.count).then_some(pos + 1);
                }
            }
        }
        if size_gap {
            coverage.gaps.push("Saved messages were omitted for size.");
        }
        if selected.kind == "prompt" && session.ordered && (at > 2 || at + 3 < session.count) {
            coverage
                .gaps
                .push("Prompt context includes up to two messages on each side.");
        }
        if missing_reply
            || coverage
                .messages
                .back()
                .is_some_and(|m| m.role == "user" && m.at + 1 == session.count)
        {
            coverage
                .gaps
                .push("A reply is missing from the saved history.");
        }
        if continuation
            && !coverage
                .messages
                .iter()
                .any(|m| m.at + 1 == at && m.role == "assistant")
        {
            coverage.block("This continuation needs the preceding reply.");
        }
        Ok(coverage)
    }
}

impl Preview {
    pub fn page(mut self, reference: &str, expires: i64, cursor: &str) -> Result<Value> {
        let offset = if cursor.is_empty() {
            0
        } else {
            cursor
                .strip_prefix(reference)
                .and_then(|suffix| suffix.strip_prefix('.'))
                .context("cursor")?
                .parse::<usize>()?
        };
        ensure!(offset < self.input.len() && offset % PAGE == 0);
        let boundary = |mut byte: usize| {
            while !self.input.is_char_boundary(byte) {
                byte -= 1;
            }
            byte
        };
        let start = boundary(offset);
        let next = (offset + PAGE).min(self.input.len());
        let end = boundary(next);
        self.details["input"] = json!(self.input[start..end]);
        self.details["next"] =
            json!((end < self.input.len()).then(|| format!("{reference}.{next}")));
        self.details["reference"] = json!(reference);
        self.details["expires"] = json!(expires);
        ensure!(serde_json::to_vec(&self.details)?.len() <= 64 * 1024);
        Ok(self.details)
    }
}
