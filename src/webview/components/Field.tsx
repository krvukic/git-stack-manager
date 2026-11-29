/**
 * The text inputs, their labels, and the uppercase heading those labels share with the
 * drawers, the Activity panel, the absorb preview, and the context menu.
 *
 * Three panels write a commit message: the working copy's commit form, the commit panel's
 * editor, and the split panel's two subjects. Each had its own copy of the same box, and
 * these components are that box.
 *
 * The multi-line inputs use `font-[monospace]` and the single-line inputs do not, on purpose.
 * A subject is prose read at a glance. A body is wrapped at 72 columns by convention, and a
 * proportional font makes that column impossible to judge.
 */
import { classes } from "../classes";

/**
 * A field's label. Plain by default. `heading` is the uppercase form with wide letter spacing.
 *
 * The two forms are different on purpose, and neither is an override of the other. The commit
 * panel's labels are section headings, such as *MESSAGE* and *FILES CHANGED*. They are
 * uppercase with wide letter spacing, so they read as the panel's structure and not as its
 * content. The commit form's labels are inline in a compact block where uppercase would be too
 * loud, and they were never styled that way.
 *
 * The uppercase form is not only a form label. A drawer's title, a menu's section head, and the
 * absorb preview's caption use the same heading, and `as` exists for them. Margin and weight
 * vary per place and come through `className`. The heading itself carries neither, so a caption
 * placed close to its list stays close.
 */
export function FieldLabel({
  as: Tag = "label",
  children,
  className,
  heading = false,
}: {
  as?: "label" | "div" | "span" | "h3";
  children: React.ReactNode;
  className?: string;
  heading?: boolean;
}) {
  return (
    <Tag
      className={classes(
        "text-meta text-muted",
        heading && "tracking-caps uppercase",
        // A label is inline, so the vertical margin that the commit panel gives its headings
        // would have no effect. The other elements here are already block-level.
        heading && Tag === "label" && "block",
        className
      )}
    >
      {children}
    </Tag>
  );
}

const FIELD_BOX =
  "w-full rounded-sm border bg-input text-input-fg font-[inherit]";

export function TextInput({
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={classes(FIELD_BOX, "border-input-edge px-2 py-1.5", className)}
      {...rest}
    />
  );
}

/**
 * The box takes `resize-y` and a minimum height, not a fixed height. The grip has a real use
 * here, because a double-click on the commit panel's description fits the box to its text, and
 * a fixed height would conflict with it.
 *
 * A remembered height arrives as an inline `style.height`, which the grip then overwrites.
 * The two do not conflict, because React rewrites that property only when the value it
 * rendered changes, and `useStoredHeight` deliberately never re-renders one.
 */
export function TextArea({
  className,
  ref,
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** The commit panel measures its own box to fit the text. See its resize grip. */
  ref?: React.Ref<HTMLTextAreaElement>;
}) {
  return (
    <textarea
      ref={ref}
      className={classes(
        FIELD_BOX,
        "resize-y border-input-edge px-2 py-1.5 font-[monospace]",
        className
      )}
      {...rest}
    />
  );
}

/**
 * The centred, dimmed message that a panel shows when it has no content.
 *
 * Two places show it: the tree with no local branches, and the first load before a model
 * arrives. Both carry `id="empty"`, which the end-to-end suite reads. They were byte-identical
 * copies, so only one could ever render without putting a duplicate id in the document.
 */
export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div id="empty" className="p-7.5 text-center text-muted">
      {children}
    </div>
  );
}
