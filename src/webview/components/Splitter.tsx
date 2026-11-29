/**
 * The divider between the tree and the commit panel.
 *
 * `useWidthDrag` handles the drag itself, and the changes overlay's edges share it. The panel
 * is on the right, so a drag to the left widens it one pixel per pixel. That is a gain of 1,
 * against the overlay's 2.
 */
import { useCallback, useRef } from "react";
import { classes } from "../classes";
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_KEYBOARD_STEP,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from "../model/sidebarWidth.mjs";
import { useWidthDrag } from "../state/useWidthDrag";

export function Splitter({
  isOpen,
  width,
  onResize,
}: {
  isOpen: boolean;
  /** The width actually applied. A narrow window can keep it below the requested width. */
  width: number;
  onResize: (width: number, persist: boolean) => void;
}) {
  const splitter = useRef<HTMLDivElement>(null);
  const clamp = useCallback(
    (reached: number) => clampSidebarWidth(reached, window.innerWidth),
    []
  );

  const onPointerDown = useWidthDrag({
    handle: splitter,
    gain: 1,
    widthAtPress: () => width,
    clamp,
    onResize,
  });

  /**
   * Handles the arrows and Home on the focused separator. This is the WAI-ARIA window splitter
   * pattern, and the only way to resize without a pointer. The keys are handled here and not
   * in the global keydown handler, so the tree's own arrow navigation is unaffected. This
   * handler stops the event before the global handler receives it, and only while the
   * separator itself has focus.
   *
   * Page Up/Down and Enter-to-collapse are left out. Escape already closes the panel, and a
   * second collapse gesture would need a restore gesture to match.
   */
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step =
      event.key === "ArrowLeft"
        ? SIDEBAR_KEYBOARD_STEP
        : event.key === "ArrowRight"
          ? -SIDEBAR_KEYBOARD_STEP
          : null;
    if (step === null && event.key !== "Home") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    // The step starts from the applied width and not the requested width. A key press in a
    // narrow window then moves by one step, and does not first jump back to a width that this
    // window already refused.
    onResize(step === null ? SIDEBAR_DEFAULT_WIDTH : width + step, true);
  };

  return (
    <div
      id="splitter"
      ref={splitter}
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      aria-label="Resize the commit panel"
      aria-valuenow={width}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      title="Drag to resize. Focused: ← → nudge, Home restores the default width."
      /*
       * The divider IS the drag target, so it draws the hairline that the panel's own border
       * used to draw. Keeping both would paint two lines 7px apart, which would look like a
       * rendering fault. The strip is 7px wide so that the pointer can find it. The line inside
       * it, drawn by `before`, stays 1px until the pointer hovers the strip.
       *
       * Hover takes the focus colour and thickens the line. It does not follow the button or
       * the row, because neither hover style works here. `brightness(1.15)` turns #3c3f45 into
       * #454951, which nobody can see on one pixel, and a card-coloured background on a 7px
       * strip is equally invisible against the editor's own background.
       */
      className={classes(
        "relative w-1.75 flex-none cursor-col-resize",
        "before:absolute before:inset-x-0.75 before:inset-y-0 before:bg-edge before:content-['']",
        "hover:before:inset-x-0.5 hover:before:bg-accent",
        "[&.dragging]:before:inset-x-0.5 [&.dragging]:before:bg-accent",
        "focus-visible:outline focus-visible:-outline-offset-1 focus-visible:outline-accent",
        isOpen ? "block" : "hidden"
      )}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}
