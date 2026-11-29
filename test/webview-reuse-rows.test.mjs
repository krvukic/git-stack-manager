/**
 * Which row objects `reuseRows` keeps when a new read arrives.
 *
 * The tree's rows are memoised, and `memo` compares by identity. A read arrives as newly
 * parsed JSON, so without `reuseRows` every row is a new object and React never skips a row.
 * Measured on a tree of 21 commits, a Refresh that changed nothing drew 42 rows.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { reuseRows } from "../src/webview/model/reuseRows.mts";

/** @typedef {import("#ui/renderModel").Row} Row */

/**
 * A commit row as a read delivers it: newly parsed, so it equals the row from the last read
 * but is never the same object.
 *
 * @param {string} sha
 * @param {string} [subject]
 * @returns {Row}
 */
const commitRow = (sha, subject = `commit ${sha}`) =>
  JSON.parse(
    JSON.stringify({
      type: "commit",
      commit: { sha, subject, branches: [], parents: [], isHead: false },
    })
  );

/** @param {number} count @returns {Row} */
const hidden = count => ({ type: "ellipsis", count });

test("a read that changed no row returns the array that was on screen", () => {
  const shown = [commitRow("a"), hidden(3), commitRow("b"), hidden(3)];
  // Two "3 commits hidden" rows have the same content. Each must still match the row at its
  // own index.
  const read = [commitRow("a"), hidden(3), commitRow("b"), hidden(3)];

  assert.equal(reuseRows(shown, read), shown);
});

test("one changed row is the only new object", () => {
  const shown = [commitRow("a"), commitRow("b"), commitRow("c")];
  const read = [commitRow("a"), commitRow("b", "reworded"), commitRow("c")];

  const rows = reuseRows(shown, read);

  assert.notEqual(rows, shown);
  assert.equal(rows[0], shown[0]);
  assert.equal(rows[1], read[1]);
  assert.equal(rows[2], shown[2]);
});

test("a row that moved keeps its object", () => {
  const shown = [commitRow("a"), commitRow("b")];
  // A new commit on top pushes both rows down one place.
  const read = [commitRow("new"), commitRow("a"), commitRow("b")];

  const rows = reuseRows(shown, read);

  assert.equal(rows[0], read[0]);
  assert.equal(rows[1], shown[0]);
  assert.equal(rows[2], shown[1]);
});

test("a read that dropped a row returns a new array", () => {
  const shown = [commitRow("a"), commitRow("b")];
  const rows = reuseRows(shown, [commitRow("a")]);

  assert.notEqual(rows, shown);
  assert.deepEqual(rows, [shown[0]]);
  assert.equal(rows[0], shown[0]);
});
