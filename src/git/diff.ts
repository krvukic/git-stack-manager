/**
 * Reads a commit's changes, or the working copy's, as parsed hunks for anything that displays
 * them.
 *
 * One reader serves three callers with different needs, so it lives here and not inside any
 * of them. The callers are the sidebar's per-file diff, the whole-commit changes overlay, and
 * the VS Code host's diff editor.
 *
 * `history/split.ts` keeps its own reader, because Split needs something narrower. Split
 * skips renames, adds, and deletes on purpose, since a hunk that you cannot choose between is
 * not a change that can be split. This reader reports every file, because a viewer that
 * silently left out a deletion would show a false diff.
 *
 * The parser reads `git diff`'s unified output and does not rebuild a diff from file
 * contents. Reading both blobs and diffing them again would repeat what git already did. It
 * would also disagree with git on the cases that matter: whitespace rules, rename detection,
 * and the "\ No newline at end of file" marker.
 */
import { imageMediaType } from "#core/media";
import { GitRunner } from "#git/runner";

/** One contiguous run of changed lines within a file. */
export type DiffHunk = {
  /** `@@` header as git wrote it, which carries the enclosing function when known. */
  header: string;
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
};

export type DiffLine = {
  kind: "context" | "add" | "del";
  text: string;
  /** Line number in the parent, for context and removed lines. */
  oldNumber: number | null;
  /** Line number in this commit, for context and added lines. */
  newNumber: number | null;
  /**
   * Set on the last line of a side that lacks its final newline, which git marks with
   * "\ No newline at end of file". A commit of part of a file needs the flag, because the
   * result ends in a newline or not depending on which of the two last lines the commit keeps.
   */
  endsWithoutNewline?: true;
};

export type FileDiff = {
  path: string;
  /** Previous path when git detected a rename or copy. */
  oldPath?: string;
  /** M A D R C, matching `FileChange.status`. */
  status: string;
  /**
   * The mode of the new side, such as `100755`, or of the old side for a deletion. Null when git
   * printed none, as for a rename with no change. `120000` is a symbolic link and `160000` a
   * submodule: both diff as text, and neither has lines that can be chosen.
   */
  mode: string | null;
  hunks: DiffHunk[];
  /**
   * The media type that a viewer can draw this file's blobs as. Set when git refused to diff
   * the blobs and the viewer knows the format, which means an image. Null when the hunks show
   * the whole change. Also null when no viewer can draw the format, and then the note is all
   * that a viewer has to show.
   *
   * Derived here because the answer needs two facts: only git knows that the file is binary,
   * and only the path gives the format. A viewer that held just the note could not tell a
   * `.png` apart from a rename that changed nothing.
   */
  previewMediaType: string | null;
  /**
   * Why the file has no hunks: a binary file, or a rename with no content change. Null when
   * the hunks show the whole change. A viewer needs the note to print something other than
   * "no changes" for a file that git listed as changed.
   */
  note: string | null;
  added: number;
  removed: number;
};

export type CommitDiff = {
  sha: string;
  files: FileDiff[];
};

/**
 * The same file list, for changes that no commit holds yet. The missing sha is the only
 * difference that the viewer sees: it has to read an image from disk and not from a blob.
 */
export type WorkingCopyDiff = {
  files: FileDiff[];
};

/**
 * Read the diff between `sha` and its first parent.
 *
 * `--find-renames` reports a moved file as a rename and not as a delete plus an add, which is
 * how both Source Control and Sapling present it. The root commit has no parent to diff
 * against, so `readCommitDiff` compares it with the empty tree. Otherwise the first commit in
 * a repository would show no changes at all.
 */
export async function readCommitDiff(
  git: GitRunner,
  sha: string
): Promise<CommitDiff> {
  // Ask whether a parent exists. Diffing first and reading a failure as "root" would silently
  // report a permissions error or a bad sha as a commit that added every file.
  const hasParent = await git.succeeds([
    "rev-parse",
    "--verify",
    "--quiet",
    `${sha}^`,
  ]);
  const base = hasParent ? `${sha}^` : EMPTY_TREE;
  const output = await git.run([
    "diff",
    "--find-renames",
    "--unified=3",
    // `--no-color` and `--no-ext-diff` keep the user's own config out of the output. Colour
    // codes or a configured external differ would make the output unparseable.
    "--no-color",
    "--no-ext-diff",
    base,
    sha,
  ]);
  return { sha, files: parseUnifiedDiff(output) };
}

