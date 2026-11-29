/**
 * A message box's height, kept across loads while the box keeps the browser's resize grip.
 *
 * The browser's own grip already resizes a textarea, and does it better than a custom handle
 * would. Readers already know the gesture, and the commit panel's double-click-to-fit works
 * through the same inline height. So this hook does not replace the grip. It returns the
 * stored height for React to render, and reads back the height that the grip leaves.
 *
 * The hook uses a `ResizeObserver` and not a drag handler, because the grip raises no event
 * that a listener can subscribe to. The observer also catches the double-click fit, which a
 * handler on the grip would have missed.
 *
 * The hook reads the stored height once per mount and never renders from it again. After a
 * drag, the element's own inline height is already what the reader sees, so setting the same
 * number through state would cost a render and change nothing.
 *
 * The write is debounced. A grip drag resizes the box on every frame, and `localStorage` is
 * synchronous, so a write per frame would put a disk-backed write inside the drag.
 */
import { useEffect, useMemo, type RefObject } from "react";
import { clampMessageHeight } from "../model/messageHeight.mjs";
import { readStoredMessageHeight, storeMessageHeight } from "../storage";

/**
 * Long enough to outlast a drag's frames, and short enough that a quick reload after a drag
 * still finds the height stored.
 */
const PERSIST_DELAY = 200;

/**
 * The last height that each box was observed at, which a remount reads before storage.
 *
 * The debounce alone loses a drag that the reader follows at once with a click. React renders
 * the replacement panel before it runs the old panel's cleanup. So a commit selected within
 * the delay reads the key while the write is still pending, and restores the old value. The
 * box returns to 110px, which is the whole bug that this hook exists to fix. Updating this
 * map costs nothing, so the hook updates it on every observation, and the debounce guards
 * `localStorage` alone.
 */
const latestHeights = new Map<string, number>();

/** The height to render the box at, or undefined where the reader has never resized it. */
export function useStoredHeight(
  box: RefObject<HTMLTextAreaElement | null>,
  key: string,
  minHeight: number
): number | undefined {
  const stored = useMemo(() => {
    const height = latestHeights.get(key) ?? readStoredMessageHeight(key);
    return height === null
      ? undefined
      : clampMessageHeight(height, minHeight, window.innerHeight);
  }, [key, minHeight]);

  useEffect(() => {
    const element = box.current;
    if (!element) {
      return;
    }
    // What storage holds, so an observation that changes nothing writes nothing. That
    // includes the observation that the browser delivers as soon as the box is observed.
    let written = stored;

    let pending: number | undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (pending !== undefined && pending !== written) {
        written = pending;
        storeMessageHeight(key, pending);
      }
      pending = undefined;
    };

    const observer = new ResizeObserver(() => {
      const height = element.offsetHeight;
      // Zero means the box is hidden. The working copy's commit form is hidden until
      // someone opens it, and it stays mounted so that closing it keeps a half-typed draft.
      // Storing that zero would restore a collapsed box.
      if (!height) {
        return;
      }
      const next = clampMessageHeight(height, minHeight, window.innerHeight);
      // The floor is also the starting height, so a box that nobody has dragged stores
      // nothing. Writing the floor would fix today's default in storage, and that stored
      // value would override a later default.
      if (next === written || (written === undefined && next === minHeight)) {
        return;
      }
      latestHeights.set(key, next);
      pending = next;
      timer ??= setTimeout(flush, PERSIST_DELAY);
    });
    observer.observe(element);

    return () => {
      observer.disconnect();
      if (timer !== null) {
        clearTimeout(timer);
      }
      // A drag can end with the panel closing, because Escape releases the pointer and
      // dismisses the selection. So the last size is written here and not dropped with the
      // timer.
      flush();
    };
  }, [box, key, minHeight, stored]);

  return stored;
}
