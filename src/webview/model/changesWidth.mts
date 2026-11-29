/**
 * How wide the changes overlay may be.
 *
 * The default is the width that the overlay had when its width was fixed: 76% of the window,
 * which a 12% inset on each side leaves. So a reader who never drags an edge sees no change.
 *
 * The floor is the narrowest width at which a diff is still readable. The grid's fixed
 * columns take 98px before any code is drawn: two 42px line-number gutters and the 14px
 * `+`/`−` column. With the overlay's own padding, a 520px overlay holds about 50 monospace
 * columns at the default type size. A diff narrower than its own lines wraps more than it
 * shows.
 *
 * The ceiling keeps 48px of tree visible on each side, so the overlay never fills the window.
 * That margin is the whole reason for the inset. The tree behind the overlay shows the reader
 * that the overlay is a step in a flow and not a new place.
 *
 * Widths are stored in pixels and not as a share of the window, the same as the commit
 * panel's width. A share restores as a different reading column on every monitor, and the
 * reader chose the column, not the proportion.
 */

export const CHANGES_WIDTH_KEY = "gsm.changesWidth";
export const CHANGES_MIN_WIDTH = 520;
/** Window left visible on each side, so the overlay stays an overlay. */
export const CHANGES_SIDE_MARGIN = 48;
/** The share of the window that the overlay takes until the reader drags an edge. */
const CHANGES_DEFAULT_SHARE = 0.76;
/**
 * Pixels that one arrow press adds to the width. The step is twice the splitter's, because
 * the overlay grows from its centre, so each edge still moves the splitter's 16.
 */
export const CHANGES_KEYBOARD_STEP = 32;

/**
 * The widest overlay that this window allows. On a window so narrow that the ceiling falls
 * under the floor, the floor wins, because a diff too narrow to read is worse than one that
 * reaches the window's edge.
 */
export function maxChangesWidth(viewportWidth: number): number {
  return Math.max(CHANGES_MIN_WIDTH, viewportWidth - 2 * CHANGES_SIDE_MARGIN);
}

/** Fit `width` to the bounds, narrowing the ceiling on a window too small to honour it. */
export function clampChangesWidth(
  width: number,
  viewportWidth: number
): number {
  return Math.round(
    Math.max(CHANGES_MIN_WIDTH, Math.min(maxChangesWidth(viewportWidth), width))
  );
}

/** The width before anyone resizes it, and what `Home` on a focused edge restores. */
export function defaultChangesWidth(viewportWidth: number): number {
  return clampChangesWidth(
    Math.round(viewportWidth * CHANGES_DEFAULT_SHARE),
    viewportWidth
  );
}
