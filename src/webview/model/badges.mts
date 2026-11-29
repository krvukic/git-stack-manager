/**
 * What a branch pill's badges say.
 *
 * A branch pill shows two independent facts beside it: how the branch compares to its remote
 * (local-only, ahead, diverged, tracking trunk), and the state of its pull request. The ref
 * read already holds the sync state. The pull request state arrives later, so a row can draw
 * with the sync badge and gain the pull request badge on the next paint.
 *
 * These functions return descriptions and not markup. So the legend and the tree can draw
 * the same badge in two different ways, and neither duplicates the wording.
 */
import type { BranchSync } from "#git/snapshot";
import type { PullRequestStatus } from "#github/pullRequests";
import type { UIStackStatus } from "#ui/renderModel";

export type SyncBadge = {
  /** Which wash `Badge` in `Pills.tsx` paints it with. */
  variant:
    "unpushed" | "ahead" | "diverged" | "trackstrunk" | "gone" | "synced";
  label: string;
  description: string;
};

/**
 * Describe how a branch compares to its remote, or return null when there is nothing worth
 * saying, so the common case adds no visual noise.
 *
 * Every label that carries a count also names the ref that the count was taken against. The
 * counts mean nothing without the ref: `1↑32↓` on an unpushed branch looks like lost work
 * until you see that the other side is origin/main. Only the badges without a count leave
 * the ref out, because their descriptions already name the upstream and the pill has no
 * spare room.
 *
 * `tracksTrunk` comes from the render model and is not derived here, because it needs the
 * trunk ref and the branch that trunk resolves to. See `UIBranch`.
 */
export function syncBadge(
  sync: BranchSync | null,
  pullRequest: PullRequestStatus | null,
  tracksTrunk = false
): SyncBadge | null {
  if (!sync) {
    return null;
  }
  if (!sync.upstream) {
    // A missing upstream only means no local tracking ref. Sapling and `gh stack` push
    // under a server-side branch of their own, so a pull request is the stronger
    // evidence. "not submitted" beside a merged #26403 is simply wrong.
    if (pullRequest) {
      return {
        variant: "unpushed",
        label: "no local upstream",
        description:
          `This branch tracks nothing locally, but pull request #${pullRequest.number} ` +
          "carries its commit. Sapling and gh stack push under their own branch name.",
      };
    }
    return {
      variant: "unpushed",
      label: "not submitted",
      description: "This branch has never been pushed.",
    };
  }
  if (sync.gone) {
    return {
      variant: "gone",
      label: "upstream gone",
      description:
        `The remote branch ${sync.upstream} no longer exists — it was probably ` +
        "merged and deleted.",
    };
  }
  /*
   * `syncBadge` checks for a branch that tracks trunk before every count below. Such a
   * branch is ahead and behind at once, but that is not an error state: nothing was
   * rewritten, and usually nothing was even pushed. The check comes before `diverged`,
   * because the branch has that shape, one local commit against a trunk that has gained
   * thirty, and a red "diverged" reads as work about to be lost. The check comes after
   * `gone`, because a deleted origin/main matters more.
   */
  if (tracksTrunk && (sync.ahead || sync.behind)) {
    return {
      variant: "trackstrunk",
      label: `${sync.ahead}↑${sync.behind}↓ vs ${sync.upstream}`,
      description:
        `This branch tracks ${sync.upstream} rather than a pushed copy of itself, so ` +
        `the counts compare it to trunk: ${sync.ahead} local commit(s), and ` +
        `${sync.behind} that trunk gained since the branch was cut. Rebase to clear ` +
        "the trunk side, or unset the upstream to stop measuring against it.",
    };
  }
  if (sync.ahead && sync.behind) {
    return {
      variant: "diverged",
      label: `diverged ${sync.ahead}↑${sync.behind}↓ vs ${sync.upstream}`,
      description:
        `${sync.ahead} local commit(s) not on ${sync.upstream}, and ${sync.behind} ` +
        "remote commit(s) not local. Amending after a push causes this.",
    };
  }
  if (sync.ahead) {
    return {
      variant: "ahead",
      label: `${sync.ahead} unsubmitted to ${sync.upstream}`,
      description: `${sync.ahead} commit(s) not yet pushed to ${sync.upstream}.`,
    };
  }
  if (sync.behind) {
    return {
      variant: "diverged",
      label: `${sync.behind} behind ${sync.upstream}`,
      description: `${sync.upstream} has ${sync.behind} commit(s) this branch does not.`,
    };
  }
  return {
    variant: "synced",
    label: "submitted",
    description: `In sync with ${sync.upstream}.`,
  };
}

export type TrunkBehindBadge = {
  variant: "trunkbehind";
  label: string;
  description: string;
};

/**
 * How far the local trunk branch is behind the ref that the trunk row draws.
 *
 * The badge is on the trunk row, whose Goto is the fix. The branch's own row further down
 * shows where the branch is, but a gap of forty commits between the two rows reads as
 * spacing, not as something to pull.
 *
 * The badge is amber and not red. A branch behind trunk is the ordinary state of a
 * repository that fetches on a timer, not work about to be lost. The description names the
 * fix, which depends on where HEAD is. Pull moves only the branch that you are on. From
 * anywhere else, this row's own Goto fast-forwards the branch as it checks the branch out.
 */
