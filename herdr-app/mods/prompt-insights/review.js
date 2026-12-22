import { machines } from "herdr";
import { request } from "./search.js";
import { readerState } from "./ui.js";

/** @import { EditorState } from "gpui-base" */
/** @import { Context } from "gpui-kit" */
/** @import { Detail } from "./detail.js" */
/** @import { UI } from "./ui.js" */
/** @import { Insights } from "./model.js" */
/** @typedef {{reference: string, expires: number, input: string, next?: string, allowed: boolean, reason: string, recipient: string, provider: string, model: string, account: string, organization: string, billing: string, usage: string, gaps: string, included: number, omitted: number, omittedAt?: number, inputBytes: number, bodyBytes: number, instructionBytes: number, framingBytes: number, outputLimit: number}} Preview */
/** @typedef {{at: number, quote: string}} Citation */
/** @typedef {Citation & {name: string, score: number, reason: string, effect?: Citation}} Criterion */
/** @typedef {{kind: string, model: string, rubric: string, coverage: number, score: number | null, criteria?: Criterion[], cannotAssess?: string[], improvementCriterion?: string, improvement?: string, rewrite?: string, assumptions?: string, abstain?: string, observations?: {text: string, citations: Citation[]}[], action?: string, actionObservation?: number}} Result */

const ready = () => machines().some((host) => !host.name && host.layout === "ready");

/** @param {unknown} code */
function failure(code) {
  if (code === "timeout") return "No feedback arrived within 90 seconds.";
  if (code === "expired") return "This preview expired.";
  if (code === "changed") return "The history or destination changed.";
  return "Could not confirm the review.";
}

/** @param {string} reference */
async function cancel(reference) {
  if (!reference) return;
  try {
    await request("", { op: "assess-cancel", reference });
  } catch {
    // A lost connection also stops lease renewal. Never retry a send.
  }
}

export class Review {
  /** @type {"idle" | "loading" | "preview" | "authorizing" | "running" | "failed" | "result"} */
  stage = "idle";
  /** @type {Preview | null} */
  preview = null;
  /** @type {Result | null} */
  result = null;
  /** @type {string[]} */
  cursors = [];
  generation = 0;
  destination = false;
  notice = "";
  page = 0;
  /** @type {EditorState} */
  text;

  /** @param {Detail} detail @param {UI} ui @param {Insights} model */
  constructor(detail, ui, model) {
    this.detail = detail;
    this.ui = ui;
    this.model = model;
  }

  get active() {
    return this.stage !== "idle";
  }

  get running() {
    return this.stage === "authorizing" || this.stage === "running";
  }

  get eligible() {
    const d = this.detail;
    return d.row?.machine === "" && ready() && d.page?.message && d.page.promptCount > 0 && !d.page.stale
      && !d.failed && !d.loading && !d.copying && !this.model.unavailable;
  }

  get sendable() {
    const p = this.preview;
    return this.stage === "preview" && this.eligible && !this.detail.check && p?.allowed === true && p.expires > Date.now()
      && [p.reference, p.model, p.recipient, p.provider, p.organization, p.account, p.billing, p.usage, p.input]
        .every((value) => typeof value === "string" && value.trim());
  }

  get target() {
    const { row, page, prompt } = this.detail;
    const { at, role, turn, anchor } = page.message;
    return { machine: "", key: row.sourceKey, sessionRevision: row.sessionRevision,
      kind: prompt ? "prompt" : "session", at, role, turn, anchor };
  }

  close() {
    const reference = this.preview?.reference;
    this.generation++;
    this.stage = "idle";
    this.preview = this.result = null;
    this.cursors = [];
    this.notice = "";
    this.destination = false;
    this.page = 0;
    this.text?.blur();
    this.text?.release();
    this.text = null;
    return cancel(reference);
  }

  back() {
    if (this.running) return this.stop();
    void this.close();
    this.ui.focus("review");
  }

  /** @param {number} generation */
  current(generation) {
    return this.generation === generation && this.active;
  }

  /** @param {Context} cx @param {boolean} [fresh] */
  open(cx, fresh = false) {
    if (!this.eligible || this.detail.check || this.running) return;
    if (this.active) void this.close();
    this.text = readerState();
    const target = this.target, generation = ++this.generation;
    this.stage = "loading";
    this.ui.focus("cancel-review");
    cx.spawn(async (cx) => {
      try {
        if (!fresh) {
          const { result } = await request("", { op: "assess-result", ...target });
          if (!this.current(generation)) return;
          if (result) {
            this.showResult(result);
            cx.notify();
            return;
          }
        }
        await this.prepare(cx, generation, { op: "assess-prepare", ...target }, [""]);
      } catch (error) {
        this.reject(cx, generation, error);
      }
      cx.notify();
    });
  }

