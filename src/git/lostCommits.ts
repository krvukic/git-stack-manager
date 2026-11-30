/**
 * Finds the commits that would exist nowhere once one copy of a branch replaces another.
 *
 * Submit force-pushes the local branch over the one on GitHub. That is safe when every commit on
 * GitHub's side is one that the local branch held, or a copy of one. `--force-if-includes`
 * checks only the first half: whether the local branch's reflog reaches the remote commit.
 * GitHub restacks a stack on the server when one of its pull requests merges. The restack
 * makes commits that no local reflog holds, so git refuses a push that would lose nothing.
 * **Take GitHub's version** asks the same question with the sides swapped, before it moves a
 * local branch onto the remote's commit.
 *
 * Submit assumes that each branch has one author, whose checkout is the source of truth. So a
 * commit that only GitHub has is someone else's work, and a push over it would lose that work.
 *
 * A commit counts as a copy when either test passes:
 *
 *   - Its change is already on the side that stays. Applying the commit's change to that side,
 *     in memory, leaves that side's tree as it was.
 *   - It is a rebase of a commit that the side that stays held. GitHub's restack keeps the
 *     author, the author date, and the message, which find the candidate in the reflog.
 *     Replaying the candidate onto the commit's parent has to reproduce the commit's tree, so
 *     a commit that someone amended on GitHub does not pass.
 *
 * Both tests compare trees, not patch identifiers. A patch identifier hashes the diff with its
 * context lines. So a trunk change two lines above a commit's own change gives GitHub's copy
 * and the local copy different identifiers.
 *
 * Neither test needs a working tree. Each is one `git merge-tree` per commit tested, and they
 * run only when the reflog does not already hold the commit.
 */
import { FIELD_SEPARATOR, GitRunner, RECORD_SEPARATOR } from "#git/runner";

/** A commit that the side that stays never held, with what a refusal needs to name it. */
export type ReplacedCommit = {
  sha: string;
  subject: string;
  authorName: string;
  /** The whole message, which a copy can carry under different wording. */
  message: string;
};

/**
 * The commits on the side that goes, which the side that stays never held, newest first. When
 * both lists are empty, git's own reflog check passes.
 */
export type Replacement = {
  /** The ones that exist nowhere else. */
  lost: ReplacedCommit[];
  /** The ones that are copies of the other side's work. */
  copies: ReplacedCommit[];
};

type CommitRecord = {
  sha: string;
  authorName: string;
  authorEmail: string;
  authorDate: string;
  message: string;
};

const RECORD_FORMAT = `${["%H", "%an", "%ae", "%aI", "%B"].join(FIELD_SEPARATOR)}${RECORD_SEPARATOR}`;

function parseRecords(output: string | null): CommitRecord[] {
  return (output ?? "")
    .split(RECORD_SEPARATOR)
    .map(record => record.replace(/^\n/, ""))
    .filter(Boolean)
    .map(record => {
      const [
        sha = "",
        authorName = "",
        authorEmail = "",
        authorDate = "",
        message = "",
      ] = record.split(FIELD_SEPARATOR);
      return { sha, authorName, authorEmail, authorDate, message };
    });
}

/**
 * The tree that results from applying to `ours` the changes that `theirs` made since `base`.
 * Null when the changes conflict or `base` does not exist.
 */
async function mergedTree(
  git: GitRunner,
  { base, ours, theirs }: { base: string; ours: string; theirs: string }
): Promise<string | null> {
  const output = await git.tryRun([
    "merge-tree",
    "--write-tree",
    `--merge-base=${base}`,
    ours,
    theirs,
  ]);
  return output?.split("\n")[0] ?? null;
}

/** Whether `commit` is a rebase of one of `held`: same author, date, and message, same change. */
async function isRebaseOfHeld(
  git: GitRunner,
  commit: CommitRecord,
  held: CommitRecord[]
): Promise<boolean> {
  const candidates = held.filter(
    candidate =>
      candidate.sha !== commit.sha &&
      candidate.authorName === commit.authorName &&
      candidate.authorEmail === commit.authorEmail &&
      candidate.authorDate === commit.authorDate &&
      candidate.message === commit.message
  );
  if (!candidates.length) {
    return false;
  }
  const tree = await git.run(["rev-parse", `${commit.sha}^{tree}`]);
  for (const candidate of candidates) {
    const replayed = await mergedTree(git, {
      base: `${candidate.sha}^`,
      ours: `${commit.sha}^`,
      theirs: candidate.sha,
    });
    if (replayed === tree) {
      return true;
    }
  }
  return false;
}

/**
 * What replacing `dropped` with `kept` would delete.
 *
 * `kept` is the full name of the ref that stays, because its reflog records which commits
 * that side held. `dropped` is the commit that the other side is on. The commits of `trunkRefs`
 * never count: they belong to trunk on both sides. A trunk ref that does not exist is skipped.
 */
export async function inspectReplacement(
  git: GitRunner,
  {
    kept,
    dropped,
    trunkRefs,
  }: { kept: string; dropped: string; trunkRefs: string[] }
): Promise<Replacement> {
  const held = parseRecords(
    await git.tryRun([
      "log",
      "--walk-reflogs",
      `--format=${RECORD_FORMAT}`,
      kept,
    ])
  );
  // On stdin, because a long-lived branch's reflog can outgrow the argument list.
  const excluded = [
    kept,
    ...trunkRefs,
    ...new Set(held.map(commit => commit.sha)),
  ];
  const neverHeld = (
    await git.run(["rev-list", "--ignore-missing", "--stdin"], {
      input: `${[dropped, ...excluded.map(commit => `^${commit}`)].join("\n")}\n`,
    })
  )
    .split("\n")
    .filter(Boolean);
  if (!neverHeld.length) {
    return { lost: [], copies: [] };
  }

  const keptTree = await git.run(["rev-parse", `${kept}^{tree}`]);
  const records = parseRecords(
    await git.run([
      "log",
      "--no-walk=unsorted",
      `--format=${RECORD_FORMAT}`,
      ...neverHeld,
    ])
  );
  const replacement: Replacement = { lost: [], copies: [] };
  for (const commit of records) {
    const applied = await mergedTree(git, {
      base: `${commit.sha}^`,
      ours: kept,
      theirs: commit.sha,
    });
    const isCopy =
      applied === keptTree || (await isRebaseOfHeld(git, commit, held));
    (isCopy ? replacement.copies : replacement.lost).push({
      sha: commit.sha,
      subject: commit.message.split("\n")[0] ?? "",
      authorName: commit.authorName,
      message: commit.message.trim(),
    });
  }
  return replacement;
}
