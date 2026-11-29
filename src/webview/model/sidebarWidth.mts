/**
 * How wide the commit panel may be.
 *
 * Both bounds come from measuring the panel's own contents at 1px steps, not from taste.
 *
 * The floor keeps every row of action buttons on one line. The widest set is "Amend message /
 * Amend working changes", shown for a HEAD commit with a dirty working copy. It needs 306px,
 * so 340 fits it whole, with room for a longer label.
 *
 * The ceiling is where the tree starts to cut its subjects. A subject gets an ellipsis only
 * once the tree drops under about 760px, so the 1400px reference viewport allows 640 before
 * any subject is cut. Past 780, the worst row shows barely half its subject. 640 also gives
 * the description editor 81 monospace columns, well past git's 72-column body convention, so
 * a width above 640 would not help the panel either.
 *
 * The viewport clamp is separate and tighter, because both numbers above assume a wide
 * window. The fixed parts of a row are the rail gutter, branch pill, badges, sha, and
 * You-are-here. They measure 422px in the demo repository, so the tree keeps 440px and the
 * panel takes whatever remains.
 */

export const SIDEBAR_DEFAULT_WIDTH = 380;
export const SIDEBAR_MIN_WIDTH = 340;
export const SIDEBAR_MAX_WIDTH = 640;
export const TREE_MIN_WIDTH = 440;
export const SIDEBAR_WIDTH_KEY = "gsm.sidebarWidth";
export const SIDEBAR_KEYBOARD_STEP = 16;

/**
 * Fit `width` to the bounds, narrowing the ceiling on a window too small to honour it.
 * Without the viewport term, a restored width could leave the tree at zero, and so could a
 * window that someone dragged narrow during a session.
 */
export function clampSidebarWidth(
  width: number,
  viewportWidth: number
): number {
  const ceiling = Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, viewportWidth - TREE_MIN_WIDTH)
  );
  return Math.round(Math.max(SIDEBAR_MIN_WIDTH, Math.min(ceiling, width)));
}
