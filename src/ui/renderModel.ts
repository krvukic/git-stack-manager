/**
 * Turns a repository snapshot into the rows that the smartlog draws.
 *
 * Pure functions only, with no git and no `vscode`, so they are easy to unit test.
 */
import { shortSha } from "#core/values";
import {
  BaseInfo,
  BranchSync,
  ConflictState,
  FileChange,
  RawData,
} from "#git/snapshot";
import {
  PullRequestRefreshState,
  PullRequestStatus,
} from "#github/pullRequests";
import { planStackLink } from "#github/stackLink";
import {
  StackStatus,
  stackStatus,
  StackStatusLayer,
} from "#github/stackStatus";
import { stackChain } from "#github/submit";
import { commitBranchRefusal } from "#history/createBranch";
import { deletionRefusal } from "#history/deleteBranch";
import { MergedBranch, mergedBranches } from "#history/pruneMerged";

/** A branch pill: its name, how it compares to its remote, and its pull request if any. */
export type UIBranch = {
  name: string;
  sync: BranchSync | null;
  /** The branch's pull request, which also carries its place in a stack on GitHub. */
  pullRequest: PullRequestStatus | null;
  /**
   * True when the upstream is trunk itself and not a pushed copy of this branch, so the sync
   * counts compare the branch with trunk. False for the local trunk branch, whose counts are
   * correct as they are. The computation in `toUI` explains how this arises.
   */
  tracksTrunk: boolean;
  /**
   * The other worktree that holds this branch, so no checkout can reach the branch from here.
   * Null when no worktree holds it. `gotoTarget` turns the value into a disabled button that
   * names the directory.
   */
  worktree: string | null;
  /**
   * What Link stack would do from this branch, or null when the branch has no open pull
   * request and the menu offers no `gh stack` section. Computed here for the same reason as
   * `deletionRefusal`: the host owns the rule and its wording, and the menu only shows them.
   */
  stackLink: StackLinkPreview | null;
  /**
   * How the stack that holds this branch compares with GitHub. Null for a branch with no
   * branch stacked on it or under it, which keeps its own sync badge. Every branch of a stack
   * carries the same status, and `top` marks the branch whose row shows it.
   *
   * `pending` until the first pull request fetch answers. A status worked out without the pull
   * requests would read *not linked* for a stack that GitHub links, so the branch shows no
   * status at all until then.
   */
  stackStatus: UIStackStatus | "pending" | null;
  /**
   * Why this branch is still here although its pull request merged, or null when its pull
   * request has not merged or the branch can be removed. `keptReason` in `pruneMerged.ts` owns
   * the wording, and the merged badge's tooltip shows it.
   */
  mergedKeptReason: string | null;
  /**
   * The reader's stored choice for the pull request that Submit opens for this branch: a
   * draft, or ready for review. Null while no choice is stored, and the Config setting applies
   * then.
   */
  draft: boolean | null;
  /**
   * Why **Delete branch** refuses this branch, or null when the branch can be deleted.
   * Computed here for the same reason as `mergedBranches`: the host owns which branches may be
   * deleted and how each refusal reads, and the menu only offers or withholds the entry.
   */
  deletionRefusal: string | null;
};

export type UIStackStatus = StackStatus & {
  /** True on the stack's top branch, whose row carries the badge. */
  top: boolean;
};

export type StackLinkPreview = {
  /** Why Link stack cannot run from this branch, or null when it can. */
  refusal: string | null;
  /** How many pull requests the link would cover. Zero beside a refusal. */
  count: number;
};

export type UICommit = {
  sha: string;
  shortSha: string;
  subject: string;
  body: string;
  branches: string[];
  /** The same branches, with sync and pull request detail attached. */
  branchDetails: UIBranch[];
  parents: string[];
  isHead: boolean;
  isMine: boolean;
  authorName: string;
  authorEmail: string;
  date: string;
};