/**
 * Git's canonical empty tree. The hash is the same in every repository, so the root commit
 * can be diffed against it without writing an object first.
 */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/**
 * Read every uncommitted change: the working copy against HEAD, staged changes included.
 *
 * `readWorkingCopyDiff` makes two reads, because no single `git diff` covers what the
 * working-copy list shows. `diff HEAD` reports tracked files, the same set that the commit
 * form ticks, and leaves out a file that git has never seen. So `untrackedDiff` builds an
 * untracked file's diff from its bytes.
 *
 * The built diff is what `git diff --no-index` against `/dev/null` would print. With no old
 * side to compare against, every line is an addition, so `untrackedDiff` only has to number
 * the lines. A process per untracked file would gain nothing, and would cost forty processes
 * the first time a build directory escapes the ignore rules.
 *
 * `pathspecs` scope both reads to rows of that list. A row can name a directory, because
 * `git status` collapses a folder of new files into `dir/`. A pathspec handles a directory,
 * and a filename would not.
 */
export async function readWorkingCopyDiff(
  git: GitRunner,
  pathspecs: string[] = []
): Promise<WorkingCopyDiff> {
  const scope = pathspecs.length ? ["--", ...pathspecs] : [];
  // A repository with no commit yet has no HEAD to name, so the diff runs against the empty
  // tree. Every tracked file is then an addition, which is correct.
  const hasHead = await git.succeeds([
    "rev-parse",
    "--verify",
    "--quiet",
    "HEAD",
  ]);
  const tracked = await git.run([
    "diff",
    "--find-renames",
    "--unified=3",
    "--no-color",
    "--no-ext-diff",
    hasHead ? "HEAD" : EMPTY_TREE,
    ...scope,
  ]);
  // Tracked first, then untracked, which is the order that the working-copy list draws its rows in.
  return {
    files: [
      ...parseUnifiedDiff(tracked),
      ...(await untrackedDiffs(git, scope)),
    ],
  };
}

/** Git's own rule for calling a blob binary: a NUL byte among its first 8000 bytes. */
const BINARY_SNIFF_BYTES = 8000;

/**
 * The largest untracked file that the viewer shows, in bytes.
 *
 * The large files are usually untracked: a log, a core dump, or a bundle that no ignore rule
 * has caught. Every line drawn costs the webview a row of its own. A tracked file has no such
 * limit, because git's own diff of a tracked file reports only the lines that changed.
 */
export const UNTRACKED_DIFF_BYTE_LIMIT = 256 * 1024;

async function untrackedDiffs(
  git: GitRunner,
  scope: string[]
): Promise<FileDiff[]> {
  const listed = await git.run([
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    ...scope,
  ]);
  const files: FileDiff[] = [];
  // In sequence, so a directory of new files is read one file at a time. The paths arrive
  // sorted and stay sorted, and only one file is open at any moment.
  for (const path of listed.split("\0").filter(Boolean)) {
    files.push(await untrackedDiff(git, path));
  }
  return files;
}

/** One untracked file as a diff against nothing. */
async function untrackedDiff(git: GitRunner, path: string): Promise<FileDiff> {
  const file: FileDiff = {
    path,
    // `?` is the letter that git's status gives the file, and the one that the row above
    // shows. A `--no-index` diff reports "new file", but nothing has added this file yet.
    status: "?",
    mode: await git.worktreeMode(path),
    hunks: [],
    previewMediaType: null,
    note: null,
    added: 0,
    removed: 0,
  };
  const bytes = await git.readWorktreeFile(path);
  if (!bytes) {
    file.note = "Gone. The file was listed and then could not be read.";
    return file;
  }
  if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
    file.previewMediaType = imageMediaType(path);
    file.note = "Binary file with no text to show.";
    return file;
  }
  if (bytes.length > UNTRACKED_DIFF_BYTE_LIMIT) {
    file.note = `New file, ${Math.round(bytes.length / 1024)} KB, which is too large to show here. Open it instead.`;
    return file;
  }
  const texts = bytes.toString("utf8").split("\n");
  // A trailing newline ends the last line rather than starting an empty one after it.
  if (texts.at(-1) === "") {
    texts.pop();
  }
  if (!texts.length) {
    file.note = "New and empty, with no lines to show.";
    return file;
  }
  const lines: DiffLine[] = texts.map((text, index) => ({
    kind: "add",
    text,
    oldNumber: null,
    newNumber: index + 1,
  }));
  file.added = lines.length;
  file.hunks = [
    {
      // The header that git writes for a file with no old side, so the viewer's gutters show
      // the same numbers here as for a file that a commit added.
      header: `@@ -0,0 +1,${lines.length} @@`,
      oldStart: 0,
      newStart: 1,
      lines,
    },
  ];
  return file;
}

