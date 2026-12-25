// The data the sidebar reads ahead for its rows and the repo-start popup:
// workbench's pinned repos and the profiles that can start a session.
import { checking, exec, home, shared } from "herdr";
import { freshProfiles, pinnedRepos } from "./model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Pin } from "./model.js" */

/** @param {...string} args */
export const pinData = (...args) => exec("zsh", ["-f", `${home()}/.local/bin/workbench-data.zsh`, ...args]);

export class StartData {
  constructor() {
    /** @type {Pin[]} */
    this.pins = undefined; // the pinned repos, unset until the first good read
    /** @type {unknown} */
    this.pinStamp = undefined; // the pinsChanged stamp of the last read
    this.pinsAt = 0; // when the last read ended, 0 for never
    this.loadingPins = false;
    /** @type {{tsv: string, at: number}} */
    this.profileCache = null; // workbench's last list of profiles
    this.loadingProfiles = false;
  }

  // Check on first render and after a popup write. A hover also picks up
  // shell changes, at most once per 30 seconds, even after a failed scan.
  /** @param {Context} cx @param {boolean} hover @returns {void} */
  refreshPins(cx, hover = false) {
    if (checking() || this.loadingPins) return;
    const stamp = shared("repo-start.pinsChanged");
    if (this.pinsAt && this.pinStamp === stamp && (!hover || Date.now() - this.pinsAt < 30_000)) return;
    this.loadingPins = true;
    cx.spawn(async (cx) => {
      const read = () => pinData("pins").catch(/** @returns {null} */ () => null);
      let r = await read();
      // During installation the sidebar can reload before the new helper is installed.
      if (!this.pinsAt && r?.code !== 0) {
        await cx.sleep(2_000);
        r = await read();
      }
      this.loadingPins = false;
      // A write during discovery invalidates the result. Read again once.
      if (stamp !== shared("repo-start.pinsChanged")) return this.refreshPins(cx);
      this.pinStamp = stamp;
      this.pinsAt = Date.now();
      if (r?.code !== 0) return;
      this.pins = pinnedRepos(r.stdout, home());
      cx.notify();
    });
  }

  // Profiles are the same in every local folder. Only the popup parses them.
  // On a failed preload the popup retries and shows any error there.
  /** @param {Context} cx */
  preloadProfiles(cx) {
    if (this.loadingProfiles || freshProfiles(this.profileCache, Date.now())) return;
    this.loadingProfiles = true;
    cx.spawn(async () => {
      try {
        const r = await exec(`${home()}/.local/bin/workbench`, ["--list", "profiles"]);
        if (r.code === 0 && r.stdout.trim()) this.profileCache = { tsv: r.stdout, at: Date.now() };
      } catch {
        this.profileCache = null;
      } finally {
        this.loadingProfiles = false;
      }
    });
  }
}
