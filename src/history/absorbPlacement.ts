/**
 * `absorbPlacement` works out which commit each working-copy hunk belongs to.
 *
 * Every function here is pure and works on arrays. None runs git or does I/O, so unit tests
 * can cover the whole decision table.
 *
 * ## Upstream
 *
 * This module implements the four-case decision of Sapling's `_analysediffchunk`, which
 * Mercurial ships as `hgext/absorb.py`. No code was copied. Sapling is GPL-2.0 and this project
 * is MIT, so the behaviour was reimplemented from the published algorithm, in a different
 * language and over a different data structure. The following upstream sources serve a
 * comparison:
 *
 * - Decision logic (`_analysediffchunk`, `_iscontinuous`, `_optimizefixups`):
 *   https://github.com/facebook/sapling/blob/main/eden/scm/sapling/ext/absorb/__init__.py
 * - The same algorithm in TypeScript, closest to this file:
 *   https://github.com/facebook/sapling/blob/main/addons/isl/src/stackEdit/absorb.ts
 * - The behavioural specification, ported as `test/absorb-placement.test.mjs`:
 *   https://github.com/facebook/sapling/blob/main/eden/scm/tests/test-absorb-filefixupstate.py
 * - Why the linelog structure exists, if the gap check needs revisiting:
 *   https://www.mercurial-scm.org/repo/hg/raw-file/tip/mercurial/helptext/internals/linelog.txt
 *
 * **Keeping in sync:** upstream is stable, so it needs no routine tracking. The decision cases
 * have not changed since the extension landed in Mercurial 4.8 (2018). Re-read upstream when a
 * placement looks wrong, or when adding a capability that upstream already has. Rename
 * following is the notable gap (see `getfilestack`). If the ported test table still passes
 * after such a change, the behaviour still matches.
 *
 * ## The owner array, and why not `git blame`
 *
 * Sapling's absorb builds a *linelog*, an interleaved delta, from one file's revisions across
 * the stack. It then edits that same structure to produce the rewritten contents. This port
 * keeps the part that matters and drops the bytecode. It replays the stack into an array of
 * cells, one per line. Each cell records the commit that introduced the line and the commit
 * that deleted it. Lines deleted mid-stack are NOT dropped. They stay in the array, marked dead
 * from that commit on.
 *
 * The array keeps the deleted lines, and that is why this module does not use `git blame`.
 * Take a base of `x 1 1 2 2 3 3` and a later commit that deletes the two `2` lines. Blame
 * reports the remaining `1` and `3` lines as adjacent with a single owner, and does not show
 * the deletion between them. A tool built on blame absorbs a hunk that spans that seam, which
 * restores or misplaces the deleted lines on the way back through the stack. Sapling's absorb
 * refuses such a hunk through `_iscontinuous`. Here that check is `hasGapBetween`, which reads
 * the dead cells. The dead cells also let `applyFixups` rebuild an ancestor with the lines
 * that it originally had.
 *
 * ## Owner numbering
 *
 * Owner 0 is the base, the commit below the stack, which never changes. Sapling's absorb
 * encodes the base as "linelog rev 1" and guards every case with `rev > 1`. The equivalent
 * here is `owner > 0`. `analyseHunk` declines a hunk that resolves to owner 0, because this
 * tool does not rewrite a commit that is already published.
 *
 * ## What happens to a hunk that cannot be placed
 *
 * Nothing. It stays in the working copy, and the tally reports it. That is absorb's
 * contract, and it is what makes a re-run safe.
 */

/**
 * One line of the file, with the span of stack commits that contained it.
 *
 * A line lives from the commit that introduced it (`owner`) until the commit that deleted it
 * (`deletedBy`, exclusive). The array keeps deleted lines, so a rewritten ancestor gets its
 * original content back, and `hasGapBetween` can find a mid-stack deletion.
 */
export type Cell = {
  owner: number;
  /** Stack index of the commit that removed this line, or null if no commit removed it. */
  deletedBy: number | null;
  text: string;
};

export type OwnerMap = {
  /** Every line that the stack ever held, in tip order, including deleted ones. */
  cells: Cell[];
  /** Indices into `cells` that are present at the tip, ascending. */
  visible: number[];
};

/** Whether a cell is part of `commit`'s content. */
function livesAt(cell: Cell, commit: number): boolean {
  return (
    cell.owner <= commit && (cell.deletedBy === null || commit < cell.deletedBy)
  );
}

/** A unified-diff hunk: replace visible lines [oldStart, oldEnd) with newLines. */
export type Hunk = {
  oldStart: number;
  oldEnd: number;
  newLines: string[];
};

