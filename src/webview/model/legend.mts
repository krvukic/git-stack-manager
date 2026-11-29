/**
 * Explain every pill and badge that the tree can draw.
 *
 * Each sample is a real `UIBranch`, drawn by the same component that the rows use, and not
 * hand-written markup. So when a badge's colour, glyph, or wording changes, the legend cannot
 * keep showing the old one, because it draws whatever the real code now produces. Hand-copied
 * samples would go stale with no error, and a wrong legend is worse than none.
 */
import type { PullRequestStatus } from "#github/pullRequests";
import type { UIBranch, UIStackStatus } from "#ui/renderModel";

export type LegendRow = {
  /** A branch to render through the real pill component, for most rows. */
  branch?: UIBranch;
  /** The two pills that are not part of a branch detail get a literal instead. */
  pill?: { label: string; variant: "plain" | "trunk" };
  /**
   * Arguments for `trunkBehindBadge`, the one badge that belongs to a row and not to a
   * branch. The row holds arguments and not a finished badge, as the rows above hold a
   * `UIBranch`. The drawer builds the badge with the function that the trunk row uses, so
   * the sample cannot differ from what that row draws.
   */
  trunkBehind?: {
    branch: string;
    behind: number;
    trunkRef: string;
    isCheckedOut: boolean;
  };
  what: string;
  why: string;
};

export type LegendGroup = {
  heading: string;
  rows: LegendRow[];
};

const SYNCED = {
  name: "my-branch",
  upstream: "origin/my-branch",
  ahead: 0,
  behind: 0,
  gone: false,
};

function branch(
  sync: UIBranch["sync"],
  pullRequest: PullRequestStatus | null = null,
  tracksTrunk = false
): UIBranch {
  return {
    name: "my-branch",
    sync,
    pullRequest,
    tracksTrunk,
    worktree: null,
    stackLink: null,
    stackStatus: null,
    mergedKeptReason: null,
    draft: null,
    deletionRefusal: null,
  };
}

function pullRequest(fields: Partial<PullRequestStatus>): PullRequestStatus {
  return {
    number: 42,
    url: "",
    title: "Example pull request",
    state: "OPEN",
    isDraft: false,
    checks: null,
    headSha: "",
    reviewDecision: null,
    stack: null,
    ...fields,
  };
}

/**
 * Rows about a pull request pass no sync at all, so `syncBadge` returns null and the sample
 * shows only the badge that the row explains. A "submitted" badge beside a merged badge
 * would pull the reader's attention to the wrong pill.
 */
function pullRequestOnly(fields: Partial<PullRequestStatus>): UIBranch {
  return branch(null, pullRequest(fields));
}

/**
 * A stack's top branch, with the status that is drawn for the whole stack. The legend draws
 * these samples with the wording that `#github/stackStatus` would produce, because the
 * status reaches the webview as finished text.
 */
function stackTop(
  state: UIStackStatus["state"],
  label: string,
  meaning: string,
  nextStep: string
): UIBranch {
  return {
    ...branch(null),
    stackStatus: { state, label, meaning, nextStep, top: true },
  };
}

