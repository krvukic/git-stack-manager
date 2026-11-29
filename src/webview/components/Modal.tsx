/**
 * The inset panel that a flow opens for one of its steps: the split chooser and the changes
 * viewer.
 *
 * The panel is inset from every edge and not full-screen, so the tree behind it stays partly
 * visible. That shows the reader that the panel is a step in a flow and not a new place. The
 * drawers are the contrast: the reader consults them *beside* the tree, so they dock instead of
 * covering it.
 */
import { classes } from "../classes";

export function Modal({
  id,
  hidden = false,
  width,
  className,
  children,
}: {
  id: string;
  /**
   * Rendered but hidden, for a panel that the end-to-end suite waits on by class.
   * `#changes.open` is that assertion. The element has to exist before it opens, so the changes
   * viewer stays mounted and toggles instead of unmounting.
   */
  hidden?: boolean;
  /**
   * A width that the reader set, for a panel whose edges can be dragged. Such a panel is centred
   * on the window instead of inset from both sides, because a width and two insets cannot all
   * hold at once. Without a width, the symmetric inset applies. The split chooser uses that,
   * because it has no edges to drag.
   */
  width?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      id={id}
      className={classes(
        "fixed inset-y-[8%] z-30 flex-col rounded-shell border border-edge bg-bg shadow-[0_8px_32px_rgba(0,0,0,0.5)]",
        width === undefined ? "inset-x-[12%]" : "left-1/2 -translate-x-1/2",
        hidden ? "hidden" : "open flex",
        className
      )}
      style={width === undefined ? undefined : { width }}
    >
      {children}
    </div>
  );
}
