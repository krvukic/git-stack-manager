/**
 * What the host reports about the work it does: each operation's start, steps, and end.
 *
 * The webview draws the top bar's slot from these three events, so their order is the
 * contract. If an end never arrives, the operation shows as running forever, so these tests
 * cover a failure as carefully as a success.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GitRunner } from "#git/runner";
import { ActivityRegistry } from "#ui/activity";
import { Controller } from "#ui/controller";
import { commitFile, OTHER, run } from "../scripts/git-fixture.mjs";
import {
  stackBranches,
  teammateClone,
  trunkRepository,
} from "./repoFixture.mjs";

/** @typedef {import("#ui/activity").ActivityEvent} ActivityEvent */

/**
 * A branch above a pushed trunk, and a controller that collects its activity events in
 * `events`.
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
        return `start ${event.kind} ${event.title}${event.queued ? " (queued)" : ""}`;
      case "run":
        return `run ${event.id}`;
      case "step":
        return event.total === null
          ? `step ${event.label}`
          : `step ${event.label} ${event.done}/${event.total}`;
      default:
        return event.ok ? "end ok" : "end failed";
    }
  });
}

/**
 * A registry over a scratch repository, and a way to hold an operation open until the test
 * releases it.
 *
 * @param {import("node:test").TestContext} t
 */
function watchedRegistry(t) {
  const { repo } = trunkRepository(t, "gsm-activity-queue-", { file: "f.txt" });
  /** @type {ActivityEvent[]} */
  const events = [];
  /** @type {string[]} */
  const ran = [];
  const registry = new ActivityRegistry(new GitRunner(repo), event =>
    events.push(event)
  );
  return {
    events,
    ran,
    registry,
    /**
     * Work that records its name when it starts, and ends when `release` is called.
     *
     * @param {string} name
     */
    held(name) {
      /** @type {() => void} */
      let release = () => {};
      const gate = new Promise(resolve => {
        release = () => resolve(undefined);
      });
      return {
        release,
        work: async () => {
          ran.push(name);
          await gate;
        },
      };
    },
  };
}

test("the host reports a write under its title, and a read as background work", async t => {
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

test("a failed operation still reports its end, with the commands that it ran", async t => {
  const { controller, events } = watchedController(t);

  const result = await controller.handle("checkout", { ref: "no-such-branch" });

  assert.equal(result.ok, false);
  assert.deepEqual(described(events), [
    "start write Goto no-such-branch",
    "end failed",
  ]);
  // The reply names the operation, and the end carries what the Activity panel shows for it.
  const ended = events.at(-1);
  assert.ok(ended?.type === "end");
  assert.equal(result.activity, ended.id);
  assert.deepEqual(ended.commands, ["git switch no-such-branch"]);
  assert.match(ended.error ?? "", /no-such-branch/);
});

test("the panel lists writes, Refresh, and the pull request fetch, but no other read", async t => {
  const { controller, events } = watchedController(t);

  await controller.handle("checkout", { ref: "main" });
  await controller.handle("model", {});
  await controller.handle("model", { refresh: true });
  await controller.handle("pullRequests", {});
  await controller.handle("files", { sha: "HEAD" });

  assert.deepEqual(
    events.flatMap(event =>
      event.type === "start" ? [`${event.title}: ${event.listed}`] : []
    ),
    [
      "Goto main: true",
      "Read repository: false",
      "Refresh: true",
      "Pull requests: true",
      "Read files: false",
    ]
  );
});

test("the events of one operation share one id, and two operations have different ids", async t => {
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

test("a rebase onto trunk reports the fetch, then each chain that it replays", async t => {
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

test("writes run one at a time, in the order they arrived, and a read runs beside them", async t => {
  const { events, ran, registry, held } = watchedRegistry(t);
  const first = held("first");
  const second = held("second");
  const read = held("read");

  const firstRun = registry.run("First", "write", first.work);
  const secondRun = registry.run("Second", "write", second.work);
  const readRun = registry.run("Read", "background", read.work);
  read.release();
  await readRun;

  // The read ran while the first write was still open, and the second write has not started.
  assert.deepEqual([...ran].sort(), ["first", "read"]);
  first.release();
  await firstRun;
  second.release();
  await secondRun;

  assert.equal(ran.at(-1), "second");
  assert.deepEqual(described(events), [
    "start write First",
    "start write Second (queued)",
    "start background Read",
    "end ok",
    "end ok",
    "run 2",
    "end ok",
  ]);
});

test("after a write fails, the next write still runs", async t => {
  const { ran, registry, held } = watchedRegistry(t);
  const second = held("second");

  const firstRun = registry.run("First", "write", async () => {
    throw new Error("refused");
  });
  const secondRun = registry.run("Second", "write", second.work);
  second.release();

  await assert.rejects(firstRun, /refused/);
  await secondRun;
  assert.deepEqual(ran, ["second"]);
});

test("a write started inside another write runs at once, and does not queue behind it", async t => {
  const { ran, registry } = watchedRegistry(t);

  await registry.run("Outer", "write", async () => {
    ran.push("outer");
    await registry.run("Inner", "write", async () => {
      ran.push("inner");
    });
  });

  assert.deepEqual(ran, ["outer", "inner"]);
});

test("a read that began before a write is numbered before the write's own model", async t => {
  const { controller } = watchedController(t);

  // A read gets its number when it starts, so the order holds however late this read returns.
  const early = controller.model();
  const written = await controller.handle("checkout", { ref: "main" });
  const late = await controller.model();

  assert.ok(written.ok);
  const afterWrite = /** @type {import("#ui/renderModel").RenderModel} */ (
    written.data
  );
  assert.deepEqual(
    [(await early).sequence, afterWrite.sequence, late.sequence],
    [1, 2, 3]
  );
});

test("a read that overlaps a checkout does not make the checkout fail", async t => {
  // `git status` used to take the index lock to refresh the index as it read, and a checkout
  // that started beside it failed with "Unable to create index.lock".
  const { controller } = watchedController(t);
  const failures = [];
  for (let round = 0; round < 12; round++) {
    const read = controller.model();
    const written = await controller.handle("checkout", {
      ref: round % 2 ? "feature" : "main",
    });
    await read;
    if (!written.ok) {
      failures.push(written.error);
    }
  }
  assert.deepEqual(failures, []);
});
