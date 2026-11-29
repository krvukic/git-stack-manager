/**
 * The note in the top bar that says how old the pull request badges are.
 *
 * The badges stay on screen after a refresh fails, so the note is the only thing that tells
 * the reader whether to trust them. `describeFreshness` takes the current time as an argument
 * and does not read the clock, so these tests can assert exact wording.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  describeAge,
  describeFreshness,
} from "../src/webview/model/freshness.mts";

/** @typedef {import("#github/pullRequests").PullRequestRefreshState} PullRequestRefreshState */

test("an older age is reported in coarser units", () => {
  assert.equal(describeAge(0), "just now");
  assert.equal(describeAge(9_000), "just now");
  assert.equal(describeAge(30_000), "30s ago");
  assert.equal(describeAge(90_000), "1m ago");
  assert.equal(describeAge(3 * 3_600_000), "3h ago");
  assert.equal(describeAge(50 * 3_600_000), "2d ago");
});

test("a refresh that has never run produces no note at all", () => {
  const note = describeFreshness(
    /** @type {PullRequestRefreshState} */ ({ lastAttemptSucceeded: null }),
    1000
  );
  assert.equal(note.text, "");
});

test("a successful refresh reports its age", () => {
  const note = describeFreshness(
    /** @type {PullRequestRefreshState} */ ({
      lastAttemptSucceeded: true,
      lastSuccessAt: 0,
    }),
    120_000
  );
  assert.equal(note.text, "PRs 2m ago");
  assert.equal(note.failed, false);
});

/**
 * A failure keeps the age and does not replace it, because the badges are still on screen,
 * and their age tells the reader whether to trust them.
 */
test("a failed refresh keeps the age of the last success and carries the error", () => {
  const note = describeFreshness(
    /** @type {PullRequestRefreshState} */ ({
      lastAttemptSucceeded: false,
      lastSuccessAt: 0,
      lastError: "gh: not logged in",
    }),
    20 * 60_000
  );
  assert.equal(note.text, "PRs stale — last ok 20m ago");
  assert.equal(note.failed, true);
  assert.match(note.description, /gh: not logged in/);
  assert.match(note.description, /from the last successful refresh/);
});

test("a refresh that has never succeeded reads as never loaded rather than showing an age", () => {
  const note = describeFreshness(
    /** @type {PullRequestRefreshState} */ ({
      lastAttemptSucceeded: false,
      lastSuccessAt: null,
    }),
    1000
  );
  assert.equal(note.text, "PRs stale — never loaded");
});
