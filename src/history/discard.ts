/**
 * `discard` throws one working-copy change away, as Source Control's per-file revert does.
 *
 * The status letter has no part in the choice of commands. A discard has to handle every
 * letter: modified, added, deleted, renamed, and type-changed, staged or not. All of them
 * reduce to one question: does HEAD have a version of this path? If HEAD does,
 * `checkout HEAD --` puts both the index and the working tree back to that version, which
 * covers a modification and a deletion in one command. If HEAD does not, the path exists only
 * because someone created it, so `discardPaths` removes it from the index and then from the
 * working tree. A switch on the letter would need a case per letter, and would still be wrong
 * for the pairs that git reports together.
 *
 * A rename shows the pairing. Git reports `R` against the *new* path, and HEAD only knows the
 * old one. Discarding the new path alone would restore nothing and leave the file missing, so
 * `oldPath` joins the target list and `discardPaths` restores it.
 *
 * Nothing here can be undone, and that is deliberate: `UndoHistory` restores refs, and a
 * discard moves no ref. The content is gone once git overwrites the working tree, which is
 * why the UI confirms first.
 */
import { uniqueSorted } from "#core/values";
import { GitError, GitRunner } from "#git/runner";
import { FileChange, RawData } from "#git/snapshot";

export type DiscardResult = {
  /** Paths put back to the content HEAD holds. */
  restored: string[];
  /** Paths removed from the working tree, because HEAD has no version of them. */
  removed: string[];
};

/**
 * Discard `paths`, which must name changes that the snapshot reports.
 *
 * The restore runs before the removal, so a `checkout` that fails on a locked file stops
 * before `discardPaths` deletes anything.
 */
export async function discardPaths(
  git: GitRunner,
  snapshot: RawData,
  paths: string[]
): Promise<DiscardResult> {
  const changes = requireDiscardable(snapshot, paths);
  const targets = uniqueSorted(
    changes.flatMap(change =>
      change.oldPath ? [change.path, change.oldPath] : [change.path]
    )
  );
  const inHead = await pathsInHead(git, targets);
  const restored = targets.filter(path => inHead.has(path));
  const removed = targets.filter(path => !inHead.has(path));

  if (restored.length) {
    // One command restores both the index and the working tree. A discard that left the
    // staged copy behind would draw the file as still changed as soon as the panel refreshed.
    await git.run(["checkout", "HEAD", "--", ...restored]);
  }
  if (removed.length) {
    // `clean` deletes only what git does not track, so a staged addition has to leave the
    // index first. `--ignore-unmatch` lets a path that was never staged share the command.
    await git.run([
      "rm",
      "-q",
      "--cached",
      "--ignore-unmatch",
      "--",
      ...removed,
    ]);
    // `-d` covers an untracked *directory*. `status` reports one as a single entry with a
    // trailing slash, and `clean` without `-d` does not descend into it.
    await git.run(["clean", "-q", "-fd", "--", ...removed]);
  }
  return { restored, removed };
}

/**
 * The subset of `paths` that HEAD holds a version of.
 *
 * One `ls-tree` reads them all, in place of a probe per path. It runs through `tryRun`,
 * because a repository with no commit yet has no HEAD to read. Every change there is an
 * addition, so an empty result is correct and not an error.
 */
async function pathsInHead(
  git: GitRunner,
  paths: string[]
): Promise<Set<string>> {
  const output = await git.tryRun([
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    "HEAD",
    "--",
    ...paths,
  ]);
  return new Set((output ?? "").split("\0").filter(Boolean));
}

/**
 * Returns the changes that `paths` names, and refuses anything that a discard must not touch.
 *
 * Discard refuses an unmerged path and does not resolve it to HEAD. `checkout HEAD --` on an
 * unmerged path throws away both sides of the merge *and* git's record that a conflict
 * existed. A reader who meant "undo my edit" would lose the incoming commit's version with no
 * way back. That reader needs to resolve the conflict or abort the rebase, and the banner
 * already offers both.
 */
function requireDiscardable(snapshot: RawData, paths: string[]): FileChange[] {
  const wanted = new Set(paths.filter(path => path.length > 0));
  if (!wanted.size) {
    throw new GitError("Select at least one change to discard.", "discard");
  }
  const changes = snapshot.uncommitted.filter(file => wanted.has(file.path));
  const found = new Set(changes.map(change => change.path));
  const unknown = [...wanted].filter(path => !found.has(path));
  if (unknown.length) {
    throw new GitError(
      `Not an uncommitted change: ${unknown.join(", ")}`,
      "discard"
    );
  }
  const unmerged = changes.filter(change => change.status === "U");
  if (unmerged.length) {
    throw new GitError(
      `${unmerged.map(change => change.path).join(", ")} is still being merged. ` +
        "Resolve the conflict or abort the rebase, because a discard would also throw away " +
        "the other side of the merge.",
      "discard"
    );
  }
  return changes;
}