  /** @param {Context} cx @param {number} generation @param {{op: string} & Record<string, unknown>} input @param {string[]} cursors */
  async prepare(cx, generation, input, cursors) {
    /** @type {Preview} */
    const p = await request("", input);
    if (!this.current(generation)) return cancel(p.reference);
    if (!this.eligible || !p.reference || typeof p.input !== "string" || !Number.isSafeInteger(p.expires)
      || (this.preview && (p.reference !== this.preview.reference || p.expires !== this.preview.expires))
      || (p.next && cursors.includes(p.next))) {
      void cancel(p.reference);
      return this.fail("Could not verify this preview.");
    }
    this.preview = p;
    this.cursors = cursors;
    this.stage = "preview";
    this.destination = false;
    this.text.set_value(p.input);
    this.ui.focus("cancel-review");
    const delay = p.expires - Date.now();
    if (delay <= 0) return this.fail("This preview expired.");
    cx.timer.after(delay, (cx) => {
      if (this.current(generation) && this.stage === "preview") {
        this.fail("This preview expired.");
        cx.notify();
      }
    });
  }

  /** @param {Context} cx @param {number} delta */
  move(cx, delta) {
    const p = this.preview;
    if (this.stage !== "preview" || (delta < 0 ? this.cursors.length < 2 : !p.next)) return;
    const cursors = delta < 0 ? this.cursors.slice(0, -1) : [...this.cursors, p.next];
    const generation = ++this.generation;
    this.stage = "loading";
    this.ui.focus("cancel-review");
    cx.spawn(async (cx) => {
      try {
        await this.prepare(cx, generation, { op: "assess-prepare", machine: "", reference: p.reference, cursor: cursors.at(-1) }, cursors);
      } catch (error) {
        this.reject(cx, generation, error);
      }
      cx.notify();
    });
  }

  /** @param {Context} cx @param {number} generation @param {unknown} error */
  reject(cx, generation, error) {
    if (!this.current(generation)) return;
    const code = error && typeof error === "object" && "code" in error ? error.code : "";
    this.fail(failure(code));
    const host = this.model.hosts.get("");
    if (code === "changed" && host?.layout === "ready") this.model.refresh(cx, host);
  }

  /** @param {string} reason */
  fail(reason) {
    const uncertain = this.running;
    void this.close();
    this.stage = "failed";
    this.notice = reason + (uncertain ? " Delivery is uncertain. Usage may count against your quota." : " Nothing was sent.");
    this.ui.focus("cancel-review");
  }

  stop() {
    if (this.running) this.fail("Review stopped.");
  }

  /** @param {Context} cx @param {number} generation @param {string} reference */
  heartbeat(cx, generation, reference) {
    cx.timer.after(2000, (cx) => {
      if (!this.current(generation)) return;
      cx.spawn(async (cx) => {
        try {
          const data = await request("", { op: "assess-lease", reference });
          if (!this.current(generation)) return;
          if (data.active === true) return this.heartbeat(cx, generation, reference);
        } catch {
          if (!this.current(generation)) return;
        }
        this.stop();
        cx.notify();
      });
    });
  }

  /** @param {Context} cx */
  send(cx) {
    if (!this.sendable) return;
    const generation = ++this.generation, { reference } = this.preview;
    this.stage = "authorizing";
    this.ui.focus("stop-review");
    cx.spawn(async (cx) => {
      try {
        if (!this.current(generation)) return;
        const consent = await request("", { op: "assess-consent", reference });
        if (!this.current(generation)) return;
        if (!this.eligible || consent.authorized !== true || this.preview.expires <= Date.now()) {
          this.fail("Authorization failed.");
        } else {
          this.stage = "running";
          this.heartbeat(cx, generation, reference);
          cx.notify();
          const { result } = await request("", { op: "assess-run", reference });
          if (!this.current(generation)) return;
          if (!this.eligible || !result) this.fail("No valid feedback arrived.");
          else {
            this.showResult(result);
            this.model.load(cx);
          }
        }
      } catch (error) {
        this.reject(cx, generation, error);
      }
      cx.notify();
    });
  }

  /** @param {Result} result */
  showResult(result) {
    this.generation++;
    this.stage = "result";
    this.preview = null;
    this.result = result;
    this.ui.focus("cancel-review");
  }

  /** @param {Context} cx @param {number} at */
  showSource(cx, at) {
    const d = this.detail;
    if (!Number.isSafeInteger(at) || at < 0 || at >= d.page.messageCount) return;
    this.back();
    if (d.prompt) {
      d.origin = d.page;
      d.prompt = false;
    }
    if (d.page.message.at !== at) d.load(cx, { at });
    this.ui.focus("back");
  }
}
