/**
 * The shell that the Config and Help drawers share.
 *
 * Both open under the top bar, above the tree, and neither takes a column. The reader consults
 * a drawer briefly and dismisses it, and taking width would reflow the graph that the reader
 * is comparing against. Only one drawer is open at a time. Both use the same strip of screen,
 * so a second open drawer would cover the first, and `DrawerName` exists to prevent that.
 */
import { classes } from "../classes";
import { Button } from "./Button";
import { FieldLabel } from "./Field";

export const DRAWERS = ["config", "help"] as const;
export type DrawerName = (typeof DRAWERS)[number];

export function Drawer({
  name,
  title,
  isOpen,
  onClose,
  children,
}: {
  name: DrawerName;
  title: string;
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    /*
      The drawer takes two thirds of the height and not a half. The legend covers six groups,
      and a shorter drawer hid the review glyphs below its own fold. Those were the rows that
      a reader opened it for. The drawer scrolls internally, so the tree always keeps the
      remaining third.
    */
    <div
      id={name}
      className={classes(
        "max-h-[66%] flex-none overflow-y-auto border-b border-b-edge bg-card px-4 py-3",
        isOpen ? "open block" : "hidden"
      )}
    >
      {/* The button is floated and not positioned, so the heading beside it keeps the full
          width, and a long heading wraps under the button instead of behind it. */}
      <Button
        size="small"
        className="float-right"
        id={`btn-${name}-close`}
        onClick={onClose}
      >
        Close
      </Button>
      <FieldLabel as="h3" heading className="mb-2 font-semibold">
        {title}
      </FieldLabel>
      {children}
    </div>
  );
}
