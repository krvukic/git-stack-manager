/**
 * `commit` turns working-copy changes into a new commit, or folds them into one that already
 * exists.
 *
 * Both operations take an explicit path list, because the tree's checkboxes exist to choose
 * what goes in. Two of git's behaviours shape the implementation:
 *
 *   1. `git commit -- <paths>` matches only paths that git already tracks. An untracked file
 *      fails the whole commit with "pathspec did not match any file(s) known to git". So
 *      `stage` runs `git add` on every path first. That also stages a deletion, so one code
 *      path covers modify, add, and delete.
 *   2. A pathspec commit ignores whatever else is staged, and leaves it staged. So the commit
 *      can run against a dirty index without saving and restoring it, and the files that a
 *      user did not tick keep their exact index state.
 *
 * The target's position splits amending in two. An amend of HEAD uses git's own
 * `commit --amend`, which is one process and keeps the reflog entry that a person would
 * expect. A commit deeper in the stack cannot use it. `--amend` rewrites HEAD's parentage and
 * would orphan every descendant, so `amendIntoAncestor` rebuilds the target and every commit
 * above it. `absorb` works out by line ownership where each hunk goes. An amend puts the
 * change where the user pointed, and refuses when that would rewrite a later commit's lines.
 *
 * A file whose lines were only partly chosen cannot go through a pathspec commit, which takes
 * each path whole from the working tree. When any such file is in the selection,
 * `commitFromScratchIndex` makes the commit from a scratch index. `chosenChanges` describes
 * how.
 *
 * A new commit can also start a branch. `createBranch` owns both the branch creation and
 * the rule for when a commit needs one.
 */
import { GitError, GitRunner } from "#git/runner";
import { RawData } from "#git/snapshot";
import { amendIntoAncestor } from "#history/amendIntoAncestor";
import { stageChosenChanges } from "#history/chosenChanges";
import { commitBranchRefusal, withNewBranch } from "#history/createBranch";
import { withScratchIndex } from "#history/objects";
import { LineSelection } from "#history/partialSelection";

/** The chosen changes: whole paths, and the lines left out of the partly chosen ones. */
export type ChosenChanges = {
  paths: string[];
  /** One entry per partly chosen file, each also in `paths`. */
  lines?: LineSelection[];
};

export type CommitResult = {
  newSha: string;
  /** Paths that went into the commit, in the order they were given. */
  committed: string[];
  /** Branch created to carry the commit, or null when the commit extended HEAD's branch. */
  branch: string | null;
};

export type AmendResult = {
  newSha: string;
  committed: string[];
  /** Old sha -> new sha for every commit that the amend recreated. */
  rewritten: Map<string, string>;
};

/**
 * Stage `paths` and commit them as a new child of HEAD.
 *
 * `branch` starts a branch at HEAD first, so the commit lands there and does not advance
 * whatever HEAD was on. `branch` is required when `commitBranchRefusal` names a reason, which
 * is trunk or a detached HEAD. Otherwise it is optional, and a commit without it extends the
 * current branch.
 *
 * The message goes in on stdin and not as `-m`, so a subject that contains quotes or newlines
 * needs no escaping and never reaches a shell.
 */
export async function commitPaths(
  git: GitRunner,
  snapshot: RawData,
  {
    paths,
    lines = [],
    message,
    branch,
  }: ChosenChanges & { message: string; branch?: string }
): Promise<CommitResult> {
  const selected = requireSelection(snapshot, paths, "commit");
  requireMessage(message, "commit");
  const partial = requireLines(selected, lines, "commit");
  // Every check runs before the branch is created, so a refused selection changes no refs.
  const refusal = commitBranchRefusal(snapshot);
  if (!branch && refusal) {
    throw new GitError(`Name a branch for this commit: ${refusal}.`, "commit");
  }

  const writeCommit = async () => {
    if (partial.length) {
      await commitFromScratchIndex(
        git,
        { paths: selected, lines: partial },
        ["commit", "--file=-"],
        message
      );
    } else {
      await stage(git, selected);
      // `--only` limits the commit to the pathspec even when other paths are staged. Without
      // it, git commits the whole index whenever a merge is in progress.
      await git.run(["commit", "--only", "--file=-", "--", ...selected], {
        input: message,
      });
    }
  };

  if (branch) {
    await withNewBranch(git, snapshot, branch, writeCommit);
  } else {
    await writeCommit();
  }
  return {
    newSha: await git.run(["rev-parse", "HEAD"]),
    committed: selected,
    branch: branch ?? null,
  };
}

/**
 * Commit the chosen changes from a scratch index, then make the real index match the result.
 *
 * `commitArguments` is either a new commit or an amend of HEAD. Both read the scratch index
 * through `GIT_INDEX_FILE`, and both keep git's hooks and reflog. The reset afterwards does to
 * the real index what `--only` would have done. Each committed path now matches the new HEAD,
 * so a partly committed file shows its remainder as an unstaged change, and every other path
 * keeps whatever was staged.
 */