/** One resolved placement: replace [oldStart, oldEnd) in `owner` with `newLines`. */
export type Fixup = {
  owner: number;
  oldStart: number;
  oldEnd: number;
  newLines: string[];
};

export type AnalysisResult = {
  fixups: Fixup[];
  /** Hunks that could not be attributed, with the reason, for the tally. */
  rejected: Array<{ hunk: Hunk; reason: string }>;
};

/**
 * Replay a file's stack revisions into cells, including the cells of deleted lines.
 *
 * `revisions[0]` is the base content (owner 0). Each later entry is the file at that stack
 * commit, and its owner is its 1-based index. `diffLines` supplies the hunks between
 * consecutive revisions.
 */
export function buildOwnerMap(
  revisions: string[][],
  diffLines: (before: string[], after: string[]) => Hunk[]
): OwnerMap {
  const cells: Cell[] = (revisions[0] ?? []).map(text => ({
    owner: 0,
    deletedBy: null,
    text,
  }));

  for (let commit = 1; commit < revisions.length; commit++) {
    // Diff against the lines that this commit's parent held, so hunk indices are positions
    // in the visible file and not in the full history.
    const visible = cells.filter(cell => livesAt(cell, commit - 1));
    const hunks = [
      ...diffLines(
        visible.map(cell => cell.text),
        revisions[commit] ?? []
      ),
    ].sort((a, b) => b.oldStart - a.oldStart);
    for (const hunk of hunks) {
      // Mark the covered lines dead from this commit on. They stay in the array, so earlier
      // commits can still be rebuilt with them.
      for (const cell of visible.slice(hunk.oldStart, hunk.oldEnd)) {
        cell.deletedBy = commit;
      }
      // Insert the new lines just before the first visible line after the hunk, which keeps
      // the array in tip order.
      const anchor = visible[hunk.oldEnd];
      const insertAt = anchor ? cells.indexOf(anchor) : cells.length;
      cells.splice(
        insertAt,
        0,
        ...hunk.newLines.map(text => ({ owner: commit, deletedBy: null, text }))
      );
    }
  }
  const tip = revisions.length - 1;
  const visible: number[] = [];
  cells.forEach((cell, index) => {
    if (livesAt(cell, tip)) {
      visible.push(index);
    }
  });
  return { cells, visible };
}

/**
 * Whether a line was deleted somewhere strictly inside `[start, end)`.
 *
 * This is Sapling's `_iscontinuous`, inverted. A hunk absorbed across a seam where the stack
 * deleted a line can restore that line, so case 1 declines when this is true.
 */
function hasGapBetween(map: OwnerMap, start: number, end: number): boolean {
  if (end <= start) {
    return false;
  }
  const from = map.visible[start];
  const to = map.visible[end];
  if (from === undefined || to === undefined) {
    return false;
  }
  // This counts, and does not walk the cells between the two. `visible` is ascending. A
  // position advances by one per visible line, and a cell index advances by one per line that
  // the stack ever held. The two can differ only by a line that is no longer visible, which is
  // a mid-stack deletion. Each hunk and each merge candidate calls this, so the walk that it
  // replaces made placement quadratic in the file's length.
  return to - from > end - start;
}

/**
 * Attribute one hunk, following the four cases of Sapling's absorb in priority order.
 *
 * Returns an empty list when the hunk cannot be placed. The change then stays in the working
 * copy, and the tally reports it.
 */
