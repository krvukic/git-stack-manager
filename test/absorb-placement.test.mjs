/**
 * Absorb placement tests, ported from Sapling's behavioural specification:
 * https://github.com/facebook/sapling/blob/main/eden/scm/tests/test-absorb-filefixupstate.py
 *
 * The cases are reconstructed from that table and not copied, because Sapling is GPL-2.0 and
 * this project is MIT. Each line is encoded as a single character, so a whole stack fits in a
 * string like `"1"`/`"12"`/`"123"` and every edge case is one short assertion. An
 * implementation that passes this table behaves like Sapling's absorb, and does not only
 * resemble it.
 *
 * The cases that must be no-ops matter as much as the ones that absorb. Most git ports fold an
 * ambiguous hunk into the newest commit. Such a tool passes the positive cases and fails
 * these.
 *
 * A case here that starts failing after a change to `absorbPlacement` means that the
 * behaviour has diverged from upstream. That module's header explains when re-reading
 * upstream is worthwhile.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { diffLines } from "#git/lineDiff";
import {
  analyse,
  applyFixups,
  buildOwnerMap,
  carryChange,
} from "#history/absorbPlacement";
import { present } from "./present.mjs";

/** "abc" -> ["a","b","c"]: one character per line, as the Python table does. */
const lines = (/** @type {string} */ text) => [...text];
const text = (/** @type {string[]} */ list) => list.join("");

/**
 * Builds stack contents from per-line revision membership, as the Python `buildcontents`
 * does. `[["1",[1,2,3]], ["2",[2,3]]]` means that line "1" exists in revisions 1-3 and "2" in
 * revisions 2-3. Returns one content string per revision. Revision 0 is the empty immutable
 * base.
 *
 * @param {Array<[string, number[]]>} spec
 * @returns {string[]}
 */
function buildContents(spec) {
  const allRevisions = [
    ...new Set(spec.flatMap(([, revisions]) => revisions)),
  ].sort();
  return [
    "",
    ...allRevisions.map(revision =>
      spec
        .filter(([, revisions]) => revisions.includes(revision))
        .map(([content]) => content)
        .join("")
    ),
  ];
}

/**
 * Runs absorb over `stack` with `workingCopy` as the edited tip, and asserts the resulting
 * contents of each commit. `stack[0]` is the immutable base.
 *
 * @param {string[]} stack
 * @param {string} workingCopy
 * @param {string[]} expected
 * @param {string} [message]
 */
function assertAbsorb(stack, workingCopy, expected, message = "") {
  const revisions = stack.map(lines);
  const map = buildOwnerMap(revisions, diffLines);
  const tip = present(revisions.at(-1), "the stack tip revision");
  const hunks = diffLines(tip, lines(workingCopy));
  const { fixups } = analyse(map, hunks);
  const applied = applyFixups(map, fixups, revisions.length - 1).map(text);
  assert.deepEqual(applied, expected, message);
}

/**
 * Asserts that the stack is unchanged, which means that absorb declined every hunk.
 *
 * @param {string[]} stack
 * @param {string} workingCopy
 * @param {string} [message]
 */
const assertNoOp = (stack, workingCopy, message) =>
  assertAbsorb(stack, workingCopy, stack, message);

/** Upstream case 0: a single commit, so every line has the same owner. */
test("absorb places any replacement in a lone commit, whatever the line count", () => {
  const case0 = ["", "11"];
  for (const workingCopy of ["", "2", "22", "222"]) {
    assertAbsorb(
      case0,
      workingCopy,
      ["", workingCopy],
      `working copy ${JSON.stringify(workingCopy)}`
    );
  }
});

/** Upstream case 1: one line added per commit, so the tip holds one line per owner. */
const case1 = buildContents([
  ["1", [1, 2, 3]],
  ["2", [2, 3]],
  ["3", [3]],
]);

test("absorb places each line of a 1:1 replacement in the commit that introduced it", () => {
  assert.deepEqual(case1, ["", "1", "12", "123"]);
  assertAbsorb(case1, "abc", ["", "a", "ab", "abc"]);
  assertAbsorb(case1, "a2c", ["", "a", "a2", "a2c"], "middle line left alone");
  assertAbsorb(case1, "1b3", ["", "1", "1b", "1b3"]);
});

test("absorb declines a replacement of a different size", () => {
  // The replacement is neither 1:1 nor a pure deletion, and it spans three owners.
  assertNoOp(case1, "abcd");
  assertNoOp(case1, "ab");
});

