/**
 * `fold` combines a commit with its parent.
 *
 * Like reword and absorb, fold is a computed rewrite and not a replay. The combined commit
 * keeps the *upper* commit's tree, which already is the result of applying both changes. So a
 * fold cannot conflict, needs no checkout, and takes one `commit-tree` plus the usual atomic
 * ref move.
 *
 * The subtle part is which commit remains. Git's own `rebase --squash` keeps the lower commit
 * and discards the upper commit's identity. Fold removes the lower commit, and moves its
 * branch pointer up to the combined commit. That matches how a branch-per-commit stack reads:
 * folding "add tests" into "add feature" should leave one branch, named for the work, not for
 * the tests.
 */
import { GitError, GitRunner } from "#git/runner";
import { RawData } from "#git/snapshot";
import { authorEnvironment, withNewline } from "#history/objects";
import { rebuildStack } from "#history/rewrite";

export type FoldResult = {
  /** Sha of the combined commit. */
  newSha: string;
  /** Branches that ended up on the combined commit. */
  branches: string[];
};

/**
 * Fold `sha` into its parent, keeping `sha`'s tree and both messages.
 *
 * Refuses when the parent is not a local commit: a commit on trunk is not ours to rewrite.
 * Also refuses when the parent has other local children, because "fold downwards" then has no
 * single meaning, and the sibling would silently lose its base.
 */
export async function foldIntoParent(
  git: GitRunner,
  snapshot: RawData,
  sha: string
): Promise<FoldResult> {
  const bySha = new Map(snapshot.commits.map(commit => [commit.sha, commit]));
  const commit = bySha.get(sha);
  if (!commit) {
    throw new GitError(
      "Commit is not a local commit — nothing to fold.",
      "fold"
    );
  }

  const parentSha = commit.parents[0];
  const parent = parentSha ? bySha.get(parentSha) : undefined;
  // The test on the sha, beside the test on the commit, narrows `parentSha` to a string for
  // the sibling scan and the rewrite map below. A root commit has no parent to fold into.
  if (parentSha === undefined || !parent) {
    throw new GitError(
      "The commit below is already on trunk, so Fold has no local commit to fold into.",
      "fold"
    );
  }
  if (commit.parents.length > 1) {
    throw new GitError("Cannot fold a merge commit.", "fold");
  }

  const siblings = snapshot.commits.filter(
    candidate => candidate.sha !== sha && candidate.parents.includes(parentSha)
  );
  if (siblings.length) {
    const names = siblings.flatMap(sibling => sibling.branches).join(", ");
    throw new GitError(
      `The commit below is a fork point${names ? ` (also the base of ${names})` : ""}, ` +
        "so folding into it would move the ground under the other branch. Rebase that branch first.",
      "fold"
    );
  }

  // The upper tree already contains both changes, so no merge is needed.
  const message = combineMessages(parent.body, commit.body);
  const grandparents = parent.parents.flatMap(ancestor => ["-p", ancestor]);
  const combined = await git.run(
    ["commit-tree", `${sha}^{tree}`, ...grandparents],
    {
      input: withNewline(message),
      // The combined change is the lower commit's work, extended, so it keeps the lower
      // commit's authorship and not the upper commit's.
      env: authorEnvironment(parent),
    }
  );

  // Both folded commits now map to the combined commit, so `rebuildStack` re-parents every
  // commit above onto it and moves both branch pointers there.
  const rewritten = await rebuildStack(git, snapshot, {
    presetRewrites: new Map([
      [parentSha, combined],
      [sha, combined],
    ]),
  });

  const newSha = rewritten.get(sha) ?? combined;
  const branches = [...parent.branches, ...commit.branches];
  return { newSha, branches };
}

/**
 * Join two commit messages in the order a person would read them: the lower commit's message
 * first, then the upper commit's, with a blank line between. `combineMessages` drops duplicate
 * text, because folding a `fixup!`-style commit into its target is common, and a repeated
 * subject reads badly.
 */
function combineMessages(lower: string, upper: string): string {
  const first = lower.trim();
  const second = upper.trim();
  if (!second || first === second) {
    return first;
  }
  if (first.includes(second)) {
    return first;
  }
  return `${first}\n\n${second}`;
}