function analyseHunk(map: OwnerMap, hunk: Hunk): Fixup[] {
  const { oldStart, oldEnd, newLines } = hunk;
  // Hunk coordinates index the tip file, so resolve them through `visible` to reach the
  // cells, which also hold lines that the tip no longer shows. `buildOwnerMap` puts only
  // in-bounds indices into `visible`, so the absent cases below are unreachable. Owner 0 is
  // the base. A base-owned line never supplies an owner, and a hunk on base lines is declined
  // outright, so 0 also serves as the "no cell" answer.
  const ownerAtTip = (tipIndex: number): number => {
    const index = map.visible[tipIndex];
    return index === undefined ? 0 : (map.cells[index]?.owner ?? 0);
  };
  const covered = map.visible
    .slice(oldStart, oldEnd)
    .flatMap(index => map.cells[index] ?? []);

  // Case 2: a pure insertion. The owner comes from the two neighbouring lines only, and a
  // base-owned line does not count. Sapling's absorb looks at exactly one line on each side.
  if (oldStart === oldEnd) {
    const neighbours = [oldStart - 1, oldEnd]
      .filter(index => index >= 0 && index < map.visible.length)
      .map(ownerAtTip)
      .filter(owner => owner > 0);
    const [only, ...rest] = new Set(neighbours);
    // Decline when the two sides have different owners, or when neither has a stack owner.
    if (only === undefined || rest.length) {
      return [];
    }
    return [{ owner: only, oldStart, oldEnd, newLines }];
  }

  const [soleOwner, ...otherOwners] = new Set(covered.map(cell => cell.owner));
  const oneOwner = soleOwner !== undefined && !otherOwners.length;
  const sameSize = oldEnd - oldStart === newLines.length;
  // A deletion inside the range means the covered lines are not contiguous in the
  // stack's history, even though they look adjacent at the tip.
  const spansGap = hasGapBetween(map, oldStart, oldEnd - 1);

  // Decline base-owned lines, because this tool does not rewrite a published commit.
  if (oneOwner && soleOwner === 0) {
    return [];
  }

  if (oneOwner) {
    // Case 1: one owner and no gap, so the hunk moves as a single run.
    if (!spansGap) {
      return [{ owner: soleOwner, oldStart, oldEnd, newLines }];
    }
    // With a gap, a multi-line run would be emitted before lines that the earlier commits
    // still hold, which would reorder their content. An equal-size hunk goes on to the
    // per-line split below, which keeps each replacement beside the line that it replaces.
    // Any other hunk is declined.
    if (!sameSize) {
      return [];
    }
  }

  // Case 4: a pure deletion. Split per line, so each owner loses its own lines. Unlike
  // case 3, this case has no line-count constraint.
  if (newLines.length === 0) {
    return coalesce(
      map,
      covered
        .map((cell, offset) => ({ cell, index: oldStart + offset }))
        .filter(({ cell }) => cell.owner > 0)
        .map(({ cell, index }) => ({
          owner: cell.owner,
          oldStart: index,
          oldEnd: index + 1,
          newLines: [] as string[],
        }))
    );
  }

  // Case 3: equal line counts, so assume a 1:1 mapping and send each line to its own owner.
  // The comment in Sapling's absorb admits that this "could be wrong". The assumption is the
  // pragmatic choice that makes same-size edits across a stack work.
  if (oldEnd - oldStart === newLines.length) {
    return coalesce(
      map,
      covered
        .map((cell, offset) => ({ cell, offset }))
        .filter(({ cell }) => cell.owner > 0)
        .map(({ cell, offset }) => ({
          owner: cell.owner,
          oldStart: oldStart + offset,
          oldEnd: oldStart + offset + 1,
          // `covered` and `newLines` are the same length in this branch, which is
          // what case 3 tests for, so the offset is always in range.
          newLines: [newLines[offset] ?? ""],
        }))
    );
  }

  return [];
}

/**
 * Merge per-line fixups into runs that share an owner and are next to each other, so the
 * applied result and the reported count match what a person would call one change. Mirrors
 * `_optimizefixups` in Sapling's absorb.
 *
 * `coalesce` refuses to merge across a gap. Two per-line fixups on either side of a mid-stack
 * deletion look adjacent, but joining them recreates the block that the split exists to
 * avoid, and the deleted line would end up on the wrong side of the replacement.
 */
function coalesce(map: OwnerMap, fixups: Fixup[]): Fixup[] {
  const merged: Fixup[] = [];
  for (const fixup of fixups) {
    const previous = merged.at(-1);
    const adjacent =
      previous &&
      previous.owner === fixup.owner &&
      previous.oldEnd === fixup.oldStart;
    if (adjacent && !hasGapBetween(map, previous.oldEnd - 1, fixup.oldStart)) {
      previous.oldEnd = fixup.oldEnd;
      previous.newLines = [...previous.newLines, ...fixup.newLines];
      continue;
    }
    merged.push({ ...fixup, newLines: [...fixup.newLines] });
  }
  return merged;
}

/** Attribute every hunk, collecting the ones that could not be placed. */
export function analyse(map: OwnerMap, hunks: Hunk[]): AnalysisResult {
  const fixups: Fixup[] = [];
  const rejected: AnalysisResult["rejected"] = [];
  for (const hunk of hunks) {
    const resolved = analyseHunk(map, hunk);
    if (resolved.length) {
      fixups.push(...resolved);
    } else {
      rejected.push({ hunk, reason: describeRejection(map, hunk) });
    }
  }
  return { fixups, rejected };
}

/** Explain a declined hunk in terms that the user can act on. */
function describeRejection(map: OwnerMap, hunk: Hunk): string {
  const covered = map.cells.slice(hunk.oldStart, hunk.oldEnd);
  const owners = [...new Set(covered.map(cell => cell.owner))];
  if (hunk.oldStart === hunk.oldEnd) {
    return "new lines are not adjacent to exactly one commit's lines";
  }
  if (owners.length === 1 && owners[0] === 0) {
    return "the lines belong to a commit that is already on trunk";
  }
  if (owners.length === 1) {
    return "a commit deleted lines inside this range, so absorbing could resurrect them";
  }
  return "the change spans several commits' lines and is not a 1:1 replacement";
}