/** One row of the tree, already ordered top-to-bottom for rendering. */
export type Row =
  | {
      type: "trunk-tip";
      sha: string;
      shortSha: string;
      subject: string;
      trunkRef: string;
      /** The local branch to check out to reach trunk, or null when no such branch exists. */
      trunkBranch: string | null;
      /** Where that branch is already checked out, when another worktree holds it. */
      trunkBranchWorktree: string | null;
      /**
       * How many commits `trunkBranch` is missing, when it is behind the ref that this row
       * draws and has no commits of its own. Zero when the branch is current, or when it has
       * local commits. A branch with local commits gets a commit row on the graph, and that
       * row carries the counts.
       */
      trunkBranchBehind: number;
      /**
       * True when `trunkBranch` points at this row's commit, so the row draws the branch's
       * pill beside the ref. False when trunk is that branch itself, because a second pill
       * would repeat the first.
       */
      trunkBranchAtTip: boolean;
      isHead: boolean;
    }
  | { type: "ellipsis"; count: number }
  | {
      type: "base";
      sha: string;
      shortSha: string;
      subject: string;
      isHead: boolean;
      /** True when a stack forked here. False on a row drawn only for the trunk branch. */
      isForkPoint: boolean;
      /** The local trunk branch, when it points here: a `main` that a fetch left behind. */
      trunkBranch: string | null;
      /** Where that branch is already checked out, when another worktree holds it. */
      trunkBranchWorktree: string | null;
      /**
       * The branch that HEAD is on, when HEAD is here on a branch other than `trunkBranch`.
       * Such a branch was cut from an old trunk commit and has no commit of its own yet. Null
       * when HEAD is detached.
       */
      headBranch: string | null;
    }
  | { type: "commit"; commit: UICommit };

export type RenderModel = {
  /**
   * The place of this model's read in the order in which the reads started. A read that began
   * before a write can arrive after the write's own model. The webview keeps the model with
   * the higher number, so a slow read never draws the state from before the write. Zero for a
   * model built outside the controller.
   */
  sequence: number;
  repoName: string;
  /** The label of the action that Undo would reverse, or null when the undo stack is empty. */
  undoLabel?: string | null;
  /**
   * Every branch in the tree whose pull request merged: the branches that the webview may
   * delete, and the rest, each with the reason it stays. Computed here so that the host's rule
   * is the only rule. The webview chooses whether to ask, and never which branches qualify or
   * how a refusal reads.
   */
  mergedBranches: MergedBranch[];
  /** Why pull request badges are absent, when they are. Null when that status works. */
  pullRequestNotice?: string | null;
  /** How the last pull request fetch went, for the header's freshness indicator. */
  pullRequestRefresh?: PullRequestRefreshState | null;
  trunkRef: string | null;
  headSha: string;
  headBranch: string | null;
  /**
   * Why a new commit needs a branch of its own, or null when HEAD's branch can take it.
   *
   * Computed here for the same reason as `deletionRefusal`: the host owns the rule and its
   * wording, and the commit form reads it to know whether to require a branch. Two copies
   * would word the same refusal differently, and nobody would test the form's copy against a
   * real repository.
   */
  commitNeedsBranch: string | null;
  userEmail: string;
  uncommitted: FileChange[];
  conflict: ConflictState | null;
  rows: Row[];
  error?: string;
};

/**
 * How many commits the local trunk branch is behind the trunk ref, for the trunk row to
 * report.
 *
 * Reported only while the branch is behind and not ahead. A branch that is also ahead has
 * commits of its own, so it appears as a commit row with a pill and a `diverged` badge that
 * already carries both counts. A second report on the trunk row would read as a separate fact.
 */
function behindOnTrunkBranch(rawData: RawData): number {
  const sync = rawData.trunkBranchSync;
  if (!sync || sync.gone || sync.ahead) {
    return 0;
  }
  return sync.behind;
}

