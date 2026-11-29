/**
 * A button.
 *
 * The stylesheet used to style every button in the app through a bare `button { … }` rule.
 * So the previous version had four separate places that overrode padding and font size back
 * down for the buttons inside rows. With the base as a component, a caller chooses a variant
 * instead of undoing one.
 *
 * `secondary` is the default because most buttons here are secondary. The primary colour marks
 * the one action that a panel is *for*, and a panel with two primary buttons marks neither.
 * The commit panel is the exception: every button there is primary, so that each action is
 * easy to find.
 */
import { classes } from "../classes";

export type ButtonVariant = "primary" | "secondary";
/**
 * `small` is the size for a button inside a row, such as the working-copy actions, a drawer's
 * Close, or a message's Copy. A full-size button there would be larger than the text beside it.
 *
 * There was a third size, `compact`, which differed from `small` only in being 10px wide rather
 * than 8px. Collapsing the app's two spacing steps onto one made the two sizes identical, which
 * showed that the distinction had served no purpose.
 */
export type ButtonSize = "normal" | "small";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-button text-button-fg",
  secondary: "bg-button-2 text-button-2-fg",
};

/**
 * Every size states its line height, and the layout depends on that.
 *
 * Tailwind's own named sizes bundle a line height: `text-xs` is 12px of font *and* 16px of
 * leading. A bare `text-xs` here makes every button a pixel shorter, and the whole bar shrinks
 * with it. The project's `--text-*` tokens deliberately have no paired line height for that
 * reason, so `/auto` asks for the line height that the browser would have used. A modifier is
 * enough, so the utility itself is allowed.
 */
const SIZES: Record<ButtonSize, string> = {
  normal: "px-2 py-1 text-body/auto",
  small: "px-2 py-0.5 text-meta/auto",
};

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

export function Button({
  variant = "secondary",
  size = "normal",
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={classes(
        // `whitespace-nowrap` applies to every button, not only the top bar's. A label that
        // wraps doubles its row's height, and that looks like a rendering fault, not like a
        // narrow window.
        "cursor-pointer rounded-sm font-[inherit] whitespace-nowrap",
        // Hover changes the brightness instead of using a second colour per state, so a
        // variant needs one token and hover stays correct against any editor theme.
        "not-disabled:hover:brightness-115",
        "disabled:cursor-default disabled:opacity-45",
        // The focus ring is the keyboard's equivalent of the hover brightness above, which a
        // keyboard cannot trigger. About twenty buttons, including the whole top bar and every
        // panel action, had no focus indicator at all, so tabbing through them showed nothing.
        // `IconButton` and the splitter already draw this ring, so focus looks the same across
        // the app.
        "focus-visible:outline focus-visible:outline-accent",
        VARIANTS[variant],
        SIZES[size],
        className
      )}
      {...rest}
    />
  );
}

/**
 * How an icon button's hover colour describes its action. `quiet` is for every opener: a diff,
 * a file, a drawer. `danger` marks the button that destroys something, so *discard* turns the
 * deletion colour under the pointer, where the openers turn a neutral colour.
 */
export type IconTone = "quiet" | "danger";

const ICON_TONES: Record<IconTone, string> = {
  quiet: "text-muted hover:bg-button-2 hover:text-fg",
  danger: "text-muted hover:bg-del/18 hover:text-del",
};

/**
 * `large` is for a row whose icons are its only controls, where a reader aims at them rather than
 * moving past them. The sizes have a table of their own instead of a class added on top, because
 * two height utilities on one element leave the winner to stylesheet order.
 */
export type IconSize = "small" | "large";

const ICON_SIZES: Record<IconSize, string> = {
  small: "h-4.5 w-5 text-meta/none",
  large: "h-5 w-5.5 text-title/none",
};

export type IconButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: IconTone;
  size?: IconSize;
  /**
   * Keeps the glyph on screen while the row is not hovered. Off by default, because a row with
   * three openers would otherwise show three distracting glyphs per file. Set it for an action
   * that a reader should find without hovering.
   */
  alwaysVisible?: boolean;
};

/**
 * A square button with one glyph, for an action inside a row.
 *
 * The button is hidden until the row is hovered or the button has focus, unless `alwaysVisible`
 * is set. It hides through `visibility` and not `display`, so the row's width does not change
 * when the button appears. A path that reflowed under the pointer would move while the reader
 * aimed at it. Showing the button on focus makes it reachable by keyboard, which has no hover.
 */
export function IconButton({
  tone = "quiet",
  size = "small",
  alwaysVisible = false,
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      className={classes(
        // `iconbtn` carries no styling, because the utilities below do that. The end-to-end
        // suite selects these buttons by it, and a class that the tests name is part of the
        // contract.
        "iconbtn",
        "flex-none cursor-pointer rounded-sm bg-transparent p-0",
        ICON_SIZES[size],
        !alwaysVisible &&
          "invisible group-hover/file:visible focus-visible:visible",
        ICON_TONES[tone],
        "focus-visible:outline focus-visible:outline-accent",
        className
      )}
      {...rest}
    />
  );
}

/**
 * A row of buttons.
 *
 * The row wraps, because it can hold more buttons than fit a narrow panel, and a second line is
 * better there than a horizontal scrollbar.
 *
 * The row has no margin of its own. It had `mt-2`, and three of the eight callers then worked
 * against it: two cancelled it through a `[&>.btnrow]:mt-0!` descendant selector on a wrapper,
 * and one overrode it with `mt-1.5!`. Four `!important` markers existed to undo one default.
 * Each was necessary for a reason that no reader of the call site could see: the caller's own
 * utility would otherwise lose to this one on emission order. Spacing belongs to the element
 * that stacks the rows.
 */
export function ButtonRow({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={classes("flex flex-wrap gap-2", className)}>{children}</div>
  );
}
