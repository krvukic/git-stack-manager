/**
 * `objects` holds the object-database primitives that the computed rewrites share.
 *
 * Reword, absorb, amend, fold, and split all build commits without checking anything out. They
 * write blobs and trees, then pass a tree to `commit-tree`. The two shared pieces fail without
 * an error when a caller gets them wrong. A rewrite that borrows the real index discards
 * whatever the user staged, and a rewrite with no author environment stamps the commit with the
 * committer's name and the current time.
 */
import { rmSync } from "fs";
import { GitRunner } from "#git/runner";

/** The author fields that `commit-tree` needs, so a rewritten commit keeps its authorship. */
export function authorEnvironment(commit: {
  authorName: string;
  authorEmail: string;
  authorDate: string;
}): NodeJS.ProcessEnv {
  return {
    GIT_AUTHOR_NAME: commit.authorName,
    GIT_AUTHOR_EMAIL: commit.authorEmail,
    GIT_AUTHOR_DATE: commit.authorDate,
  };
}

/** End a message with a newline, which is the form that git stores commit messages in. */
export function withNewline(message: string): string {
  return message.endsWith("\n") ? message : `${message}\n`;
}

/**
 * Run `build` against a scratch index, then delete that index however `build` ends.
 *
 * The real index holds whatever the user staged, and `read-tree` overwrites it, so a rewrite
 * that borrowed the real index would silently discard the staged work. `name` separates the
 * edits: absorb, amend, and split each get their own file, so two edits that run at once
 * cannot read each other's entries.
 */
export async function withScratchIndex<T>(
  git: GitRunner,
  name: string,
  build: (environment: NodeJS.ProcessEnv) => Promise<T>
): Promise<T> {
  const indexFile = `${await gitDirectory(git)}/${name}`;
  try {
    return await build({ GIT_INDEX_FILE: indexFile });
  } finally {
    rmSync(indexFile, { force: true });
  }
}

/**
 * Write `content` into the object database and return the blob it became.
 *
 * No clean filter runs. `hash-object --stdin` stores the bytes that it receives, which suits a
 * caller that built the content itself.
 */
export function writeBlob(
  git: GitRunner,
  content: string | Buffer
): Promise<string> {
  return git.run(["hash-object", "-w", "--stdin"], { input: content });
}

/**
 * Read objects by name in one `cat-file --batch`, as bytes. A name is a blob sha or
 * `<commit>:<path>`.
 *
 * Returns null for a name that resolves to nothing, such as a path that its commit does not
 * have. Returns bytes and not text, because decoding the batch as UTF-8 would corrupt a blob
 * that is not UTF-8.
 */
export async function readObjects(
  git: GitRunner,
  names: string[]
): Promise<Array<Buffer | null>> {
  if (!names.length) {
    return [];
  }
  const output = await git.runBinary(
    ["cat-file", "--batch"],
    names.map(name => `${name}\n`).join("")
  );
  const results: Array<Buffer | null> = [];
  let offset = 0;
  while (results.length < names.length && offset < output.length) {
    const newline = output.indexOf("\n", offset);
    if (newline < 0) {
      break;
    }
    const header = output.toString("utf8", offset, newline);
    offset = newline + 1;
    // A name that resolves to nothing yields "<name> missing" and no payload.
    if (/missing$/.test(header)) {
      results.push(null);
      continue;
    }
    const size = parseInt(header.split(" ").at(-1) ?? "0", 10);
    results.push(output.subarray(offset, offset + size));
    offset += size + 1; // payload plus trailing newline
  }
  while (results.length < names.length) {
    results.push(null);
  }
  return results;
}

/**
 * Record a blob in the scratch index at `path`, under the mode it should keep.
 *
 * `stageBlob` is separate from `writeBlob`, because the caller does not always know the mode
 * when it writes the blob. Absorb reads the mode from the commit that it rewrites, between
 * writing the blob and staging it.
 */
export async function stageBlob(
  git: GitRunner,
  environment: NodeJS.ProcessEnv,
  entry: { path: string; mode: string; blob: string }
): Promise<void> {
  await git.run(
    [
      "update-index",
      "--add",
      "--cacheinfo",
      `${entry.mode},${entry.blob},${entry.path}`,
    ],
    { env: environment }
  );
}

/** The mode that `path` has in `sha`'s tree, so a rewrite preserves an executable bit. */
export async function fileMode(
  git: GitRunner,
  sha: string,
  path: string
): Promise<string> {
  const entry = await git.tryRun(["ls-tree", sha, "--", path]);
  return entry?.split(/\s/)[0] || "100644";
}

/** The directory that holds a scratch index: one per worktree, and deleted with the repository. */
async function gitDirectory(git: GitRunner): Promise<string> {
  return (
    await git.run(["rev-parse", "--path-format=absolute", "--git-dir"])
  ).trim();
}
