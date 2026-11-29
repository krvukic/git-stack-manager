/**
 * `pruneMerged` deletes the local branches whose pull request merged, and reports why the rest
 * stay.
 *
 * A squash or rebase merge puts new commits on trunk, so the merged branch keeps its own
 * commits, and the tree draws them as a row with a merged badge until someone deletes the
 * branch. Deleting the branch takes those commits out of the tree. They stay in the object
 * store, reachable from the reflog, and Undo recreates the branch.
 *
 * A branch holds nothing new when its tip is the exact commit that GitHub reports as the pull
 * request's head. A branch that was amended after the merge, or that gained a commit, points
 * elsewhere, and `pruneMerged` keeps it, because deleting it would lose the only copy of that
 * work. The check runs twice: once against the snapshot, and again inside the deletion,
 * because `update-ref` refuses to delete a ref whose value is not the one it was given.
 *
 * Every kept branch carries its reason, because a merged badge next to a branch that stays
 * would read as a broken setting without one. `pruneMerged` writes the reason once, on
 * `RenderModel.mergedBranches`.
 */
import { errorMessage, shortSha } from "#core/values";
import { GitRunner } from "#git/runner";
import { RawData } from "#git/snapshot";
import { BranchTip, PullRequestStatus } from "#github/pullRequests";

export type MergedBranch = BranchTip & {
  /** Why the branch stays, and what would allow its deletion. Null when it can be deleted. */
  keptReason: string | null;
};

export type MergedDeletion = {
  /** The branches deleted, in the order they were asked for. */
  deleted: string[];
  /** Every merged branch that stayed, each with its reason. */
  kept: MergedBranch[];
};

/**
 * Why `branch` stays, or null when nothing prevents the deletion.
 *
 * The checks run in order of how long each obstacle lasts. A stopped rebase covers the whole
 * repository and moves branches when it finishes, so a deletion now would make it fail. A tip
 * past the merged commit is a property of the branch itself, so `keptReason` checks it before
 * the two transient rules below. Otherwise the reason would tell a reader to check out trunk
 * first, when that still would not allow the deletion.
 */
function keptReason(
  snapshot: RawData,
  branch: BranchTip,
  pullRequest: PullRequestStatus
): string | null {
  if (snapshot.conflict) {
    return "a rebase is stopped — finish or abort it first";
  }
  if (!pullRequest.headSha) {
    return "GitHub reported no head commit for its pull request, so nothing proves the branch unchanged";
  }
  if (pullRequest.headSha !== branch.sha) {
    return `it holds commits its pull request never had (at ${shortSha(branch.sha)}, not the ${shortSha(pullRequest.headSha)} that merged)`;
  }
  if (branch.name === snapshot.headBranch) {
    return "you have it checked out — check out trunk first";
  }
  const worktree = snapshot.heldBranches.get(branch.name);
  if (worktree) {
    // Git refuses to delete it, as git refuses a branch that is checked out here.
    return `another worktree holds it (${worktree})`;
  }
  return null;
}

/**
 * Every branch in the tree whose pull request merged. A branch that is safe to delete has a
 * null reason, and every other branch has its reason.
 *
 * `mergedBranches` walks the snapshot's commits, so it reaches only the branches that the tree
 * drew. A branch that was merged by a merge commit or a fast-forward is already on trunk, so
 * the walk never returns its commit and `mergedBranches` does not list it. Such a branch
 * draws no row to clear either.
 *
 * `mergedBranches` leaves trunk out and does not report it. A fork's trunk can have a merged
 * pull request, and nobody intends to delete the branch that the tree measures everything
 * against.
 */
export function mergedBranches(
  snapshot: RawData,
  pullRequests: Map<string, PullRequestStatus>
): MergedBranch[] {
  return snapshot.commits.flatMap(commit =>
    commit.branches.flatMap(name => {
      const pullRequest = pullRequests.get(name);
      if (pullRequest?.state !== "MERGED" || name === snapshot.trunkBranch) {
        return [];
      }
      const branch = { name, sha: commit.sha };
      return [
        { ...branch, keptReason: keptReason(snapshot, branch, pullRequest) },
      ];
    })
  );
}

/**
 * Delete one batch of branches. Returns git's error message, or null when git deleted every
 * ref.
 *
 * Each `delete` names the sha that the branch should hold, so `update-ref` refuses the whole
 * batch when one branch has moved since the snapshot was read.
 */
async function deleteRefs(
  git: GitRunner,
  branches: BranchTip[]
): Promise<string | null> {
  try {
    await git.run(["update-ref", "--stdin", "-z"], {
      input: branches
        .map(branch => `delete refs/heads/${branch.name}\0${branch.sha}\0`)
        .join(""),
    });
    return null;
  } catch (error: unknown) {
    return errorMessage(error).split("\n")[0] ?? "";
  }
}

/**
 * Delete the merged branches that `requested` names, and return which went and which stayed.
 *
 * An explicit name list lets the automatic path skip a branch that Undo brought back. The
 * automatic path asks only for branches that it has not asked for before, so a branch that
 * the reader restored by hand is not deleted again when the next pull request merges. A
 * requested branch that no longer qualifies is skipped and not refused, because the host owns
 * the rule, and the request may be older than a commit on the branch.
 *
 * The ordinary case runs one `update-ref --stdin` batch. One call per branch runs only after
 * git refuses that batch. The batch used to be the only attempt. One branch that gained a
 * commit between the read and the delete then kept every other branch in the batch, and the
 * webview had already recorded them all as asked for, so they were never offered again. The
 * retry costs an extra process per branch on a path that almost never runs, and limits the
 * refusal to the branch that caused it.
 *
 * Each deleted branch's `branch.<name>` config goes too, as `git branch -D` would remove it.
 * A section left behind gives its old upstream to a branch later created under the same name.
 */
export async function deleteMergedBranches(
  git: GitRunner,
  snapshot: RawData,
  pullRequests: Map<string, PullRequestStatus>,
  requested: string[]
): Promise<MergedDeletion> {
  const merged = mergedBranches(snapshot, pullRequests);
  const kept = merged.filter(branch => branch.keptReason);
  const wanted = new Set(requested);
  const targets = merged.filter(
    branch => !branch.keptReason && wanted.has(branch.name)
  );
  const deleted: string[] = [];
  if (targets.length) {
    const refusal = await deleteRefs(git, targets);
    if (refusal === null) {
      deleted.push(...targets.map(branch => branch.name));
    } else {
      for (const target of targets) {
        const single = await deleteRefs(git, [target]);
        if (single === null) {
          deleted.push(target.name);
        } else {
          kept.push({
            ...target,
            keptReason: `git refused to delete it — ${single}. Refresh and try again.`,
          });
        }
      }
    }
  }
  for (const branch of deleted) {
    // The section is absent for a branch that never had an upstream, and that is not a failure.
    await git.tryRun(["config", "--remove-section", `branch.${branch}`]);
  }
  return { deleted, kept };
}
