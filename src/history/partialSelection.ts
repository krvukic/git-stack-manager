/**
 * `partialSelection` commits some of a file's changed lines and leaves the rest uncommitted.
 *
 * The model is Sapling's: every changed line starts chosen, and the reader unticks the lines
 * that stay behind. So a selection records the lines left out, and the common case, a file
 * taken whole, is an empty selection.
 *
 * Every function here is pure: no git and no I/O. The rebuilt content comes from the two
 * blobs, not from the diff's text, because the diff has lost bytes. It was decoded as UTF-8,
 * and its lines have no endings. The diff only gives which line goes where. This module
 * compares the diff's text with the blobs. It refuses a diff that no longer describes the
 * blobs, and applies nothing from it.
 *
 * Blobs arrive as latin1 strings, one character per byte, so a file that is not UTF-8 keeps
 * its bytes.
 */
import { createHash } from "crypto";
import type { DiffLine, FileDiff } from "#git/diff";

/** The lines left out of one file, as the webview sends them. */
export type LineSelection = {
  path: string;
  /** `fingerprintOf` the diff that the lines were chosen from. */
  fingerprint: string;
  /** Old-side numbers of removed lines left out, which the file keeps. */
  excludedRemovals: number[];
  /** New-side numbers of added lines left out, which stay uncommitted. */
  excludedAdditions: number[];
};

/** A working-copy file's diff, with what the webview needs to choose its lines. */
export type WorkingFileDiff = FileDiff & {
  fingerprint: string;
  /** Why the file goes in whole, or null when its lines can be chosen. */
  wholeFileReason: string | null;
};

/**
 * A digest of everything that a selection depends on, so a file that was edited after its
 * lines were chosen is detected and not committed.
 *
 * The digest covers the parsed diff and not the file's bytes, because the reader chose from
 * the diff. It covers the line numbers, the texts, and the end-of-file markers, which is
 * everything that `buildSelectedContent` reads.
 */
export function fingerprintOf(file: FileDiff): string {
  return createHash("sha1")
    .update(
      JSON.stringify([
        file.status,
        file.oldPath ?? null,
        file.mode,
        file.note,
        file.hunks,
      ])
    )
    .digest("hex");
}

/**
 * Attach the fingerprint and the whole-file reason to each file.
 *
 * A path listed twice is a type change: git diffs a file that became a symbolic link as a
 * deletion and an addition. Neither half alone describes the change, so the file goes in
 * whole.
 */
export function describeWorkingFiles(files: FileDiff[]): WorkingFileDiff[] {
  const listings = new Map<string, number>();
  for (const file of files) {
    listings.set(file.path, (listings.get(file.path) ?? 0) + 1);
  }
  return files.map(file => ({
    ...file,
    fingerprint: fingerprintOf(file),
    wholeFileReason:
      (listings.get(file.path) ?? 0) > 1
        ? "Changed type, so it goes in whole."
        : wholeFileReason(file),
  }));
}

/**
 * Why a file's lines cannot be chosen, or null when they can.
 *
 * Each refusal is for a file whose change is not a list of lines. A deletion or a rename is
 * one event. Git diffs a symbolic link and a submodule as text that is not their content. A
 * file with no hunks has nothing to choose from.
 */
export function wholeFileReason(file: FileDiff): string | null {
  if (file.status === "D") {
    return "Deleted, so it goes in whole.";
  }
  if (file.status === "R") {
    return "Renamed, so it goes in whole.";
  }
  if (file.status === "C") {
    return "Copied, so it goes in whole.";
  }
  if (file.mode === "120000") {
    return "A symbolic link, so it goes in whole.";
  }
  if (file.mode === "160000") {
    return "A submodule, so it goes in whole.";
  }
  if (!file.hunks.length) {
    return "No lines to choose, so it goes in whole.";
  }
  return null;
}

/**
 * The file as it would read with only the chosen lines applied to HEAD's version.
 *
 * Git's hunks settle every line. A chosen addition comes from the working file, an unchosen
 * removal keeps HEAD's line, and every line outside the hunks is HEAD's. `head` and `working`
 * are the two blobs as latin1. `working` is the blob after git's clean filters, because those
 * are the bytes that the diff numbered.
 */
