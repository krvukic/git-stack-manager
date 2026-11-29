/**
 * Reads of the render model: finding commits, and counting what a rebase would move.
 *
 * Every function is a pure walk over `RenderModel.rows`. The functions are kept out of the
 * components, so a test can assert the rules that a menu label states, such as "this commit
 * + 3 above".
 */
import type { RenderModel, UIBranch, UICommit } from "#ui/renderModel";

/**
 * A label clipped to `limit`, with the ellipsis included in the count.
 *
 * Accepts a missing value, because the labels it builds come from optional model fields:
 * `undoLabel` is null until something is undoable. The guard was always in the body. The
 * signature said `string` and only the tests passed null, which `strictNullChecks` on the
 * suite showed.
 */
export function truncate(
  text: string | null | undefined,
  limit: number
): string {
  const value = text ?? "";
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

export function findCommit(model: RenderModel, sha: string): UICommit | null {
  for (const row of model.rows) {
    if (row.type === "commit" && row.commit.sha === sha) {
      return row.commit;
    }
  }
  return null;
}

/** Every commit row, top to bottom. Keyboard navigation moves through this list. */
export function commitsInOrder(model: RenderModel): UICommit[] {
  return model.rows.flatMap(row => (row.type === "commit" ? [row.commit] : []));
}

/**
 * The commits that an amend can write to: HEAD, then each first parent below it, down to
 * where the local commits end. The host refuses any other commit, such as one on another
 * branch or one on trunk. So a picker that lists only these commits offers no choice that
 * fails for a reason that the picker could know. Empty when HEAD is not a local commit.
 */
export function amendTargets(model: RenderModel): UICommit[] {
  const commits = new Map<string, UICommit>();
  let current: UICommit | undefined;
  for (const commit of commitsInOrder(model)) {
    commits.set(commit.sha, commit);
    if (commit.isHead) {
      current = commit;
    }
  }
  const targets: UICommit[] = [];
  while (current) {
    targets.push(current);
    const [parent] = current.parents;
    current = parent === undefined ? undefined : commits.get(parent);
  }
  return targets;
}

/** Local commits at or above `sha`: the set that a rebase rooted there moves. */
function descendantShas(model: RenderModel, sha: string): Set<string> {
  const childrenOf = new Map<string, string[]>();
  for (const row of model.rows) {
    if (row.type !== "commit") {
      continue;
    }
    for (const parent of row.commit.parents) {
      const children = childrenOf.get(parent);
      if (children) {
        children.push(row.commit.sha);
      } else {
        childrenOf.set(parent, [row.commit.sha]);
      }
    }
  }
  const seen = new Set<string>();
  const queue = [sha];
  while (queue.length) {
    const current = queue.pop()!;
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    queue.push(...(childrenOf.get(current) ?? []));
  }
  return seen;
}

/** How many commits a rebase rooted at `sha` moves, the root included. */
export function countDescendants(model: RenderModel, sha: string): number {
  return descendantShas(model, sha).size;
}

/**
 * Why a rebase cannot run, when the model already shows that it cannot.
 *
 * `moves-destination`: the destination is one of the commits that would move, so the rebase
 * would put a commit on top of itself. `already-there`: the root's parent is the destination,
 * so nothing would move.
 */
export type RebaseRefusal = "moves-destination" | "already-there";

/**
 * Whether rebasing `root` and its descendants onto `destinationSha` would be refused.
 *
 * `planRebase` on the host refuses the same two cases after the click. With the answer from
 * the model, the menu can dim the entry and give the reason before the click.
 */
export function rebaseRefusal(
  model: RenderModel,
  root: UICommit,
  destinationSha: string
): RebaseRefusal | null {
  if (descendantShas(model, root.sha).has(destinationSha)) {
    return "moves-destination";
  }
  return root.parents[0] === destinationSha ? "already-there" : null;
}

/**
 * The commit that the stack holding `commit` forked from: its first ancestor that is not a
 * local commit. Null when the walk ends on a root commit. Mirrors `resolveDestination` on the
 * host.
 */
export function stackBaseSha(
  model: RenderModel,
  commit: UICommit
): string | null {
  const bySha = new Map<string, UICommit>();
  for (const row of model.rows) {
    if (row.type === "commit") {
      bySha.set(row.commit.sha, row.commit);
    }
  }
  const seen = new Set<string>();
  let current: UICommit | undefined = commit;
  while (current && !seen.has(current.sha)) {
    seen.add(current.sha);
    const [parent] = current.parents;
    if (parent === undefined) {
      return null;
    }
    current = bySha.get(parent);
    if (!current) {
      return parent;
    }
  }
  return null;
}

/**
 * The branch pill that Submit acts on, with its pull request attached, or null when the
 * commit has no branch.
 *
 * A commit can have several pills. `submitTarget` prefers one that already has a pull
 * request, so a second Submit updates that pull request and does not open another one from a
 * sibling name.
 */
export function submitTarget(commit: UICommit): UIBranch | null {
  const details = commit.branchDetails ?? [];
  if (!details.length) {
    return null;
  }
  return details.find(detail => detail.pullRequest) ?? details[0] ?? null;
}

/**
 * What Submit does for `branch`: update its open pull request, open one, or refuse because the
 * newest one is closed.
 *
 * A merged pull request counts as none, since a new round of work gets a new pull request. A
 * closed one stays closed until someone reopens it on GitHub or chooses Submit as new pull
 * request, which `ClosedPullRequestError` in `#github/submit` explains.
 */
export type SubmitMode =
  | { kind: "create" }
  | { kind: "update"; number: number }
  | { kind: "closed"; number: number };

export function submitMode(branch: UIBranch): SubmitMode {
  const pullRequest = branch.pullRequest;
  if (pullRequest?.state === "OPEN") {
    return { kind: "update", number: pullRequest.number };
  }
  if (pullRequest?.state === "CLOSED") {
    return { kind: "closed", number: pullRequest.number };
  }
  return { kind: "create" };
}

/** Where Submit stack stops: a layer whose pull request is closed. */
export type StackStop = {
  branch: string;
  number: number;
  /** How many layers below it Submit stack submits first. */
  index: number;
};

/**
 * The first of `layers` whose pull request is closed, or null when Submit stack reaches the top.
 */
export function stackStop(
  model: RenderModel,
  layers: string[]
): StackStop | null {
  const closed = new Map<string, number>();
  for (const row of model.rows) {
    if (row.type !== "commit") {
      continue;
    }
    for (const detail of row.commit.branchDetails ?? []) {
      const mode = submitMode(detail);
      if (mode.kind === "closed") {
        closed.set(detail.name, mode.number);
      }
    }
  }
  const index = layers.findIndex(name => closed.has(name));
  const branch = layers[index];
  const number = branch === undefined ? undefined : closed.get(branch);
  return branch === undefined || number === undefined
    ? null
    : { branch, number, index };
}

/**
 * The branches that Submit stack pushes for `commit`, bottom first and ending with its own.
 * A single entry means that no branch is below it. Mirrors `baseBranchFor` on the host: walk
 * first parents through the local commits, and take the first branch on each commit that has
 * one.
 */
export function stackBranchesUpTo(
  model: RenderModel,
  commit: UICommit
): string[] {
  const own = submitTarget(commit)?.name;
  if (!own) {
    return [];
  }
  const bySha = new Map<string, UICommit>();
  for (const row of model.rows) {
    if (row.type === "commit") {
      bySha.set(row.commit.sha, row.commit);
    }
  }
  const layers = [own];
  const seen = new Set([commit.sha]);
  let parent = bySha.get(commit.parents[0] ?? "");
  while (parent && !seen.has(parent.sha)) {
    seen.add(parent.sha);
    const below = parent.branches.find(name => !layers.includes(name));
    if (below) {
      layers.unshift(below);
    }
    parent = bySha.get(parent.parents[0] ?? "");
  }
  return layers;
}

export type GotoTarget = {
  /** What to check out: a branch name, or the commit's own sha. */
  ref: string;
  /** True when `ref` is a sha, which leaves HEAD detached. */
  detach: boolean;
  /** The worktree already holding `ref`, which makes the checkout impossible. */
  heldBy: string | null;
};

/**
 * Where Goto on a commit lands, and what stops it.
 *
 * The row's button, the panel's button, and the keyboard shortcut share this one function,
 * because each has to reach the same commit and refuse for the same reason. The row never
 * disabled its button, so Goto on a branch that another worktree held showed git's refusal as
 * a red message.
 *
 * A commit with one branch checks that branch out. Any other commit, with no branch or with
 * several and no reason to prefer one, checks out the sha and detaches HEAD. No worktree can
 * block that, because git binds branches to worktrees, not commits.
 */
export function gotoTarget(commit: UICommit): GotoTarget {
  const [only, ...rest] = commit.branchDetails ?? [];
  if (only === undefined || rest.length) {
    return { ref: commit.sha, detach: true, heldBy: null };
  }
  return { ref: only.name, detach: false, heldBy: only.worktree };
}

/** What a Goto button's tooltip says: where it lands, or why it cannot. */
export function gotoDescription(commit: UICommit): string {
  const { ref, detach, heldBy } = gotoTarget(commit);
  if (heldBy) {
    return `${ref} is checked out in ${heldBy}`;
  }
  return detach
    ? `Check out ${commit.shortSha}, leaving HEAD detached`
    : `Check out ${ref}`;
}

/**
 * The commit message split the way the editor shows it: subject on one line, the rest
 * below. `body` from git repeats the subject, so the editor would otherwise open with it
 * printed twice.
 */
export function splitMessage(commit: UICommit): {
  subject: string;
  body: string;
} {
  const body = commit.body.startsWith(commit.subject)
    ? commit.body.slice(commit.subject.length).replace(/^\n+/, "")
    : commit.body;
  return { subject: commit.subject, body };
}