/**
 * What Link stack would do from `branch`, worked out by the planner that the action itself
 * runs, so the menu cannot offer a link that the action then refuses.
 */
function previewStackLink(
  rawData: RawData,
  pullRequests: Map<string, PullRequestStatus>,
  branch: string
): StackLinkPreview | null {
  if (pullRequests.get(branch)?.state !== "OPEN") {
    return null;
  }
  const chain = stackChain(rawData, branch);
  const plan = planStackLink(
    chain.map(layer => ({
      branch: layer,
      pullRequest: pullRequests.get(layer) ?? null,
    })),
    chain.indexOf(branch) + 1
  );
  if (typeof plan === "string") {
    return { refusal: plan, count: 0 };
  }
  if (plan.kind === "current") {
    return {
      refusal: `GitHub already links these pull requests, as stack #${plan.stack}.`,
      count: 0,
    };
  }
  return { refusal: null, count: plan.pullRequests.length };
}

/**
 * The status of every stack of two branches or more, keyed by each branch in it.
 *
 * A stack is found from its top, which is a branch whose own `stackChain` ends with that
 * branch. The commits arrive newest first, so the loop reaches a top before the branches under
 * it, and a branch that two tops share keeps the status of the first top. A branch that is
 * already inside a stack is not treated as a top of its own. A fork point would otherwise
 * count as one.
 */
function statusPerBranch(
  rawData: RawData,
  pullRequests: Map<string, PullRequestStatus>,
  pending: boolean
): Map<string, UIStackStatus | "pending"> {
  const tips = new Map<string, StackStatusLayer>();
  for (const commit of rawData.commits) {
    commit.branches.forEach((branch, index) => {
      const sync = commit.branchSyncs[index] ?? null;
      tips.set(branch, {
        branch,
        sha: commit.sha,
        sync,
        // A branch that tracks trunk itself has no remote copy of its own to compare with.
        upstreamSha: sync?.upstream
          ? (rawData.upstreamTips.get(sync.upstream) ?? null)
          : null,
        pullRequest: pullRequests.get(branch) ?? null,
        divergence: rawData.divergences.get(branch) ?? null,
      });
    });
  }
  const statuses = new Map<string, UIStackStatus | "pending">();
  for (const top of tips.keys()) {
    const chain = stackChain(rawData, top);
    if (chain.length < 2 || chain.at(-1) !== top || statuses.has(top)) {
      continue;
    }
    if (pending) {
      for (const branch of chain) {
        statuses.set(branch, "pending");
      }
      continue;
    }
    const layers = chain.flatMap(branch => tips.get(branch) ?? []);
    const link = planStackLink(layers, layers.length);
    const status = stackStatus(
      layers,
      typeof link !== "string" && link.kind === "current"
    );
    for (const branch of chain) {
      if (!statuses.has(branch)) {
        statuses.set(branch, { ...status, top: branch === top });
      }
    }
  }
  return statuses;
}

