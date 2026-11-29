/**
 * The drag of a vertical edge that sets a width, shared by the commit panel's divider and
 * the changes overlay's own edges.
 *
 * The handler captures the pointer. The pointer leaves the few pixels of the handle within
 * the first frame, and capture keeps the drag going without document-level listeners that
 * outlive it. Capture also delivers the release wherever it happens, including outside the
 * window, so no drag is left stuck.
 *
 * The move handler reads nothing from layout. The handler records the pointer position and
 * the width at the press, and each move adds the travel since the press to that width. So a
 * move at refresh rate costs one multiply, one clamp, and one state write. Measuring the
 * element on each move would force a synchronous layout on every frame.
 *
 * `gain` is width pixels per pixel of *leftward* travel, which lets one handler serve three
 * edges. The divider is left of a panel that grows as the pointer goes left, so its gain is
 * 1. The overlay grows from its centre, so a drag on one edge moves the near edge and the far
 * edge at once. The gain is 2 for its left edge and −2 for its right edge, where rightward
 * travel grows the overlay.
 */
import { useCallback, type RefObject } from "react";

export function useWidthDrag({
  handle,
  gain,
  widthAtPress,
  clamp,
  onResize,
}: {
  handle: RefObject<HTMLElement | null>;
  gain: number;
  /** Read at the press and not closed over, so two drags in a row both start correctly. */
  widthAtPress: () => number;
  clamp: (width: number) => number;
  onResize: (width: number, persist: boolean) => void;
}) {
  return useCallback(
    (event: React.PointerEvent) => {
      // Ignore the middle and right buttons: only a primary press is a drag.
      if (event.button !== 0 || !handle.current) {
        return;
      }
      const startX = event.clientX;
      const startWidth = widthAtPress();
      const element = handle.current;
      element.setPointerCapture(event.pointerId);
      element.classList.add("dragging");
      document.body.classList.add("resizing");
      // Suppress the browser's own text-selection drag. `user-select: none` only prevents
      // the selection from extending, and a press still collapses the caret. `preventDefault`
      // also suppresses the focus that the press would have given, so take focus explicitly:
      // the arrow keys should move the edge straight after a drag.
      event.preventDefault();
      element.focus();

      // The width that the drag has reached, so the release can persist it. State would
      // give the width from before this drag, because these handlers close over the render
      // that started the drag.
      let reached = startWidth;

      // A wrong sign here is the classic bug, so the suite asserts a measured width in both
      // directions, and not only that the width changed.
      const onMove = (moveEvent: PointerEvent) => {
        reached = startWidth + gain * (startX - moveEvent.clientX);
        onResize(reached, false);
      };
      const onEnd = () => {
        element.removeEventListener("pointermove", onMove);
        element.removeEventListener("pointerup", onEnd);
        element.removeEventListener("pointercancel", onEnd);
        element.classList.remove("dragging");
        document.body.classList.remove("resizing");
        // Store the clamped width, not the width that the pointer travelled to. A drag 400px
        // beyond the ceiling should not restore later as an impossible width.
        onResize(clamp(reached), true);
      };
      element.addEventListener("pointermove", onMove);
      element.addEventListener("pointerup", onEnd);
      element.addEventListener("pointercancel", onEnd);
    },
    [clamp, gain, handle, onResize, widthAtPress]
  );
}
