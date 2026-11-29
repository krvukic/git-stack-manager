/**
 * Shows a described element's text on hover, in an element of our own.
 *
 * The browser's `title` popup did this before, badly. It waits about a second, cannot be
 * styled, and is drawn outside the page. It is also invisible to any test, so none of the
 * descriptions could be asserted, and that is the reason this component exists.
 *
 * The tooltip listens on the document and is not driven by props. Every described control
 * would otherwise need to route its hover through here, and the components that need the
 * tooltip most are the deepest ones, such as a file row's icon buttons or a badge inside a
 * pill group. One listener at the root covers all of them. The text comes from `data-tip`
 * when present and from `title` otherwise, so a component may use either. The first hover
 * moves `title` onto `data-tip`, which suppresses the native popup.
 *
 * The move happens on `mouseover` itself, before the delay. A browser reads `title` for its
 * own popup while it handles a mouse move. A `title` that is still present when the handlers
 * return can raise that popup over a resting pointer, however soon afterwards it is removed.
 */
import { useEffect, useRef, useState } from "react";
import { classes } from "../classes";

/** A delay, so moving the pointer across a row of buttons does not flash a tooltip for each. */
const TIP_DELAY = 350;

type Placement = { top: number; left: number };

/**
 * The nearest described element at or above `node`, with every `title` on the way up moved to
 * `data-tip`.
 *
 * Every ancestor, not only the nearest: a browser that finds no `title` on the hovered element
 * raises its popup for the next ancestor that has one.
 */
function describedAncestor(node: EventTarget | null): HTMLElement | null {
  let described: HTMLElement | null = null;
  for (
    let element = node as HTMLElement | null;
    element && element !== document.body;
    element = element.parentElement
  ) {
    if (!element.dataset) {
      continue;
    }
    // A `title` that React set again after a change replaces the copy made from the old one.
    if (element.title) {
      element.dataset.tip = element.title;
      element.removeAttribute("title");
    }
    if (!described && element.dataset.tip) {
      described = element;
    }
  }
  return described;
}

export function Tooltip() {
  const [text, setText] = useState<string | null>(null);
  const [placement, setPlacement] = useState<Placement>({ top: 0, left: 0 });
  const tip = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const hide = () => {
      clearTimeout(timer.current);
      target.current = null;
      setText(null);
    };

    const show = (element: HTMLElement) => {
      target.current = element;
      setText(element.dataset.tip ?? null);
    };

    const onMouseOver = (event: MouseEvent) => {
      const element = describedAncestor(event.target);
      if (!element || element === target.current) {
        return;
      }
      hide();
      target.current = element;
      timer.current = setTimeout(() => {
        if (target.current === element) {
          show(element);
        }
      }, TIP_DELAY);
    };

    const onMouseOut = (event: MouseEvent) => {
      if (
        target.current &&
        !target.current.contains(event.relatedTarget as Node | null)
      ) {
        hide();
      }
    };

    // Keyboard users get the same text, because focus is their hover. The tooltip shows at
    // once, because a keyboard has no equivalent of moving the pointer past a control.
    const onFocusIn = (event: FocusEvent) => {
      const element = describedAncestor(event.target);
      if (element) {
        show(element);
      }
    };

    // A tooltip that stays over a dialog that opened, or after the control it described is
    // gone, is worse than none.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        hide();
      }
    };

    document.addEventListener("mouseover", onMouseOver);
    document.addEventListener("mouseout", onMouseOut);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", hide);
    // Any mouse button, in the capture phase. A right-click raises no `click`, and the menu it
    // opens must not appear under a tooltip, or under one whose delay was still running.
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("contextmenu", hide, true);
    document.addEventListener("click", hide);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener("mouseover", onMouseOver);
      document.removeEventListener("mouseout", onMouseOut);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("contextmenu", hide, true);
      document.removeEventListener("click", hide);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  /**
   * Measures the tooltip after it is shown and filled, because both affect its size. Places it
   * below the element, or above the element when it would leave the viewport, and moves it
   * left when it would overflow the right edge. A tooltip half off screen explains nothing.
   */
  useEffect(() => {
    if (text === null || !tip.current || !target.current) {
      return;
    }
    const box = target.current.getBoundingClientRect();
    const tipBox = tip.current.getBoundingClientRect();
    const below = box.bottom + 6;
    const top =
      below + tipBox.height > window.innerHeight - 4
        ? box.top - tipBox.height - 6
        : below;
    setPlacement({
      top: Math.max(4, top),
      left: Math.max(
        4,
        Math.min(box.left, window.innerWidth - tipBox.width - 4)
      ),
    });
  }, [text]);

  return (
    <div
      id="tip"
      role="tooltip"
      ref={tip}
      // Above every panel and overlay, because it describes controls inside them.
      // `pointer-events-none` stops it from ever intercepting the click that follows the hover.
      className={classes(
        "pointer-events-none fixed z-40 max-w-85 rounded-sm border border-edge bg-card px-2 py-1.25",
        "text-meta/tip text-fg shadow-[0_4px_14px_rgba(0,0,0,0.45)]",
        text === null ? "hidden" : "open block"
      )}
      style={{ top: placement.top, left: placement.left }}
    >
      {text}
    </div>
  );
}