test("absorb splits a deletion across the commits that own its lines", () => {
  assertAbsorb(case1, "", ["", "", "", ""], "everything deleted");
  assertAbsorb(case1, "1", ["", "1", "1", "1"]);
  assertAbsorb(case1, "13", ["", "1", "1", "13"]);
});

test("an insertion at either end of the file goes to the commit that owns its neighbour", () => {
  assertAbsorb(
    case1,
    "123c",
    ["", "1", "12", "123c"],
    "appended after the newest line"
  );
  assertAbsorb(
    case1,
    "a123",
    ["", "a1", "a12", "a123"],
    "prepended before the oldest line"
  );
});

/** Upstream case 2: revision 2 removes the middle lines, leaving a seam at the tip. */
const case2 = buildContents([
  ["11", [1, 2]],
  ["22", [1]],
  ["33", [1, 2]],
]);

test("absorb declines a hunk that spans a mid-stack deletion", () => {
  assert.deepEqual(case2, ["", "112233", "1133"]);
  // `git blame` cannot see this case. The two "1" lines and the two "3" lines look adjacent at
  // the tip, but revision 2 deleted the "2" lines between them. An absorb across that seam
  // would bring the deleted lines back.
  assertNoOp(case2, "aaa");
});

test("absorb still places a 1:1 replacement across the deletion seam", () => {
  // With equal line counts, each line goes to its own owner, so no line crosses the seam and
  // the gap check does not apply.
  assertAbsorb(case2, "aaaa", ["", "aa22aa", "aaaa"]);
});

/**
 * Upstream case 3: revision 3 removes the line that revision 2 added, so a line's owner is
 * not simply the newest commit that mentions it.
 */
const case3 = buildContents([
  ["1", [1, 2, 3]],
  ["2", [2]],
  ["3", [1, 2, 3]],
]);

test("a reverted line stays reverted in the commit that owned it", () => {
  assert.deepEqual(case3, ["", "13", "123", "13"]);
  assertAbsorb(case3, "ab", ["", "ab", "a2b", "ab"]);
});

test("absorb declines edits that do not map onto the reverted stack", () => {
  assertNoOp(case3, "a");
  assertNoOp(case3, "abc");
});

test("deleting the whole file keeps the lines that the base owns", () => {
  // Upstream case 4, the immutable base: element 0 is a real base commit rather than the
  // empty file that every case above starts from. Deleting the whole file can only remove what
  // the stack added, so the base's own lines stay and the base is never rewritten.
  const case4 = ["1357", "0125678"];
  assertAbsorb(case4, "", ["1357", "157"]);
});

/** Upstream case 5: an empty file, where there is no line to own. */
test("absorb places nothing when the stack has no line to own", () => {
  assertNoOp([""], "1");
});

test("absorb reports a declined hunk with its reason, and does not apply it", () => {
  const revisions = case2.map(lines);
  const map = buildOwnerMap(revisions, diffLines);
  const hunks = diffLines(
    present(revisions.at(-1), "the stack tip revision"),
    lines("aaa")
  );
  const { fixups, rejected } = analyse(map, hunks);
  assert.equal(fixups.length, 0);
  assert.equal(rejected.length, 1);
  // The message has to name the cause, since the fix is manual.
  assert.match(
    present(rejected[0], "the rejected hunk").reason,
    /deleted lines inside this range/
  );
});

/**
 * Carries an absorbed change into a commit above the stack, which holds its own copy of the
 * file. Each character is a line. `before` and `after` are the fork commit's copy on either
 * side of the absorb, and the third argument is the later commit's copy.
 *
 * @param {string} before
 * @param {string} after
 * @param {string} later
 */
function carry(before, after, later) {
  const merged = carryChange(
    lines(before),
    lines(after),
    lines(later),
    diffLines
  );
  return merged === null ? null : text(merged);
}

test("the merge keeps the later commit's own edits, even right beside the carried change", () => {
  // The later commit added Z at the end, then W directly under the line that absorb fixes.
  assert.equal(carry("aXb", "aYb", "aXbZ"), "aYbZ");
  assert.equal(carry("aXb", "aYb", "aXWb"), "aYWb");
  // An insertion directly above the fixed line stays above it.
  assert.equal(carry("aXb", "aYb", "aWXb"), "aWYb");
});

test("the merge declines a change to a line that a later commit also edits", () => {
  assert.equal(carry("aXb", "aYb", "aQb"), null);
  // Two insertions at one place have no order.
  assert.equal(carry("ab", "aYb", "aQb"), null);
});
