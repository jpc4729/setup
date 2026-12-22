import { div } from "gpui-kit";
import { Editor, h_flex, v_flex } from "gpui-base";

/** @import { Review, Preview, Result, Citation } from "./review.js" */
/** @import { Context } from "gpui-kit" */
/** @typedef {{title: string, value: string, sources?: Citation[]}} Section */

/** @param {string} value */
function line(value) {
  return div().min_w(0).truncate().tooltip(value).child(value);
}

/** @param {Review} review @param {string} value @param {string} label */
function reader(review, value, label) {
  const { ui, text } = review;
  if (text.value() !== value) text.set_value(value);
  const body = div().relative().min_h(68).min_w(0).flex_1().rounded(7).p(8).bg(ui.t.raised)
    .child(Editor.new(text).size_full().accessibility_label(label));
  return ui.bind("review-text", body, () => text.focus(), { input: text, tooltip: label });
}

/** @param {Preview} p */
function route(p) {
  return [p.recipient, p.provider, p.model, p.account, p.organization, p.billing].map((v) => v || "Unverified").join(" · ");
}

/** @param {Preview} p */
function disclosure(p) {
  return [
    "Recipient  " + (p.recipient || "Unverified"), "Provider  " + (p.provider || "Unverified"),
    "Model  " + (p.model || "Unverified"), "Account  " + (p.account || "Unverified"),
    "Organization  " + (p.organization || "Unverified"), "Billing  " + (p.billing || "Unverified"),
    p.usage, "", p.bodyBytes + " message bytes", p.instructionBytes + " instruction bytes",
    p.framingBytes + " framing bytes", p.inputBytes + " bytes in total", p.outputLimit + " output bytes allowed",
    "", p.gaps, p.reason,
  ].join("\n");
}

/** @param {Review} review */
function preview(review) {
  const { preview: p, ui, destination, cursors } = review;
  const panel = v_flex().flex_1().min_h(0).min_w(0).gap(8);
  const expires = new Date(p.expires).toLocaleTimeString();
  const coverage = p.included + " messages included · " + p.omitted + " omitted";
  const account = Array.from(p.account || "Unverified");
  const id = (account.length > 22 ? "…" : "") + account.slice(-22).join("");
  panel.child(h_flex().gap(8).items_center().flex_none()
    .child(line(coverage).flex_1().font_medium())
    .child(ui.button("destination", destination ? "Exact request" : "Destination", () => { review.destination = !destination; })))
    .child(line(p.allowed ? [id, p.recipient, p.model, p.billing].join(" · ") : "Sending unavailable")
      .tooltip(route(p)).flex_none())
    .child(line("Expires at " + expires + " · " + p.inputBytes + " bytes").text_color(ui.t.muted).flex_none());
  if (p.gaps) panel.child(h_flex().flex_none().gap(6).items_center()
    .child(line(p.gaps).flex_1().text_color(ui.t.blocked))
    .when(Number.isSafeInteger(p.omittedAt), (el) => el.child(ui.button("omission", "Open omission",
      (cx) => review.showSource(cx, p.omittedAt)))));
  panel.child(reader(review, destination ? disclosure(p) : p.input, destination ? "Destination and usage" : "Exact request"));
  if (!destination && (cursors.length > 1 || p.next)) panel.child(h_flex().items_center().gap(8).flex_none()
    .child(ui.button("previous-preview", "Previous", (cx) => review.move(cx, -1), { disabled: cursors.length === 1 }))
    .child(div().child("Page " + cursors.length))
    .child(ui.button("next-preview", "Next", (cx) => review.move(cx, 1), { disabled: !p.next })));
  return panel.child(div().flex_none().gap(4).whitespace_normal().text_size(12)
    .child("Messages may contain secrets. Sending shares this request with the provider and may use your quota."))
    .when(!review.sendable, (el) => el.child(div().role("status").flex_none().whitespace_normal().text_color(ui.t.blocked)
      .child(p.reason || "Sending is unavailable. The destination could not be verified.")));
}

