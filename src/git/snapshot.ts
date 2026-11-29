/**
 * The shape of a repository read.
 *
 * These types are the contract between the reader (`#git/reader`) and everything that
 * consumes a read: the render model, every history edit, and the tests. The types live apart
 * from the reader, so an import of the shape does not pull in the reading logic, and the
 * contract fits on one screen.
 */

/**
 * How a local branch compares to the remote branch that it tracks. Every field comes from the
 * ref read, because `%(upstream:track)` already computes the ahead and behind counts. So no
 * extra git command runs to learn whether work is unsubmitted.
 */
export type BranchSync = {
  name: string;
  /** Remote-tracking ref, such as "origin/feature-a", or null when never pushed. */
  upstream: string | null;
  /** Commits on the local branch that the remote does not have. */
  ahead: number;
  /** Commits on the remote that the local branch does not have. */
  behind: number;
  /** The upstream ref is configured but no longer exists (branch deleted). */
  gone: boolean;
};

/**
 * What a branch that is both ahead of and behind its remote would replace there, as
 * `#git/lostCommits` reads it:
 *
 *   - `held`: the remote's commits are ones that the branch held, so only the branch moved.
 *   - `copies`: the remote has commits that the branch never held, each a copy of its own
 *     work, which is what GitHub's restack leaves.
 *   - `foreign`: the remote has a commit that exists nowhere else.
 */
export type RemoteDivergence = "held" | "copies" | "foreign";

export type RawCommit = {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string; // ISO 8601
  subject: string;
  body: string; // full message
  branches: string[]; // local branch tips pointing here
  /** Sync state for each entry in `branches`, same order. */
  branchSyncs: BranchSync[];
};

export type BaseInfo = {
  sha: string;
  subject: string;
  authorDate: string;
  onTrunk: boolean;
  /** Commits reachable from the trunk tip but not from this base. 0 => base IS the tip. */
  distanceToTrunkTip: number;
};

export type FileChange = {
  status: string; // M A D R C ?
  path: string;
  oldPath?: string;
};

export type CommitRef = {
  sha: string;
  subject: string;
  authorDate: string;
};

/** An interrupted rebase the user has to finish or abort before anything else. */
export type ConflictState = {
  /** Branch being rebased, short form, or null when rebasing a detached HEAD. */
  branch: string | null;
  unmergedFiles: string[];
  /** Progress through the todo list, e.g. step 2 of 5. */
  step: number;
  totalSteps: number;
};

export type RawData = {
  repoRoot: string;
  repoName: string;
  userEmail: string;
  /**
   * The commit each remote-tracking ref that a local branch tracks is on, keyed by the ref's
   * short name, such as `origin/feature-a`. Trunk is left out, and so is a ref that no longer
   * exists. `#github/stackStatus` compares these with the local tips.
   */
  upstreamTips: Map<string, string>;
  /**
   * How each branch that is both ahead of and behind its remote differs from it, keyed by
   * branch name. The reader leaves it empty and `Repository.read` fills it, because the answer
   * for one pair of commits holds across reads, and the repository keeps it.
   */
  divergences: Map<string, RemoteDivergence>;
  /**
   * Whether each branch's pull request should open as a draft, for every branch with a stored
   * choice. `#git/branchDraft` owns where the choice is stored.
   */
  branchDrafts: Map<string, boolean>;
  trunkRef: string | null;
  trunkTip: CommitRef | null;
  /**
   * The local branch to check out to reach trunk, when one exists.
   *
   * `trunkRef` is usually a remote ref (`origin/main`), and a checkout of a remote ref
   * detaches HEAD, which is not what "go to main" means. `trunkBranch` is the local branch
   * that tracks `trunkRef`, so the trunk row can offer Goto like any other row. Null when
   * trunk is a remote ref with no local branch. The row then offers no Goto, so no click
   * detaches HEAD silently.
   */
  trunkBranch: string | null;
  /**
   * Maps a branch name to the worktree that holds it, for every branch that some *other*
   * worktree has checked out. Empty in the common repository with one worktree.
   *
   * Git binds a branch to one worktree, so a switch to a branch that another worktree has
   * checked out fails outright. Every Goto reads this map to report the path, and does not
   * offer a button whose only outcome is a git error.
   */
  heldBranches: Map<string, string>;
  /**
   * How `trunkBranch` compares to the remote that it tracks. Null when no local trunk branch
   * exists.
   *
   * Only the trunk row can report this. A trunk branch that is only behind its remote has no
   * local commits, so the history walk never visits it, and it gets no row, no pill, and no
   * badge. "42 commits behind" would then show in VS Code's status bar and nowhere in the
   * graph.
   */
  trunkBranchSync: BranchSync | null;
  /**
   * The commit that `trunkBranch` points at, located against trunk the way a fork base is.
   * Null when no local trunk branch exists.
   *
   * A `main` that is behind `origin/main` is on a trunk commit that is neither local nor a
   * fork base, so without this field the graph drew no row for it. Goto on the trunk row,
   * then a background fetch, left HEAD on that commit and "You are here" nowhere on screen.
   */
  trunkBranchCommit: BaseInfo | null;
  /**
   * HEAD's commit on trunk, when no other row draws it: not the tip, a fork base, or the
   * trunk branch's commit. A detached checkout of an old trunk sha is the common case.
   */
  headCommit: BaseInfo | null;
  headSha: string;
  headBranch: string | null;
  commits: RawCommit[]; // local-only commits, topo order (newest first)
  bases: BaseInfo[];
  uncommitted: FileChange[];
  conflict: ConflictState | null;
};
