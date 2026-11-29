/**
 * A branch pill and the badges beside it.
 *
 * These are the smallest reusable pieces in the UI, and the legend depends on that. The legend
 * renders `BranchPills` from synthetic branch details, so when a badge's colour, glyph, or
 * wording changes, the legend's sample changes with it.
 *
 * The pill and its badges are flat siblings and not nested in a wrapper. The end-to-end suite
 * reads that order to pair a branch with its own badges: a branch owns every badge between its
 * pill and the next pill, so a row with two branches is unambiguous. A wrapper per branch
 * would be tidier and would break that pairing.
 *
 * Every capsule here shares one shape: a 10px radius, `line-height: 1`, and `flex-none`. The
 * row's alignment depends on the line height. The row aligns its four font sizes on a shared
 * baseline. At any line height other than 1, a capsule's padding grows around the leading
 * instead of around its own text, which shifts that baseline by a pixel or two per size.
 */
import type { UIBranch } from "#ui/renderModel";
import { classes } from "../classes";
import {
  pullRequestBadge,
  stackBadge,
  stackStatusBadge,
  syncBadge,
} from "../model/badges.mjs";

/** The shape that every pill and badge shares. */
const CAPSULE = "flex-none rounded-capsule leading-none whitespace-nowrap";

export function Pill({
  label,
  variant = "plain",
}: {
  label: string;
  variant?: "plain" | "trunk";
}) {
  return (
    <span
      className={classes(
        // `pill` and `trunkpill` carry no styling. The end-to-end suite reads the tree
        // through them, so they stay.
        "pill",
        CAPSULE,
        "px-2 py-0.5 font-[monospace] text-(length:--text-pill)",
        variant === "trunk"
          ? "trunkpill bg-button text-button-fg"
          : "bg-pill text-pill-fg"
      )}
      // The whole name, for a pill that the character cap clipped. Every badge beside it already
      // carries a description, and a pill carries none, so its name is its description.
      title={label}
    >
      {label}
    </span>
  );
}

/**
 * How a branch compares to its remote, and its position in a stack on GitHub.
 *
 * Each variant is a light tint of its own colour and not a solid fill. A badge is next to a
 * branch pill that is already solid, and two solid capsules side by side look like two pills.
 * The percentages differ per colour because they are matched by eye against the editor's
 * background, not derived: red at 18% looks as strong as green at 22%.
 */
const BADGE_VARIANTS: Record<string, string> = {
  unpushed: "bg-mod/22 text-mod",
  ahead: "bg-accent/22 text-accent",
  diverged: "bg-err/20 text-err",
  // Grey, not red. A branch measured against trunk routinely moves both ways, and colouring
  // that like a rewritten push makes a reader search for lost work.
  trackstrunk: "bg-muted/26 text-muted",
  // Amber, like `unpushed`. The badge marks something to do, which is Pull, and not
  // something wrong.
  trunkbehind: "bg-mod/22 text-mod",
  gone: "bg-err/20 text-err",
  synced: "bg-add/18 text-add",
  stackpos: "bg-accent/16 font-[monospace] text-muted",
};

export function Badge({
  variant,
  label,
  description,
}: {
  variant: string;
  label: string;
  description: string;
}) {
  return (
    <span
      className={classes(
        "badge",
        CAPSULE,
        "px-1.75 py-0.5 text-badge font-semibold",
        BADGE_VARIANTS[variant]
      )}
      data-badge={variant}
      title={description}
    >
      {label}
    </span>
  );
}

/** Purple for merged, which no editor theme provides. See `--color-merged`. */
const PULL_REQUEST_VARIANTS: Record<string, string> = {
  open: "bg-add/20 text-add",
  draft: "bg-muted/26 text-muted",
  merged: "bg-merged/26 text-merged-fg",
  closed: "bg-err/18 text-err",
};

const CHECK_COLOURS: Record<string, string> = {
  success: "text-add",
  failure: "text-err",
  pending: "text-mod",
};

/**
 * The pull request badge: its number, then the continuous integration glyph, then the review
 * glyph. Two ticks mean that the tests pass and the pull request is approved.
 *
 * A click opens the pull request on GitHub. The handler stops the click from reaching the row,
 * which would otherwise select the commit as well as opening a browser.
 */
function PullRequestBadge({
  branch,
  onOpenUrl,
}: {
  branch: UIBranch;
  onOpenUrl: (url: string) => void;
}) {
  const badge = pullRequestBadge(branch.pullRequest, branch.mergedKeptReason);
  if (!badge) {
    return null;
  }
  return (
    <span
      className={classes(
        "prbadge",
        CAPSULE,
        "inline-flex cursor-pointer items-center gap-1 px-1.75 py-0.5",
        "font-[monospace] text-badge font-semibold",
        "hover:brightness-125",
        PULL_REQUEST_VARIANTS[badge.variant]
      )}
      data-pr-url={badge.url}
      // The state is an attribute and not a class. It used to be read from the class list as
      // "whatever is not `prbadge`", which held only while that list was hand-written. The
      // styling utilities are in that list now, so an attribute carries the state directly.
      data-pr-state={badge.variant}
      title={badge.description}
      onClick={event => {
        event.stopPropagation();
        if (badge.url) {
          onOpenUrl(badge.url);
        }
      }}
    >
      {/*
        A space before each glyph. The badge is `inline-flex` with its own gap, so the space is
        invisible on screen. But it separates the number from the glyphs in `textContent`,
        which both a reader copying the badge and the end-to-end suite read. Without the space
        the badge reads `#206✓✓` and not `#206 ✓ ✓`.
      */}
      {`#${badge.number}`}
      {badge.checks ? (
        <>
          {" "}
          <span
            className={classes("ci", CHECK_COLOURS[badge.checks.state])}
            data-ci-state={badge.checks.state}
          >
            {badge.checks.glyph}
          </span>
        </>
      ) : null}
      {badge.reviewGlyph ? (
        <>
          {" "}
          <span className="review opacity-90">{badge.reviewGlyph}</span>
        </>
      ) : null}
    </span>
  );
}

/** One branch: its pill, its stack position, how it compares to its remote, its pull request. */
export function BranchPills({
  branch,
  onOpenUrl,
}: {
  branch: UIBranch;
  onOpenUrl: (url: string) => void;
}) {
  // A branch in a stack shows no sync badge of its own. The stack's one status, on its top
  // row, reports what the counts could not: whether GitHub or this checkout moved.
  const sync = branch.stackStatus
    ? stackStatusBadge(branch.stackStatus)
    : syncBadge(branch.sync, branch.pullRequest, branch.tracksTrunk);
  const stack = stackBadge(branch.pullRequest);
  return (
    <>
      <Pill label={branch.name} />
      {stack ? <Badge {...stack} /> : null}
      {sync ? <Badge {...sync} /> : null}
      <PullRequestBadge branch={branch} onOpenUrl={onOpenUrl} />
    </>
  );
}

/** Marks the commit that HEAD is on. Solid accent, because it is the one row you are on. */
export function YouAreHere() {
  return (
    <span
      className={classes(
        "youarehere",
        CAPSULE,
        "bg-accent px-2 py-0.5 text-badge font-semibold text-white"
      )}
    >
      You are here
    </span>
  );
}
