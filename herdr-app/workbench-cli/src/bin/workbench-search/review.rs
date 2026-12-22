mod preview;
#[cfg(test)]
mod tests;

use crate::{Cache, database, field, private_cache, scoring, watchdog};
use anyhow::{Context, Result, ensure};
use preview::{Preview, Selection};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const TTL: i64 = 600_000;
const LEASE: i64 = 8_000;

// A verified route must attest that the visible account suffix is unique.
// Only trusted adapter code can supply a route. There is no request or
// environment option that can turn on a provider.
#[derive(Clone, PartialEq, Serialize)]
struct Route {
    recipient: String,
    provider: String,
    model: String,
    account: String,
    account_suffix: String,
    organization: String,
    billing: String,
    input_limit: usize,
    isolated: bool,
    fixed_route: bool,
}

impl Route {
    fn verified(&self) -> bool {
        self.isolated
            && self.fixed_route
            && self.input_limit > 0
            && [
                &self.recipient,
                &self.provider,
                &self.model,
                &self.account,
                &self.account_suffix,
                &self.organization,
                &self.billing,
            ]
            .iter()
            .all(|s| !s.trim().is_empty())
    }
}

trait Provider {
    fn route(&self) -> Option<Route>;
    fn dispatch(
        &self,
        route: &Route,
        input: &str,
        active: &mut dyn FnMut() -> bool,
    ) -> Result<String, &'static str>;
}

struct Unavailable;

impl Provider for Unavailable {
    fn route(&self) -> Option<Route> {
        None
    }

    fn dispatch(
        &self,
        route: &Route,
        input: &str,
        active: &mut dyn FnMut() -> bool,
    ) -> Result<String, &'static str> {
        if self.route().as_ref() != Some(route) {
            return Err("unavailable");
        }
        watchdog::run(input, active)
    }
}

fn now() -> Result<i64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?)
}

fn changed() -> anyhow::Error {
    anyhow::Error::msg("changed")
}

fn failure(error: anyhow::Error) -> Value {
    let code = error
        .downcast_ref::<&'static str>()
        .copied()
        .filter(|code| {
            matches!(
                *code,
                "timeout" | "cancelled" | "unknown" | "changed" | "expired"
            )
        })
        .unwrap_or("unavailable");
    json!({"error":"The review could not be confirmed. Open a fresh preview.","code":code})
}

pub(super) fn request(home: &Path, req: &Value) -> Value {
    private_cache(home, Cache::Reservations)
        .and_then(|db| {
            Reviews {
                home,
                db: &db,
                provider: &Unavailable,
            }
            .handle(req, || database(home, "assess"))
        })
        .unwrap_or_else(failure)
}

struct Reviews<'a> {
    home: &'a Path,
    db: &'a Connection,
    provider: &'a dyn Provider,
}

struct Reservation {
    selection: Selection,
    binding: String,
    expires: i64,
}