/**
 * Materialise each stack commit's new content.
 *
 * A commit's content includes each fixup whose target is that commit or an earlier one, and
 * every line that the stack had introduced by then. That reproduces the odd/even linelog
 * revisions of Sapling's absorb, where a write at a fixup revision appears in all descendants
 * automatically, without implementing the bytecode.
 */
export function applyFixups(
  map: OwnerMap,
  fixups: Fixup[],
  stackSize: number
): string[][] {
  // Attach each fixup to the cells that it covers. A cell carries the fixup's target commit
  // and, on the first covered cell, the replacement text. The rebuild of a commit is then a
  // single left-to-right pass with no index arithmetic.
  const replacementAt = new Map<
    number,
    { owner: number; newLines: string[] }
  >();
  const suppressedBy = new Map<number, number>();

  for (const fixup of fixups) {
    const coveredCells = map.visible.slice(fixup.oldStart, fixup.oldEnd);
    // An insertion covers nothing, so it anchors on the cell that it precedes. At the end of
    // the file, the anchor is one past the last cell.
    const anchor =
      coveredCells[0] ?? map.visible[fixup.oldStart] ?? map.cells.length;
    replacementAt.set(anchor, { owner: fixup.owner, newLines: fixup.newLines });
    // From the target commit on, the replacement takes the place of the covered lines.
    for (const cellIndex of coveredCells) {
      suppressedBy.set(cellIndex, fixup.owner);
    }
  }

  const contents: string[][] = [];
  for (let commit = 0; commit <= stackSize; commit++) {
    const lines: string[] = [];
    for (let index = 0; index <= map.cells.length; index++) {
      const replacement = replacementAt.get(index);
      if (replacement && commit >= replacement.owner) {
        lines.push(...replacement.newLines);
      }
      const cell = map.cells[index];
      if (!cell || !livesAt(cell, commit)) {
        continue;
      }
      const suppressed = suppressedBy.get(index);
      if (suppressed !== undefined && commit >= suppressed) {
        continue;
      }
      lines.push(cell.text);
    }
    contents.push(lines);
  }
  return contents;
}

/**
 * Carry the change from `before` to `after` into `descendant`, a later commit's copy of the same
 * file. Returns null when the change and the later commit edit the same lines.
 *
 * This is a line-level three-way merge with `before` as the base. Absorb rewrites a commit and
 * rebuilds everything above it. A commit whose content is not recomputed keeps its old copy of
 * the file, and so undoes the absorbed change one commit up.
 *
 * The merge declines less than git's own, which also refuses edits that are only next to each
 * other. Neighbouring edits have one order, which their positions give: a line that a later
 * commit adds under the absorbed one stays under the fixed line. Only overlapping edits, and
 * two insertions at the same place, have no single correct result.
 */
export function carryChange(
  before: string[],
  after: string[],
  descendant: string[],
  diffLines: (before: string[], after: string[]) => Hunk[]
): string[] | null {
  const absorbed = diffLines(before, after);
  const later = diffLines(before, descendant);
  if (absorbed.some(hunk => later.some(other => clash(hunk, other)))) {
    return null;
  }
  // An insertion sorts before a replacement that starts at the same line, since the inserted lines
  // go above the replaced ones.
  const hunks = [...absorbed, ...later].sort(
    (first, second) =>
      first.oldStart - second.oldStart ||
      first.oldEnd - first.oldStart - (second.oldEnd - second.oldStart)
  );
  const lines: string[] = [];
  let position = 0;
  for (const hunk of hunks) {
    lines.push(...before.slice(position, hunk.oldStart), ...hunk.newLines);
    position = hunk.oldEnd;
  }
  lines.push(...before.slice(position));
  return lines;
}

/** Whether two hunks against the same base edit a common line, or insert at the same place. */
function clash(first: Hunk, second: Hunk): boolean {
  const firstInserts = first.oldStart === first.oldEnd;
  const secondInserts = second.oldStart === second.oldEnd;
  if (firstInserts && secondInserts) {
    return first.oldStart === second.oldStart;
  }
  // An insertion clashes only strictly inside the other range. At either end it has one order.
  if (firstInserts || secondInserts) {
    const [insertion, range] = firstInserts ? [first, second] : [second, first];
    return (
      range.oldStart < insertion.oldStart && insertion.oldStart < range.oldEnd
    );
  }
  return first.oldStart < second.oldEnd && second.oldStart < first.oldEnd;
}
