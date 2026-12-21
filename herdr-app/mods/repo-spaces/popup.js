import { checking, settings } from "herdr";

export const START_SIZE = { width: 420, height: 440 };

// Overlay dimensions are in logical px. Leave 8 px at each window edge.
/** @param {number} [preferredWidth] @param {number} [preferredHeight] */
export function popupSize(preferredWidth = Infinity, preferredHeight = Infinity) {
  const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
  return {
    width: Math.min(preferredWidth, Math.max(0, width / zoom - 16)),
    height: Math.min(preferredHeight, Math.max(0, height / zoom - 16)),
  };
}

// Herdr keeps the opening frame when the window grows.
/** @param {{width: number, height: number}} [opening] */
export function overlaySize(opening = { width: 560, height: 600 }) {
  return checking() ? opening : popupSize(opening.width, opening.height);
}