/** @param {Result} result @returns {Section[]} */
function sections(result) {
  /** @type {Section[]} */
  const pages = [];
  if (result.improvement || result.rewrite || result.action || result.abstain) {
    const assumptions = result.assumptions && "Assumptions\n" + result.assumptions;
    const rewrite = result.rewrite && "Suggested rewrite\n" + result.rewrite;
    const support = result.improvementCriterion || (Number.isInteger(result.actionObservation)
      ? "Observation " + (result.actionObservation + 1) : "");
    pages.push({ title: result.kind === "prompt" ? "Feedback" : "Next action",
      value: [result.improvement, result.action, support, result.abstain, rewrite, assumptions].filter(Boolean).join("\n\n") });
  }
  for (const c of result.criteria ?? []) {
    const effect = c.effect && "Later effect\n" + c.effect.quote;
    pages.push({ title: c.name + " · " + c.score + "/10", value: [c.reason, c.quote, effect].filter(Boolean).join("\n\n"),
      sources: c.effect ? [c, c.effect] : [c] });
  }
  if (result.cannotAssess?.length) {
    pages.push({ title: "Cannot assess", value: ["Cannot assess", ...result.cannotAssess].join("\n") });
  }
  result.observations?.forEach((obs, index) => {
    for (let i = 0; i < obs.citations.length; i += 2) {
      const sources = obs.citations.slice(i, i + 2);
      pages.push({ title: "Observation " + (index + 1), sources,
        value: [i ? "" : obs.text, ...sources.map((c) => c.quote)].filter(Boolean).join("\n\n") });
    }
  });
  return pages;
}

/** @param {Review} review */
function feedback(review) {
  const { ui, result: r, page } = review;
  const points = Number.isInteger(r.score) ? (r.score / 10).toFixed(1) + " / 10" : "No overall rating";
  const title = r.kind === "session" ? "Session feedback" : points + " · " + r.coverage + " of 10 criteria";
  const pages = sections(r), shown = pages[page];
  const panel = v_flex().flex_1().min_h(0).gap(8)
    .child(line(title).flex_none().font_medium().text_size(17))
    .child(line("Model estimate · " + r.model + " · rubric " + r.rubric).flex_none().text_color(ui.t.muted));
  if (!shown) return panel.child(div().role("status").child("No supported feedback."));
  if (pages.length > 1) {
    /** @param {number} delta */
    const move = (delta) => { review.page += delta; ui.focus("review-text"); };
    panel.child(h_flex().flex_none().items_center().gap(6)
      .child(ui.button("prev-feedback", "Previous", () => move(-1), { disabled: !page }))
      .child(line((page + 1) + " of " + pages.length + " · " + shown.title).flex_1())
      .child(ui.button("next-feedback", "Next", () => move(1), { disabled: page === pages.length - 1 })));
  }
  panel.child(reader(review, shown.value, shown.title));
  if (shown.sources) panel.child(h_flex().items_center().flex_none().flex_wrap().gap(6)
    .children(shown.sources.map((source, i) => ui.button("cite-" + i, "Message " + (source.at + 1),
      (cx) => review.showSource(cx, source.at), { tooltip: source.quote }))));
  if (r.rewrite && !page) panel.child(h_flex().items_center().gap(8).flex_none()
    .child(ui.button("copy-rewrite", "Copy rewrite", (cx) => {
      if (review.result !== r) return;
      try {
        cx.write_to_clipboard(r.rewrite);
        review.notice = "Rewrite copied.";
      } catch {
        review.notice = "Could not write to the clipboard.";
      }
    })).child(line(review.notice).role("status")));
  return panel;
}

/** @param {Review} review */
export function reviewPanel(review) {
  const { ui, stage, running } = review;
  const title = stage === "preview" ? "Check the request" : running ? "Review in progress"
    : stage === "result" ? "Review" : stage === "failed" ? "No feedback received" : "Preparing preview…";
  const panel = v_flex().flex_1().min_w(0).min_h(0).px(16).py(12).gap(10)
    .child(line(title).role("status").text_size(15).font_medium().flex_none());
  const checking = !!review.detail.check;
  if (checking) panel.child(div().role("status").flex_1().child("Checking saved history…"));
  else if (stage === "preview") panel.child(preview(review));
  else if (stage === "result") panel.child(feedback(review));
  else if (stage === "failed") panel.child(div().role("status").whitespace_normal().flex_1().child(review.notice));
  else {
    const note = running ? route(review.preview) + "\n\nOnly the approved request can be sent. Stopping may still use quota."
      : "Checking the selected history on this Mac…";
    panel.child(reader(review, note, title));
  }
  const actions = h_flex().items_center().gap(8).flex_none().flex_wrap();
  if (running) actions.child(ui.button("stop-review", "Stop review", () => review.stop()));
  else actions.child(ui.button("cancel-review", stage === "failed" || stage === "result" ? "‹ Back" : "Cancel", () => review.back()));
  if (!checking && stage === "preview") actions.child(ui.button("send-review", "Send", (cx) => review.send(cx),
    { primary: true, disabled: !review.sendable, tooltip: "Send this exact request once" }));
  if (!checking && (stage === "failed" || stage === "result")) actions.child(ui.button("retry-review", "Preview again", (cx) => review.open(cx, true)));
  return panel.child(actions);
}