impl Reviews<'_> {
    fn handle(
        &self,
        req: &Value,
        open_search: impl FnOnce() -> Result<Connection>,
    ) -> Result<Value> {
        let op = field(req, "op");
        if op == "assess-result" {
            let selection = Selection::parse(req)?;
            return selection.result(self.home, &open_search()?);
        }
        let reference = field(req, "reference");
        let prepare = op == "assess-prepare";
        if !prepare || req.get("reference").is_some() {
            ensure!(reference.len() == 48 && reference.bytes().all(|b| b.is_ascii_hexdigit()));
            let fields = req.as_object().context("request")?;
            if prepare {
                ensure!(fields.len() == 4 && req["machine"] == "" && req["cursor"].is_string());
            } else {
                ensure!(fields.len() == 2);
            }
        }
        // Use a separate private database so Stop and lease renewal never
        // need the search writer lock. No transcript or result goes here.
        self.db.execute_batch(
            "PRAGMA secure_delete=ON;
             CREATE TABLE IF NOT EXISTS reservations(
                reference TEXT PRIMARY KEY DEFAULT(hex(randomblob(24))),
                target TEXT NOT NULL,state TEXT NOT NULL,expires INTEGER NOT NULL,
                lease INTEGER,selection TEXT NOT NULL,binding TEXT NOT NULL);
             CREATE UNIQUE INDEX IF NOT EXISTS one_run ON reservations(target) WHERE lease IS NOT NULL;"
        )?;
        let time = now()?;
        self.db.execute(
            "DELETE FROM reservations WHERE reference<>?1 AND (expires<=?2 OR lease<=?2)",
            params![reference, time],
        )?;
        match op {
            "assess-cancel" => {
                // Hold a running target until the watchdog finishes cleanup.
                // An abandoned run loses its lease even after the UI exits.
                let tx = self.db.unchecked_transaction()?;
                tx.execute(
                    "DELETE FROM reservations WHERE reference=? AND lease IS NULL",
                    [reference],
                )?;
                tx.execute(
                    "UPDATE reservations SET state='stopping' WHERE reference=?",
                    [reference],
                )?;
                tx.commit()?;
                return Ok(json!({"cancelled":true}));
            }
            "assess-lease" => {
                let updated = self.db.execute(
                    "UPDATE reservations SET lease=?3 WHERE reference=?1 AND state='running'
                     AND lease>?2 AND expires>?2",
                    params![reference, time, time + LEASE],
                )?;
                ensure!(updated == 1, anyhow::Error::msg("cancelled"));
                return Ok(json!({"active":true}));
            }
            "assess-prepare" if reference.is_empty() => {
                let selection = Selection::parse(req)?;
                return self.prepare(&open_search()?, selection);
            }
            "assess-prepare" | "assess-consent" | "assess-run" => {}
            _ => anyhow::bail!("operation"),
        }
        let state = if op == "assess-run" {
            "authorized"
        } else {
            "prepared"
        };
        let reservation = self.reservation(reference, state)?;
        let db = open_search()?;
        if op == "assess-run" {
            let time = now()?;
            let updated = self.db.execute(
                "UPDATE reservations SET state='running',lease=?3
                 WHERE reference=?1 AND state='authorized' AND expires>?2",
                params![reference, time, time + LEASE],
            )?;
            ensure!(updated == 1, anyhow::Error::msg("cancelled"));
            let result = self.run(&db, reference, &reservation);
            self.cancel(reference)?;
            return result;
        }
        let (_, preview) = self.check(&db, &reservation)?;
        if prepare {
            return preview.page(reference, reservation.expires, field(req, "cursor"));
        }
        ensure!(preview.details["allowed"] == true);
        let updated = self.db.execute(
            "UPDATE reservations SET state='authorized'
             WHERE reference=? AND state='prepared' AND expires>?",
            params![reference, now()?],
        )?;
        ensure!(updated == 1, anyhow::Error::msg("cancelled"));
        Ok(json!({"authorized":true}))
    }

    fn prepare(&self, db: &Connection, selection: Selection) -> Result<Value> {
        let (_, preview) = selection.preview(self.home, db, self.provider)?;
        let expires = now()? + TTL;
        let message = (selection.kind == "prompt").then_some(preview.target);
        let target = serde_json::to_string(&(&selection.key, message))?;
        let reference: String = self.db.query_row(
            "INSERT INTO reservations(target,state,expires,selection,binding)
             VALUES(?,'prepared',?,?,?) RETURNING reference",
            params![
                target,
                expires,
                serde_json::to_string(&selection)?,
                preview.binding
            ],
            |r| r.get(0),
        )?;
        preview.page(&reference, expires, "")
    }

    fn reservation(&self, reference: &str, state: &str) -> Result<Reservation> {
        let (selection, binding, expires) = self
            .db
            .query_row(
                "SELECT selection,binding,expires FROM reservations WHERE reference=? AND state=?",
                [reference, state],
                |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?
            .context("cancelled")?;
        if expires <= now()? {
            self.cancel(reference)?;
            return Err(anyhow::Error::msg("expired"));
        }
        Ok(Reservation {
            selection: serde_json::from_str(&selection)?,
            binding,
            expires,
        })
    }

    fn check<'a>(
        &self,
        db: &'a Connection,
        reservation: &Reservation,
    ) -> Result<(Transaction<'a>, Preview)> {
        let (tx, preview) = reservation
            .selection
            .preview(self.home, db, self.provider)?;
        ensure!(preview.binding == reservation.binding, changed());
        Ok((tx, preview))
    }

    fn cancel(&self, reference: &str) -> Result<()> {
        self.db
            .execute("DELETE FROM reservations WHERE reference=?", [reference])?;
        Ok(())
    }

    fn active(&self, reference: &str) -> Result<bool> {
        Ok(self.db.prepare_cached(
            "SELECT 1 FROM reservations WHERE reference=?1 AND state='running' AND lease>?2 AND expires>?2"
        )?.exists(params![reference,now()?])?)
    }

    fn run(&self, db: &Connection, reference: &str, reservation: &Reservation) -> Result<Value> {
        let (_, preview) = self.check(db, reservation)?;
        ensure!(preview.details["allowed"] == true);
        let route = preview.route.as_ref().context("unavailable")?;
        ensure!(self.active(reference)?, anyhow::Error::msg("cancelled"));
        ensure!(self.provider.route().as_ref() == Some(route), changed());
        // The provider runs without a search transaction or reservation lock.
        let raw = self
            .provider
            .dispatch(route, &preview.input, &mut || {
                self.active(reference).unwrap_or(false)
            })
            .map_err(anyhow::Error::msg)?;
        ensure!(self.active(reference)?, anyhow::Error::msg("cancelled"));
        let selected = &reservation.selection;
        let evidence = scoring::Evidence {
            target: preview.target,
            messages: &preview.messages,
            ordered: preview.ordered,
        };
        let result = scoring::validate(raw.as_bytes(), &selected.kind, evidence, &route.model)?;
        let (tx, current) = self.check(db, reservation)?;
        ensure!(current.input == preview.input, changed());
        scoring::save(
            &tx,
            &selected.key,
            &selected.session_revision,
            preview.target,
            &preview.checksum,
            &result,
        )?;
        // Serialize acceptance against Stop only across the final commit.
        let finish = self.db.unchecked_transaction()?;
        let claimed = finish.execute(
            "DELETE FROM reservations WHERE reference=?1 AND state='running'
             AND lease>?2 AND expires>?2",
            params![reference, now()?],
        )?;
        ensure!(claimed == 1, anyhow::Error::msg("cancelled"));
        tx.commit()?;
        finish.commit()?;
        Ok(json!({"result":result}))
    }
}