async function commitFromScratchIndex(
  git: GitRunner,
  chosen: { paths: string[]; lines: LineSelection[] },
  commitArguments: string[],
  message = ""
): Promise<void> {
  // A merge in progress would make this a merge commit whose tree holds none of the merge.
  // A pathspec commit refuses the same case with "cannot do a partial commit during a merge".
  if (await git.succeeds(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])) {
    throw new GitError(
      "Finish or abort the merge before committing part of a file.",
      "commit"
    );
  }
  await withScratchIndex(git, "gsm-commit-index", async environment => {
    await stageChosenChanges(git, environment, chosen);
    await git.run(commitArguments, { env: environment, input: message });
  });
  await git.run(["reset", "-q", "--", ...chosen.paths]);
}

/**
 * Fold `paths` into an existing commit, keeping its message.
 *
 * `targetSha` defaults to HEAD. `rebuildStack` rewrites a target deeper in the stack, so the
 * branches above it follow and do not stay on the commits that it replaced.
 *
 * The target has to be an ancestor of HEAD. Working-copy content belongs only in a commit that
 * the working copy descends from. Grafting it sideways into another branch put the change in
 * two places at once: the commit had it *and* the file was still dirty. The checkout that
 * clears the working copy reads HEAD, and HEAD never received the change. Sapling has the same
 * rule, and its `amend` only ever targets the commit that you are on.
 */
export async function amendPathsInto(
  git: GitRunner,
  snapshot: RawData,
  { paths, lines = [], targetSha }: ChosenChanges & { targetSha?: string }
): Promise<AmendResult> {
  const selected = requireSelection(snapshot, paths, "amend");
  const partial = requireLines(selected, lines, "amend");
  const target = targetSha ?? snapshot.headSha;
  if (target !== snapshot.headSha) {
    if (!snapshot.commits.some(commit => commit.sha === target)) {
      throw new GitError(
        "Commit is not a local-only commit (already on trunk?) — refusing to amend into it.",
        "amend"
      );
    }
    if (
      !(await git.succeeds(["merge-base", "--is-ancestor", target, "HEAD"]))
    ) {
      throw new GitError(
        "That commit is not in the stack you have checked out. Goto it first, then amend.",
        "amend"
      );
    }
    const { newSha, rewritten } = await amendIntoAncestor(
      git,
      snapshot,
      { paths: selected, lines: partial },
      target
    );
    return { newSha, committed: selected, rewritten };
  }
  if (partial.length) {
    await commitFromScratchIndex(git, { paths: selected, lines: partial }, [
      "commit",
      "--amend",
      "--no-edit",
    ]);
  } else {
    await stage(git, selected);
    await git.run([
      "commit",
      "--amend",
      "--no-edit",
      "--only",
      "--",
      ...selected,
    ]);
  }
  return {
    newSha: await git.run(["rev-parse", "HEAD"]),
    committed: selected,
    rewritten: new Map(),
  };
}

/** Stage each path, so an untracked file and a deletion both become committable. */
async function stage(git: GitRunner, paths: string[]): Promise<void> {
  // `--all` covers a deletion. Without it, git does not stage a removed file, and the
  // pathspec commit would leave the file in the tree.
  await git.run(["add", "--all", "--", ...paths]);
}

/**
 * Reject a selection that is empty, or that names something git does not report as changed.
 * A commit of an unchanged path would otherwise produce an empty commit, and a mistyped path
 * would silently commit nothing.
 */
function requireSelection(
  snapshot: RawData,
  paths: string[],
  action: string
): string[] {
  const selected = paths.filter(path => path.length > 0);
  if (!selected.length) {
    throw new GitError(`Select at least one change to ${action}.`, action);
  }
  const changed = new Set(snapshot.uncommitted.map(file => file.path));
  const unknown = selected.filter(path => !changed.has(path));
  if (unknown.length) {
    throw new GitError(
      `Not an uncommitted change: ${unknown.join(", ")}`,
      action
    );
  }
  return selected;
}

/**
 * Check each partly chosen file against the selection, keeping those with a line left out.
 *
 * The pathspec commit already takes a file with nothing left out whole. A file with chosen lines
 * that no selection names would lose those lines silently, and one listed twice would leave it
 * unclear which choice applies, so `requireLines` refuses both.
 */
function requireLines(
  selected: string[],
  lines: LineSelection[],
  action: string
): LineSelection[] {
  const paths = new Set(selected);
  const seen = new Set<string>();
  for (const selection of lines) {
    if (!paths.has(selection.path) || seen.has(selection.path)) {
      throw new GitError(
        `Chosen lines do not match the selection: ${selection.path}`,
        action
      );
    }
    seen.add(selection.path);
  }
  return lines.filter(
    selection =>
      selection.excludedRemovals.length || selection.excludedAdditions.length
  );
}

function requireMessage(message: string, action: string): void {
  if (!message.trim()) {
    throw new GitError("A commit needs a message.", action);
  }
}
