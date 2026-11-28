/**
 * What the host reports about the work it does: each operation's start, steps, and end.
 *
 * The webview draws the top bar's slot from these three, so the order is the contract. An end
 * that never arrives leaves an operation running on screen for good, which is why a failure is
 * tested as carefully as a success.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Controller } from "#ui/controller";
import { commitFile, OTHER, run } from "../scripts/git-fixture.mjs";
import {
  stackBranches,
  teammateClone,
  trunkRepository,
} from "./repoFixture.mjs";

/** @typedef {import("#ui/activity").ActivityEvent} ActivityEvent */

/**
 * A branch above a pushed trunk, and a controller whose activity events land in `events`.
 *
 * @param {import("node:test").TestContext} t
 */
function watchedController(t) {
  const fixture = trunkRepository(t, "gsm-activity-", { file: "f.txt" });
  stackBranches(fixture.repo, [
    { branch: "feature", file: "a.txt", message: "feat: A", content: "A\n" },
  ]);
  /** @type {ActivityEvent[]} */
  const events = [];
  return {
    ...fixture,
    events,
    controller: new Controller(fixture.repository, event => events.push(event)),
  };
}

/**
 * Each event as one line, without its id: `start write Goto main`, `step fetch`, `end ok`.
 *
 * @param {ActivityEvent[]} events
 */
function described(events) {
  return events.map(event => {
    switch (event.type) {
      case "start":
        return `start ${event.kind} ${event.title}`;
      case "step":
        return event.total === null
          ? `step ${event.label}`
          : `step ${event.label} ${event.done}/${event.total}`;
      case "end":
        return event.ok ? "end ok" : "end failed";
    }
  });
}

test("a write names itself, and a read reports as background work", async t => {
  const { controller, events } = watchedController(t);

  await controller.handle("checkout", { ref: "main" });
  await controller.handle("model", {});

  assert.deepEqual(described(events), [
    "start write Goto main",
    "end ok",
    "start background Read repository",
    "end ok",
  ]);
});

test("an operation that fails still ends, so nothing stays running on screen", async t => {
  const { controller, events } = watchedController(t);

  const result = await controller.handle("checkout", { ref: "no-such-branch" });

  assert.equal(result.ok, false);
  assert.deepEqual(described(events), [
    "start write Goto no-such-branch",
    "end failed",
  ]);
});

test("every event of one operation carries its id, and two operations differ", async t => {
  const { controller, events } = watchedController(t);

  await Promise.all([
    controller.handle("model", {}),
    controller.handle("checkout", { ref: "main" }),
  ]);

  const ids = new Set(events.map(event => event.id));
  assert.equal(ids.size, 2);
  for (const id of ids) {
    assert.deepEqual(
      events.filter(event => event.id === id).map(event => event.type),
      ["start", "end"]
    );
  }
});

test("a rebase onto trunk reports the fetch, then each chain it replays", async t => {
  const { controller, events, repo, root, origin } = watchedController(t);
  const other = teammateClone(root, origin);
  commitFile(other, "theirs.txt", "theirs\n", "their trunk work", OTHER);
  run(other, "git", ["push", "-q", "origin", "main"], OTHER);
  const sha = run(repo, "git", ["rev-parse", "feature"]);

  const result = await controller.handle("rebase", {
    sha,
    destination: "trunk",
  });

  assert.equal(result.ok, true);
  assert.deepEqual(described(events), [
    "start write Rebase onto trunk",
    "step fetch",
    "step replay feature 1/1",
    "end ok",
  ]);
});