export function legendGroups(): LegendGroup[] {
  return [
    {
      heading: "Branch and trunk",
      rows: [
        {
          pill: { label: "my-branch", variant: "plain" },
          what: "Branch pill",
          why: "A local branch that points at this commit. A commit can have several.",
        },
        {
          pill: { label: "origin/main", variant: "trunk" },
          what: "Trunk pill",
          why: "The trunk tip that every stack is measured against. Set it with gsm.trunk.",
        },
        {
          trunkBehind: {
            branch: "main",
            behind: 42,
            trunkRef: "origin/main",
            isCheckedOut: true,
          },
          what: "Local trunk behind",
          why: "Your own main has not been pulled, so it is below the tip drawn here. It has no commits of its own, so only this row can show it.",
        },
      ],
    },
    {
      heading: "How the branch compares to its remote",
      rows: [
        {
          branch: branch({ ...SYNCED, upstream: null }),
          what: "Never pushed",
          why: "No remote branch exists for it yet.",
        },
        {
          branch: branch({ ...SYNCED, ahead: 2 }),
          what: "Has unpushed commits",
          why: "Local commits that the remote branch does not have.",
        },
        {
          branch: branch({ ...SYNCED, behind: 1 }),
          what: "Behind its remote",
          why: "The remote has commits that this branch does not.",
        },
        {
          branch: branch({ ...SYNCED, ahead: 3, behind: 1 }),
          what: "Diverged",
          why: "Both sides moved. Amending after a push causes this. The arrows count local ↑ and remote ↓.",
        },
        {
          branch: branch(
            { ...SYNCED, upstream: "origin/main", ahead: 1, behind: 32 },
            null,
            true
          ),
          what: "Tracking trunk",
          why: "Grey, not red: the upstream is trunk, not a copy of this branch, so the counts follow trunk and not a push. Branching off origin/main causes it. Set branch.autoSetupMerge to simple to stop it.",
        },
        {
          branch: branch({ ...SYNCED, gone: true }),
          what: "Remote branch deleted",
          why: "This usually means that the pull request merged and GitHub removed the branch.",
        },
        {
          branch: branch(SYNCED),
          what: "In sync",
          why: "Nothing to push.",
        },
      ],
    },
    {
      heading: "Pull request state",
      rows: [
        {
          branch: pullRequestOnly({}),
          what: "Open",
          why: "Green. Click any pull request badge to open it on GitHub.",
        },
        {
          branch: pullRequestOnly({ isDraft: true }),
          what: "Draft",
          why: "Grey. Open but not ready for review.",
        },
        {
          branch: pullRequestOnly({ state: "MERGED" }),
          what: "Merged",
          why: "Purple. The commit is on trunk now.",
        },
        {
          branch: pullRequestOnly({ state: "CLOSED" }),
          what: "Closed",
          why: "Red. Closed without merging.",
        },
      ],
    },
    {
      heading: "Continuous integration, the first glyph",
      rows: [
        {
          branch: pullRequestOnly({ checks: "success" }),
          what: "Checks passed",
          why: "A tick: every required check succeeded.",
        },
        {
          branch: pullRequestOnly({ checks: "failure" }),
          what: "Checks failed",
          why: "A cross: at least one required check failed.",
        },
        {
          branch: pullRequestOnly({ checks: "pending" }),
          what: "Checks running",
          why: "A filled dot: still in progress.",
        },
      ],
    },
    {
      heading: "Review decision, the second glyph",
      rows: [
        {
          branch: pullRequestOnly({ reviewDecision: "APPROVED" }),
          what: "Approved",
          why: "A tick, in the second glyph position.",
        },
        {
          branch: pullRequestOnly({ reviewDecision: "CHANGES_REQUESTED" }),
          what: "Changes requested",
          why: "A circular arrow: the reviewer asked for changes.",
        },
        {
          branch: pullRequestOnly({ reviewDecision: "REVIEW_REQUIRED" }),
          what: "Review required",
          why: "A hollow circle: nobody has reviewed it yet.",
        },
        {
          branch: pullRequestOnly({
            checks: "success",
            reviewDecision: "APPROVED",
          }),
          what: "Both glyphs together",
          why: "Checks first, then review, so two ticks mean that the checks passed and a reviewer approved.",
        },
      ],
    },
    {
      heading: "How a stack compares to GitHub",
      rows: [
        {
          branch: stackTop(
            "in-sync",
            "in sync",
            "Every branch matches GitHub.",
            "Nothing to do."
          ),
          what: "Stack in sync",
          why: "Drawn on a stack's top branch, for every branch in the stack. It replaces their own sync badges.",
        },
        {
          branch: stackTop(
            "closed",
            "pull request closed",
            "Pull request #12 for my-branch is closed. Submit stack stops below it.",
            "Reopen it on GitHub, or right-click the commit and choose Submit as new pull request."
          ),
          what: "Pull request closed",
          why: "A pull request in the stack was closed without merging. Submit stack submits the branches below it and stops there.",
        },
        {
          branch: stackTop(
            "unpushed",
            "not on GitHub",
            "The stack is not on GitHub yet.",
            "Submit stack pushes it."
          ),
          what: "Not on GitHub",
          why: "No branch of the stack has been pushed.",
        },
        {
          branch: stackTop(
            "local",
            "to submit",
            "Branches have local commits that are not on GitHub.",
            "Submit stack pushes them."
          ),
          what: "Changes to submit",
          why: "A branch moved here and GitHub did not: a new commit, an amend, or a rebase.",
        },
        {
          branch: stackTop(
            "restacked",
            "to submit",
            "GitHub restacked the branches after a merge.",
            "Submit stack pushes the local commits. Take GitHub's version keeps GitHub's commits instead."
          ),
          what: "Restacked by GitHub",
          why: "GitHub rebased the branches after a merge, and a branch also moved here. Every commit on GitHub is a copy of a local one, so Submit stack pushes over them.",
        },
        {
          branch: stackTop(
            "remote",
            "GitHub is newer",
            "GitHub has newer commits on the branches.",
            "Take GitHub's version moves the local branches to them."
          ),
          what: "GitHub is newer",
          why: "GitHub moved and this checkout did not, as after a restack that follows a merge. The tree knows this without a fetch, from the pull request's head.",
        },
        {
          branch: stackTop(
            "both",
            "both changed",
            "Branches changed locally, and GitHub has commits on them that are not local.",
            "Take GitHub's version, or rebase each branch onto GitHub's branch."
          ),
          what: "Both changed",
          why: "A branch moved here, and GitHub has a commit on it that is not a copy of a local one: a teammate's push, a suggestion committed on a review, or a bot's fix.",
        },
        {
          branch: stackTop(
            "moved",
            "GitHub moved",
            "GitHub changed the branches since the last fetch.",
            "Submit stack fetches them first, and pushes only when no GitHub commit would be lost."
          ),
          what: "GitHub moved",
          why: "A branch moved here, and GitHub moved it too since the last fetch. The tree knows this without a fetch, from the pull request's head.",
        },
        {
          branch: stackTop(
            "unlinked",
            "not linked",
            "The pull requests are not linked as a stack on GitHub.",
            "Link stack links them."
          ),
          what: "Not linked",
          why: "Every branch is in sync, and GitHub does not link the pull requests as a stack in this order.",
        },
      ],
    },
    {
      heading: "Position in a stack on GitHub",
      rows: [
        {
          branch: pullRequestOnly({
            stack: { number: 57, position: 2, size: 3 },
          }),
          what: "Pull request 2 of 3",
          why: "Where this pull request is in a stack that GitHub links. Link stack in a commit's right-click menu creates one.",
        },
      ],
    },
  ];
}
