/**
 * `rollupState` reads GitHub's own `Commit.statusCheckRollup.state` into the one word that a
 * badge has room for. GitHub has already reduced every individual check run and status context
 * to this one enum, so `rollupState` only translates it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { rollupState } from "#github/pullRequests";

test("a missing rollup reports nothing, not success", () => {
  assert.equal(rollupState(null), null);
  assert.equal(rollupState(undefined), null);
});

test("every rollup state maps to one of the badge's three states", () => {
  assert.equal(rollupState({ state: "SUCCESS" }), "success");
  assert.equal(rollupState({ state: "FAILURE" }), "failure");
  assert.equal(rollupState({ state: "ERROR" }), "failure");
  assert.equal(rollupState({ state: "PENDING" }), "pending");
  assert.equal(rollupState({ state: "EXPECTED" }), "pending");
});

/**
 * A state that is not a string reads as absent rather than decided. `String(value)` on a
 * non-string produces a truthy value that matches no case, and that value would otherwise
 * pass every branch undetected.
 */
test("an unreadable state reports nothing, not a guess", () => {
  assert.equal(rollupState({ state: { unexpected: "shape" } }), null);
});
