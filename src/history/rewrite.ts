/**
 * `rewrite` holds the history edits that never touch the working tree.
 *
 * Reword, absorb, fold, and split of a mid-stack commit are all pure object-graph operations.
 * Every tree is either reused verbatim or computed beforehand, so `commit-tree` can rebuild
 * the affected commits and their descendants without a checkout, and no conflict can occur.
 * Only the refs move afterwards, in one atomic transaction.
 */
import { GitError, GitRunner } from "#git/runner";
import { RawCommit, RawData } from "#git/snapshot";
import { authorEnvironment, withNewline } from "#history/objects";

export type RewordResult = {
  newSha: string;
  /** Old sha -> new sha for every commit the rewrite recreated. */
  rewritten: Map<string, string>;
};

/**
 * What an edit changes about the stack being rebuilt. A commit that none of these fields
 * names is recreated verbatim, and only because a commit below it moved.
 */
export type StackEdits = {
  /** New tree per commit, for the edits that change content: absorb and amend. */
  treeBySha?: Map<string, string>;
  /** New message per commit, for the edit that changes wording: reword. */
  messageBySha?: Map<string, string>;
  /**
   * Commits that the caller rewrote itself, as old sha -> new sha. Fold maps both folded
   * commits to the one combined commit, and split maps the original to its second half. The
   * normal pass then re-parents every commit above onto the new commit.
   */
  presetRewrites?: Map<string, string>;
};

/**
 * Recreate every commit that an edit changes or moves, then move the refs onto the results.
 *
 * Reword, absorb, fold, and split differ only in what they pass in. Reword keeps every tree
 * and changes a message. Absorb and amend keep every message and change trees. Fold and split
 * rewrite one commit themselves, and `rebuildStack` recreates the commits above it. None of
 * them can conflict, because each commit's content is computed and not replayed, so they
 * share this path.
 */
export async function rebuildStack(
  git: GitRunner,
  snapshot: RawData,
  edits: StackEdits = {}
): Promise<Map<string, string>> {
  const { treeBySha, messageBySha, presetRewrites } = edits;
  // Oldest first, so a commit's parents are rewritten before the commit itself.
  const oldestFirst = [...snapshot.commits].reverse();
  const rewritten = new Map(presetRewrites);

  for (const commit of oldestFirst) {
    // The caller already rewrote a preset commit, so recreating it here would duplicate it.
    if (presetRewrites?.has(commit.sha)) {
      continue;
    }
    const newTree = treeBySha?.get(commit.sha);
    const newMessage = messageBySha?.get(commit.sha);
    const parentMoved = commit.parents.some(parent => rewritten.has(parent));
    // A commit is recreated when its own content or wording changed, or an ancestor moved.
    if (!newTree && newMessage === undefined && !parentMoved) {
      continue;
    }

    const parentArguments = commit.parents.flatMap(parent => [
      "-p",
      rewritten.get(parent) ?? parent,
    ]);
    const newSha = await git.run(
      ["commit-tree", newTree ?? `${commit.sha}^{tree}`, ...parentArguments],
      {
        input: withNewline(newMessage ?? commit.body),
        env: authorEnvironment(commit),
      }
    );
    rewritten.set(commit.sha, newSha);
  }

  await moveRefs(git, oldestFirst, rewritten, snapshot);
  return rewritten;
}

/**
 * Rewrite `targetSha`'s message, and recreate its descendants on top.
 *
 * Takes the snapshot that the caller already read, and does not read the repository again.
 * The controller reads `RawData` to draw the tree, and a second read straight after would
 * walk the entire history again and learn nothing new.
 */
export async function rewordCommit(
  git: GitRunner,
  snapshot: RawData,
  targetSha: string,
  newMessage: string
): Promise<RewordResult> {
  if (!snapshot.commits.some(commit => commit.sha === targetSha)) {
    throw new GitError(
      "Commit is not a local-only commit (already on trunk?) — refusing to rewrite.",
      "reword"
    );
  }
  const rewritten = await rebuildStack(git, snapshot, {
    messageBySha: new Map([[targetSha, newMessage]]),
  });
  return { newSha: rewritten.get(targetSha)!, rewritten };
}

/**
 * Repoint every affected branch (and a detached HEAD) in one transaction.
 *
 * Each update names the ref's old value, so a branch that someone moved in the meantime
 * aborts the whole batch, and their work is not overwritten. `update-ref --stdin` is atomic,
 * so a failure leaves every ref untouched, and the stack is never half-rewritten.
 */
async function moveRefs(
  git: GitRunner,
  commits: RawCommit[],
  rewritten: Map<string, string>,
  snapshot: RawData
): Promise<void> {
  const updates: string[] = [];
  for (const commit of commits) {
    const newSha = rewritten.get(commit.sha);
    if (!newSha) {
      continue;
    }
    for (const branch of commit.branches) {
      updates.push(`update refs/heads/${branch}\0${newSha}\0${commit.sha}\0`);
    }
  }
  const headSha = rewritten.get(snapshot.headSha);
  if (!snapshot.headBranch && headSha) {
    updates.push(
      `option no-deref\0`,
      `update HEAD\0${headSha}\0${snapshot.headSha}\0`
    );
  }
  if (!updates.length) {
    return;
  }
  await git.run(["update-ref", "--stdin", "-z"], { input: updates.join("") });
}
