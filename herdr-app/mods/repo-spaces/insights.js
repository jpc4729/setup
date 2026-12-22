import { openOverlay, run } from "herdr";
import { popupSize, START_SIZE } from "./popup.js";

// A fixed opening frame clips the left side when the user zooms in.
// Let the view size itself to the current viewport.
/** @param {Record<string, unknown>} [props] */
export function openInsights(props = {}) {
  return openOverlay({
    mod: "prompt-insights", kind: "window", key: "prompt-insights", props,
  });
}

// The sidebar survives the window. The dismissed popup needs a new instance.
/** @param {"popup" | "sidebar"} caller @param {Record<string, unknown>} restore */
export function returnToSearch(caller, restore) {
  if (caller === "sidebar") run("repo-spaces.return-search");
  if (caller === "popup") openOverlay({
    mod: "repo-start", kind: "popup", ...popupSize(START_SIZE.width, START_SIZE.height),
    props: { step: "search", restore },
  });
}