export function trunkBehindBadge(
  branch: string | null,
  behind: number,
  trunkRef: string,
  isCheckedOut: boolean
): TrunkBehindBadge | null {
  if (!branch || behind <= 0) {
    return null;
  }
  const commits = `${behind} commit${behind === 1 ? "" : "s"}`;
  return {
    variant: "trunkbehind",
    label: `${branch} is ${behind} behind`,
    description:
      `Your local ${branch} is ${commits} behind ${trunkRef}. ` +
      (isCheckedOut
        ? "Pull fast-forwards it."
        : "Goto this row fast-forwards it and checks it out."),
  };
}

const CI_GLYPH: Record<string, string> = {
  success: "✓",
  failure: "✗",
  pending: "●",
};

const REVIEW_GLYPH: Record<string, string> = {
  APPROVED: "✓",
  CHANGES_REQUESTED: "↻",
  REVIEW_REQUIRED: "○",
};

export type PullRequestBadge = {
  /** Class that paints it. GitHub calls a draft OPEN, so `draft` is derived here. */
  variant: "open" | "draft" | "merged" | "closed";
  number: number;
  /** Continuous integration rollup, and the glyph for it. Null when there is none. */
  checks: { state: string; glyph: string } | null;
  /** Review decision glyph, or null when nobody has decided. */
  reviewGlyph: string | null;
  description: string;
  url: string;
};

/**
 * The clickable pull request badge for a branch, or null when it has none.
 *
 * `mergedKeptReason` adds a line to a merged badge's description. Without that line, a
 * merged badge beside a branch that stays reads as a setting that did not work. The tooltip
 * is where a reader looks for the reason.
 */
export function pullRequestBadge(
  pullRequest: PullRequestStatus | null,
  mergedKeptReason: string | null = null
): PullRequestBadge | null {
  if (!pullRequest) {
    return null;
  }
  const variant =
    pullRequest.state === "OPEN" && pullRequest.isDraft
      ? "draft"
      : (pullRequest.state.toLowerCase() as PullRequestBadge["variant"]);
  const parts = [
    pullRequest.state.toLowerCase() + (pullRequest.isDraft ? " (draft)" : ""),
  ];
  if (pullRequest.reviewDecision) {
    parts.push(
      `review: ${pullRequest.reviewDecision.toLowerCase().replace(/_/g, " ")}`
    );
  }
  if (pullRequest.checks) {
    parts.push(`checks: ${pullRequest.checks}`);
  }
  const checksGlyph = pullRequest.checks
    ? CI_GLYPH[pullRequest.checks]
    : undefined;
  return {
    variant,
    number: pullRequest.number,
    checks:
      pullRequest.checks && checksGlyph
        ? { state: pullRequest.checks, glyph: checksGlyph }
        : null,
    reviewGlyph: pullRequest.reviewDecision
      ? (REVIEW_GLYPH[pullRequest.reviewDecision] ?? null)
      : null,
    description: [
      pullRequest.title,
      parts.join(" · "),
      ...(mergedKeptReason
        ? [`The branch stays because ${mergedKeptReason}.`]
        : []),
      "Click to open on GitHub.",
    ].join("\n"),
    url: pullRequest.url,
  };
}

/** A stack status in full: what it means, then what to do next. */
export function stackStatusText(
  status: Pick<UIStackStatus, "meaning" | "nextStep">
): string {
  return `${status.meaning} ${status.nextStep}`;
}

/**
 * The badge on a stack's top row: how the whole stack compares with GitHub.
 *
 * The badge takes the sync badges' own colours, because it is drawn where one of them would
 * be: green for in sync, amber for something to push, blue for a pending link, and red where
 * GitHub has commits that this checkout does not. A closed pull request is red too, as its
 * own badge is.
 */
export function stackStatusBadge(
  status: UIStackStatus | "pending"
): SyncBadge | null {
  if (status === "pending" || !status.top) {
    return null;
  }
  const variants: Record<UIStackStatus["state"], SyncBadge["variant"]> = {
    "in-sync": "synced",
    unpushed: "unpushed",
    local: "unpushed",
    restacked: "unpushed",
    unlinked: "ahead",
    remote: "diverged",
    both: "diverged",
    moved: "diverged",
    closed: "diverged",
  };
  return {
    variant: variants[status.state],
    label: status.label,
    description: stackStatusText(status),
  };
}

export type StackBadge = {
  variant: "stackpos";
  label: string;
  description: string;
};

/**
 * Where an open pull request is in its stack on GitHub, such as `2/3`, or null when it is in
 * none.
 *
 * Only an open pull request counts. A merged one keeps its entry on GitHub, but its branch
 * is no longer part of what the reader is stacking.
 */
export function stackBadge(
  pullRequest: PullRequestStatus | null
): StackBadge | null {
  const stack = pullRequest?.state === "OPEN" ? pullRequest.stack : null;
  if (!stack) {
    return null;
  }
  return {
    variant: "stackpos",
    label: `${stack.position}/${stack.size}`,
    description: `Pull request ${stack.position} of ${stack.size} in stack #${stack.number} on GitHub.`,
  };
}