export function buildSelectedContent(options: {
  file: FileDiff;
  head: string;
  working: string;
  selection: LineSelection;
}): string {
  const { file, selection } = options;
  const headLines = splitKeepingEnds(options.head);
  const workingLines = splitKeepingEnds(options.working);
  const excludedRemovals = new Set(selection.excludedRemovals);
  const excludedAdditions = new Set(selection.excludedAdditions);
  requireListed(file, excludedRemovals, excludedAdditions);

  const kept: string[] = [];
  // The next HEAD line to copy, numbered from one as git numbers them.
  let next = 1;
  const copyThrough = (last: number) => {
    if (last < next - 1 || last > headLines.length) {
      throw staleSelection(file.path);
    }
    kept.push(...headLines.slice(next - 1, last));
    next = last + 1;
  };

  for (const hunk of file.hunks) {
    // A hunk with no old lines names the line that it follows. Any other hunk names its
    // first line.
    const touchesOld = hunk.lines.some(line => line.kind !== "add");
    copyThrough(touchesOld ? hunk.oldStart - 1 : hunk.oldStart);
    for (const line of hunk.lines) {
      if (line.kind === "add") {
        const text = lineAt(workingLines, line.newNumber, line, file.path);
        if (line.newNumber !== null && !excludedAdditions.has(line.newNumber)) {
          kept.push(text);
        }
        continue;
      }
      if (line.oldNumber !== next) {
        throw staleSelection(file.path);
      }
      const text = lineAt(headLines, line.oldNumber, line, file.path);
      next++;
      if (line.kind === "context" || excludedRemovals.has(line.oldNumber)) {
        kept.push(text);
      }
    }
  }
  copyThrough(headLines.length);
  return joinLines(kept);
}

/** Split into lines that keep their endings, so joining them restores the bytes exactly. */
export function splitKeepingEnds(content: string): string[] {
  return content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/**
 * Join kept lines, and add an ending to a line that lacks one when another line follows it.
 *
 * Only a file's last line can lack an ending. Without the added ending, HEAD's unterminated
 * last line and a line added after it would join into one line.
 */
function joinLines(lines: string[]): string {
  const last = lines.length - 1;
  return lines
    .map((line, index) =>
      index < last && !line.endsWith("\n") ? `${line}\n` : line
    )
    .join("");
}

/**
 * Requires every excluded number to name a line that the diff changed. A number that names no
 * such line means that the selection was made against another diff.
 */
function requireListed(
  file: FileDiff,
  excludedRemovals: Set<number>,
  excludedAdditions: Set<number>
): void {
  const removals = new Set<number>();
  const additions = new Set<number>();
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "del" && line.oldNumber !== null) {
        removals.add(line.oldNumber);
      } else if (line.kind === "add" && line.newNumber !== null) {
        additions.add(line.newNumber);
      }
    }
  }
  const unlisted =
    [...excludedRemovals].some(number => !removals.has(number)) ||
    [...excludedAdditions].some(number => !additions.has(number));
  if (unlisted) {
    throw staleSelection(file.path);
  }
}

/** The blob line that a diff line names. Throws when its text is not the text the diff shows. */
function lineAt(
  lines: string[],
  number: number | null,
  line: DiffLine,
  path: string
): string {
  const raw = number === null ? undefined : lines[number - 1];
  if (raw === undefined || !sameText(raw, line.text)) {
    throw staleSelection(path);
  }
  return raw;
}

/**
 * Whether a latin1 blob line holds the text that a diff line shows.
 *
 * `sameText` decodes the blob line the way the diff was decoded, so an invalid UTF-8 byte
 * becomes the same replacement character on both sides. `sameText` ignores a trailing carriage
 * return. A clean filter that converts line endings removes it from the blob, but the diff of
 * an untracked file is read from disk and still has it.
 */
function sameText(raw: string, text: string): boolean {
  const content = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
  const decoded = Buffer.from(content, "latin1").toString("utf8");
  return withoutCarriageReturn(decoded) === withoutCarriageReturn(text);
}

function withoutCarriageReturn(text: string): string {
  return text.endsWith("\r") ? text.slice(0, -1) : text;
}

/** The refusal for a selection made against a diff that no longer describes the file. */
export function staleSelection(path: string): Error {
  return new Error(
    `${path} changed after its lines were chosen. Choose them again.`
  );
}
