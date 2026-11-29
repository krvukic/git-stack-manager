/**
 * How tall a message box may be, and which stored height belongs to which box.
 *
 * Two boxes take a height, and each has its own key. The commit panel's **Description** is
 * where a reader reads and amends a message. The working copy's **Description** is where they
 * write the next commit's message. The boxes hold different text at different moments, so
 * with one shared height, resizing the reading box would resize the writing box.
 *
 * Neither key mentions a commit. The height is the reader's choice of how much message to
 * see, not a property of the commit they are looking at, so the height holds when they select
 * another commit. The commit panel is keyed on the sha and remounts on each selection, so the
 * box has to re-apply the stored height on mount.
 *
 * Each floor matches the box's `min-height` in its own markup, because the grip cannot drag a
 * box below that, and a stored value has to obey the same bound. The ceiling leaves 120px of
 * window, enough for the panel's heading above the box and its buttons below. So a height
 * stored on a tall monitor cannot hide the controls on a short one.
 */

export const DESCRIPTION_HEIGHT_KEY = "gsm.descriptionHeight";
export const COMMIT_BODY_HEIGHT_KEY = "gsm.commitBodyHeight";

/** The commit panel's description box: its starting height, and the floor that a fit stops at. */
export const DESCRIPTION_MIN_HEIGHT = 110;
/** The working copy's description box, which starts smaller: a draft body is often empty. */
export const COMMIT_BODY_MIN_HEIGHT = 64;
/** Window kept for whatever is above and below the box. */
export const MESSAGE_BOX_MARGIN = 120;

export function clampMessageHeight(
  height: number,
  minHeight: number,
  viewportHeight: number
): number {
  const ceiling = Math.max(minHeight, viewportHeight - MESSAGE_BOX_MARGIN);
  return Math.round(Math.max(minHeight, Math.min(ceiling, height)));
}
