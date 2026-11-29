/**
 * The right-click menu on a commit.
 *
 * Sapling opens one on each commit. The rebase entries are in the menu and not in the commit
 * panel, so the reader sees the destination next to the commit that the rebase applies to.
 *
 * An item without `run` renders as a disabled row that explains itself. "Rebase — finish the
 * conflict first" tells the reader why the entry cannot be used, where a missing entry would
 * tell them nothing.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { classes } from "../classes";
import { FieldLabel } from "./Field";
import { Hairline } from "./Hairline";

export type MenuItem =
  | { separator: true }
  | { head: string }
  | { label: string; description?: string; run?: () => void };

/** Where the menu opened, or null while it is closed. */
export type MenuPosition = { x: number; y: number } | null;

export function ContextMenu({
  menu,
  items,
  onClose,
}: {
  menu: MenuPosition;
  items: MenuItem[];
  onClose: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState({ left: 0, top: 0 });

  /**
   * Places the menu inside the viewport. When the menu would overflow the right or bottom
   * edge, the effect moves it back until it fits. The effect measures the menu after it is
   * filled, because its size depends on the items.
   */
  useLayoutEffect(() => {
    if (!menu || !element.current) {
      return;
    }
    const { width, height } = element.current.getBoundingClientRect();
    setPlacement({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - height - 8)),
    });
  }, [menu]);

  /**
   * Closes the menu when the reader turns to anything else: a press outside the menu, a
   * scroll of the tree, a resize of the window, or the window losing focus.
   *
   * The press was missing at first. Every other menu on the platform closes when you click
   * outside it. A menu that closed only on an item or on Escape stayed on screen through a
   * whole sequence of clicks elsewhere, such as selecting rows or opening a diff, and still
   * showed the entries for the commit it was opened on.
   *
   * The listener takes `pointerdown` in the capture phase, so it runs before the row under
   * the pointer handles the click, and the menu is gone by the time that row's panel opens.
   * A right-click *starts* with a pointerdown too, which closes this menu before `Tree` opens
   * the next one. React applies the two state writes in one render, which leaves the new menu.
   */
  useLayoutEffect(() => {
    if (!menu) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!element.current?.contains(event.target as Node)) {
        onClose();
      }
    };
    const tree = document.getElementById("tree");
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    tree?.addEventListener("scroll", onClose);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
      tree?.removeEventListener("scroll", onClose);
    };
  }, [menu, onClose]);

  return (
    <div
      id="menu"
      ref={element}
      // `fixed`, with a z-index above the panels. The menu is placed at the pointer, which can
      // be anywhere, and it has to draw over whatever it was opened on.
      className={classes(
        "fixed z-20 min-w-60 rounded-card border border-edge bg-card p-1",
        "shadow-[0_4px_16px_rgba(0,0,0,0.4)]",
        // `open` carries no styling. The end-to-end suite waits on `#menu.open`.
        menu ? "open block" : "hidden"
      )}
      style={{ left: placement.left, top: placement.top }}
    >
      {(menu ? items : []).map((item, index) => {
        if ("separator" in item) {
          return <Hairline className="mx-0.5 my-1" key={index} />;
        }
        if ("head" in item) {
          // The head uses the items' horizontal padding, so its first letter is on the same
          // left edge as the labels under it. `contain-inline-size` stops a long subject from
          // widening the menu: the items set the width, and the head fills that width and
          // clips at its edge.
          return (
            <FieldLabel
              as="div"
              heading
              className="truncate px-2 py-1 contain-inline-size"
              key={index}
            >
              {item.head}
            </FieldLabel>
          );
        }
        return (
          <div
            key={index}
            // An item without `run` is an explanation and not an action, such as "Rebase —
            // finish the conflict first". It is dimmed and has no hover style.
            className={classes(
              "item rounded-sm px-2 py-1.5 whitespace-nowrap",
              item.run
                ? "cursor-pointer hover:bg-button-2"
                : "cursor-default text-muted"
            )}
            title={item.description}
            onClick={
              item.run
                ? () => {
                    onClose();
                    item.run!();
                  }
                : undefined
            }
          >
            {item.label}
          </div>
        );
      })}
    </div>
  );
}
