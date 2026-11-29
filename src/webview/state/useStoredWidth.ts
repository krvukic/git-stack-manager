/**
 * A width that someone chose: kept across loads, and re-fitted to the window it is drawn in.
 *
 * The commit panel and the changes overlay each take a width, and both need the same
 * three-part shape, so the shape is a hook and not state in each component.
 *
 * The requested width and the applied width are separate values. In a window too narrow to
 * hold the chosen width, the hook clamps the applied width and keeps the requested one. So
 * widening the window restores the reader's choice, and the panel does not stay at whatever
 * the smallest window allowed. Storing the clamped width would make every narrow moment
 * permanent.
 *
 * The clamp runs on every render and not in an effect, so a window resize never paints a
 * width that this window cannot hold.
 */
import { useCallback, useEffect, useState } from "react";

export function useStoredWidth({
  initial,
  clamp,
  store,
}: {
  /** The stored width, or a default. Read once, so a later write cannot disturb the drag. */
  initial: () => number;
  clamp: (width: number, viewportWidth: number) => number;
  store: (width: number) => void;
}): {
  /** The width to draw. A narrow window can hold it below the requested width. */
  width: number;
  /** The window's width, for a handle that reports the bounds that it works within. */
  viewportWidth: number;
  onResize: (width: number, persist: boolean) => void;
} {
  const [requestedWidth, setRequestedWidth] = useState(initial);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onWindowResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onWindowResize);
    return () => window.removeEventListener("resize", onWindowResize);
  }, []);

  const onResize = useCallback(
    (width: number, persist: boolean) => {
      setRequestedWidth(width);
      // Store only on release, not on each move, or a drag would write to storage on every
      // frame. Read `window.innerWidth` and not the state above, because a persist can
      // arrive in the same tick as a resize, when the state is a render behind.
      if (persist) {
        store(clamp(width, window.innerWidth));
      }
    },
    [clamp, store]
  );

  return {
    width: clamp(requestedWidth, viewportWidth),
    viewportWidth,
    onResize,
  };
}