export function buildModel(
  rawData: RawData,
  pullRequests: Map<string, PullRequestStatus> = new Map(),
  pullRequestNotice: string | null = null,
  undoLabel: string | null = null,
  pullRequestRefresh: PullRequestRefreshState | null = null
): RenderModel {
  const rows: Row[] = [];
  const merged = mergedBranches(rawData, pullRequests);
  const keptReasons = new Map(
    merged.flatMap(branch =>
      branch.keptReason ? [[branch.name, branch.keptReason] as const] : []
    )
  );
  const model: RenderModel = {
    sequence: 0,
    repoName: rawData.repoName,
    trunkRef: rawData.trunkRef,
    headSha: rawData.headSha,
    headBranch: rawData.headBranch,
    commitNeedsBranch: commitBranchRefusal(rawData),
    userEmail: rawData.userEmail,
    uncommitted: rawData.uncommitted,
    conflict: rawData.conflict,
    pullRequestNotice,
    pullRequestRefresh,
    undoLabel,
    mergedBranches: merged,
    rows,
  };

  if (!rawData.headSha) {
    model.error = "Empty repository (no commits yet).";
    return model;
  }

  const localShas = new Set(rawData.commits.map(commit => commit.sha));
  const childrenOf = new Map<string, string[]>(); // parent sha -> child shas (local only)
  for (const commit of rawData.commits) {
    for (const parent of commit.parents) {
      if (!childrenOf.has(parent)) {
        childrenOf.set(parent, []);
      }
      childrenOf.get(parent)!.push(commit.sha);
    }
  }
  const commitBySha = new Map(
    rawData.commits.map(commit => [commit.sha, commit])
  );

  // Pending means that no fetch has been tried yet. A fetch that failed is not pending: a
  // plain git repository never gets an answer, and its stacks still have a status.
  const stackStatuses = statusPerBranch(
    rawData,
    pullRequests,
    pullRequestRefresh?.lastAttemptSucceeded === null
  );

  const toUI = (sha: string): UICommit => {
    const commit = commitBySha.get(sha)!;
    return {
      sha: commit.sha,
      shortSha: shortSha(commit.sha),
      subject: commit.subject,
      body: commit.body,
      branches: commit.branches,
      branchDetails: commit.branches.map((name, index) => {
        const sync = commit.branchSyncs[index] ?? null;
        return {
          name,
          sync,
          pullRequest: pullRequests.get(name) ?? null,
          /*
           * `git switch -c` from a remote ref sets that ref as the upstream under git's
           * default `branch.autoSetupMerge=true`, so a branch cut from origin/main tracks
           * trunk. Its counts then report how far trunk moved: "32 behind", on a branch that
           * was never pushed. The local trunk branch tracks trunk on purpose, so it is
           * excluded. `branch.autoSetupMerge=simple` prevents the other cases.
           */
          tracksTrunk:
            !!sync?.upstream &&
            sync.upstream === rawData.trunkRef &&
            name !== rawData.trunkBranch,
          worktree: rawData.heldBranches.get(name) ?? null,
          stackLink: previewStackLink(rawData, pullRequests, name),
          stackStatus: stackStatuses.get(name) ?? null,
          mergedKeptReason: keptReasons.get(name) ?? null,
          draft: rawData.branchDrafts.get(name) ?? null,
          deletionRefusal: deletionRefusal(rawData, name),
        };
      }),
      parents: commit.parents,
      isHead: commit.sha === rawData.headSha,
      isMine: !rawData.userEmail || commit.authorEmail === rawData.userEmail,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      date: commit.authorDate,
    };
  };

  /**
   * Emit the subtree rooted at `sha`, newest row first, so the subtree is drawn ABOVE the
   * commit that it descends from. Extra siblings are emitted before the first child, which
   * puts each side branch above the chain that it forked from. This function does not choose
   * horizontal placement. The UI assigns lanes from parent SHAs, because a depth per row
   * cannot express two independent stacks that share a column.
   */
  const emit = (sha: string, output: Row[]): void => {
    const children = (childrenOf.get(sha) ?? []).filter(child =>
      localShas.has(child)
    );
    // Siblings go above the chain. The first child goes last, so it is nearest to its parent.
    for (const child of children.slice(1).reverse()) {
      emit(child, output);
    }
    const first = children[0];
    if (first !== undefined) {
      emit(first, output);
    }
    // Fork bases and the trunk tip are not local commits, so they get rows of their own.
    if (commitBySha.has(sha)) {
      output.push({ type: "commit", commit: toUI(sha) });
    }
  };

  /** The subtree above an anchor, as its own block, ready to splice or append. */
  const subtreeOf = (sha: string): Row[] => {
    const output: Row[] = [];
    emit(sha, output);
    return output;
  };

  /*
   * A local trunk branch that is on trunk below the tip gets an anchor row, as a fork base
   * does. On the tip, the trunk row draws the branch. Ahead of trunk, the branch already has a
   * commit row.
   */
  const trunkBranchCommit = rawData.trunkBranchCommit?.onTrunk
    ? rawData.trunkBranchCommit
    : null;
  const trunkBranchBelowTip =
    trunkBranchCommit && trunkBranchCommit.distanceToTrunkTip > 0
      ? trunkBranchCommit
      : null;
  const trunkBranchWorktree = rawData.trunkBranch
    ? (rawData.heldBranches.get(rawData.trunkBranch) ?? null)
    : null;
  const forkPoints = new Set(rawData.bases.map(base => base.sha));

  const baseRow = (base: BaseInfo): Row => {
    const holdsTrunkBranch = base.sha === trunkBranchBelowTip?.sha;
    const isHead = rawData.headSha === base.sha;
    return {
      type: "base",
      sha: base.sha,
      shortSha: shortSha(base.sha),
      subject: base.subject,
      isHead,
      isForkPoint: forkPoints.has(base.sha),
      trunkBranch: holdsTrunkBranch ? rawData.trunkBranch : null,
      trunkBranchWorktree: holdsTrunkBranch ? trunkBranchWorktree : null,
      headBranch:
        isHead && rawData.headBranch !== rawData.trunkBranch
          ? rawData.headBranch
          : null,
    };
  };

  // Order bases: on-trunk bases sorted newest-first (smallest distance to tip),
  // then any off-trunk bases. The trunk branch and HEAD join the on-trunk bases when no row
  // draws them. The reader already leaves HEAD out when HEAD is on the trunk branch's commit.
  const extraAnchors = [trunkBranchBelowTip, rawData.headCommit].filter(
    (anchor): anchor is BaseInfo =>
      !!anchor?.onTrunk &&
      anchor.distanceToTrunkTip > 0 &&
      !forkPoints.has(anchor.sha)
  );
  const onTrunkBases = [
    ...rawData.bases.filter(base => base.onTrunk),
    ...extraAnchors,
  ].sort((a, b) => a.distanceToTrunkTip - b.distanceToTrunkTip);
  const offTrunkBases = rawData.bases.filter(base => !base.onTrunk);

  if (rawData.trunkTip) {
    rows.push({
      type: "trunk-tip",
      sha: rawData.trunkTip.sha,
      shortSha: shortSha(rawData.trunkTip.sha),
      subject: rawData.trunkTip.subject,
      trunkRef: rawData.trunkRef ?? "trunk",
      trunkBranch: rawData.trunkBranch,
      trunkBranchWorktree,
      trunkBranchBehind: behindOnTrunkBranch(rawData),
      trunkBranchAtTip:
        trunkBranchCommit?.distanceToTrunkTip === 0 &&
        rawData.trunkBranch !== rawData.trunkRef,
      isHead: rawData.headSha === rawData.trunkTip.sha,
    });
    // A stack that forked off the tip itself is drawn above it, so its rows go in before it.
    if (onTrunkBases.some(base => base.sha === rawData.trunkTip?.sha)) {
      rows.splice(rows.length - 1, 0, ...subtreeOf(rawData.trunkTip.sha));
    }
  }

  let previousDistance = 0; // distance (from trunk tip) of the previous rendered anchor
  for (const base of onTrunkBases) {
    if (base.sha === rawData.trunkTip?.sha) {
      continue;
    } // handled above
    const between = base.distanceToTrunkTip - previousDistance - 1;
    if (between > 0) {
      rows.push({ type: "ellipsis", count: between });
    }
    rows.push(...subtreeOf(base.sha), baseRow(base));
    previousDistance = base.distanceToTrunkTip;
  }

  for (const base of offTrunkBases) {
    rows.push({ type: "ellipsis", count: -1 }); // "not on trunk" separator
    rows.push(...subtreeOf(base.sha), baseRow(base));
  }

  return model;
}