/**
 * Parse unified diff text into per-file hunks.
 *
 * Written as a walk over the lines and not as a regex over the whole text, because a diff's
 * body can contain anything, including lines that look like diff headers. Only the
 * `diff --git` boundary starts a new file, so the walk carries its state explicitly.
 */
export function parseUnifiedDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let file: FileDiff | null = null;
  let hunk: DiffHunk | null = null;
  let oldNumber = 0;
  let newNumber = 0;

  for (const line of text.split("\n")) {
    // `diff --git` is the only line that may start a file, and it is checked first so a
    // body line quoting one cannot. Everything else depends on whether a hunk is open.
    const fileStart = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
    if (fileStart) {
      file = {
        // The pattern matched, so both groups captured. `.*` can capture an empty string but
        // is never absent. The same holds for the two hunk-header groups below.
        path: fileStart[2] ?? "",
        status: "M",
        mode: null,
        hunks: [],
        previewMediaType: null,
        note: null,
        added: 0,
        removed: 0,
      };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) {
      continue;
    }

    // Inside a hunk every line is content, and only its first character gives the side that
    // it belongs to. This test has to run BEFORE the header patterns. A commit that documents
    // diffs contains body lines that begin "+++" and "--- ". Treating those lines as the file
    // headers that they resemble silently dropped them from the additions.
    if (hunk) {
      // "\ No newline at end of file" annotates the line above it and is not a line itself.
      if (line.startsWith("\\")) {
        const annotated = hunk.lines.at(-1);
        if (annotated) {
          annotated.endsWithoutNewline = true;
        }
        continue;
      }
      if (line.startsWith("+")) {
        hunk.lines.push({
          kind: "add",
          text: line.slice(1),
          oldNumber: null,
          newNumber,
        });
        newNumber++;
        file.added++;
        continue;
      }
      if (line.startsWith("-")) {
        hunk.lines.push({
          kind: "del",
          text: line.slice(1),
          oldNumber,
          newNumber: null,
        });
        oldNumber++;
        file.removed++;
        continue;
      }
      if (line.startsWith(" ")) {
        hunk.lines.push({
          kind: "context",
          text: line.slice(1),
          oldNumber,
          newNumber,
        });
        oldNumber++;
        newNumber++;
        continue;
      }
      // Anything else ends the hunk: the next `@@`, the next file's headers, or the
      // blank line that terminates the diff.
      hunk = null;
    }

    const hunkStart = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunkStart) {
      oldNumber = parseInt(hunkStart[1] ?? "0", 10);
      newNumber = parseInt(hunkStart[2] ?? "0", 10);
      hunk = {
        header: line,
        oldStart: oldNumber,
        newStart: newNumber,
        lines: [],
      };
      file.hunks.push(hunk);
      continue;
    }

    // Header lines, in the order that git emits them. Each one matched here sets the mode,
    // the status, or the note, and the rest carry nothing that the parser needs. Reached only
    // outside a hunk, which the `if (hunk)` block above guarantees.
    const mode =
      /^(?:new file mode|deleted file mode|new mode|index \S+) (\d{6})$/.exec(
        line
      );
    if (mode) {
      file.mode = mode[1] ?? null;
    }
    if (line.startsWith("new file")) {
      file.status = "A";
    } else if (line.startsWith("deleted file")) {
      file.status = "D";
    } else if (line.startsWith("rename from ")) {
      file.status = "R";
      file.oldPath = line.slice("rename from ".length);
    } else if (line.startsWith("copy from ")) {
      file.status = "C";
      file.oldPath = line.slice("copy from ".length);
    } else if (line.startsWith("Binary files ")) {
      file.previewMediaType = imageMediaType(file.path);
      file.note = "Binary file with no text to show.";
    }
  }

  for (const parsed of files) {
    if (!parsed.hunks.length && !parsed.note) {
      parsed.note =
        parsed.status === "R" || parsed.status === "C"
          ? "Renamed with no change to its contents."
          : "No textual changes.";
    }
  }
  return files;
}
