/**
 * What the top bar's slot shows for the work that is running, and what the Activity panel
 * keeps of the work that finished.
 *
 * Each slot test covers one row of the slot's table: nothing running, one write, a write
 * beside other work, and a background read before and after the one second at which the slot
 * names it. The panel's tests follow one operation from its end to its entry.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMessage,
  BACKGROUND_NAMED_AFTER,
  entryText,
  KEPT_ENTRIES,
  NO_ACTIVITY,
  reduceActivity,
  slotView,
} from "../src/webview/model/activity.mts";

/** @typedef {import("#ui/activity").ActivityEvent} ActivityEvent */

/**
 * The operations running after `events`, each stamped with the time it arrived at.
 *
 * @param {[number, ActivityEvent][]} events
 */
const after = events =>
  events.reduce(
    (state, [at, event]) => reduceActivity(state, event, at),
    NO_ACTIVITY
  );

/**
 * @param {number} id
 * @param {string} title
 * @param {"write" | "background"} kind
 * @param {boolean} [queued]
 * @returns {ActivityEvent}
 */
const start = (id, title, kind, queued = false) => ({
  type: "start",
  id,
  title,
  kind,
  queued,
  // As the host lists them: every write, and no read but the fetch that a reader asked for.
  listed: kind === "write" || title === "Pull requests",
});

/**
 * @param {number} id
 * @param {{ error?: string, commands?: string[], elapsedMilliseconds?: number }} [outcome]
 * @returns {ActivityEvent}
 */
const end = (id, { error, commands = [], elapsedMilliseconds = 0 } = {}) => ({
  type: "end",
  id,
  ok: error === undefined,
  error: error ?? null,
  commands,
  elapsedMilliseconds,
});

const SUBMIT = start(1, "Submit stack", "write");
const FETCH = start(2, "Pull requests", "background");
const SUBMIT_AGAIN = start(7, "Submit b", "write");

test("with nothing running, the slot shows the freshness note and the bar is still", () => {
  const slot = slotView(NO_ACTIVITY, 0);
  assert.equal(slot.text, null);
  assert.equal(slot.busy, false);
  assert.equal(slot.redrawIn, null);
});

test("a write is named at once, with how far it is and the step it is on", () => {
  const started = after([[0, SUBMIT]]);
  assert.equal(slotView(started, 0).text, "Submit stack");
  const stepped = reduceActivity(
    started,
    { type: "step", id: 1, label: "push b", done: 3, total: 8 },
    500
  );
  const slot = slotView(stepped, 500);
  assert.equal(slot.text, "Submit stack 3/8 · push b");
  assert.equal(slot.dimmed, false);
  assert.equal(slot.busy, true);
});

test("a background read under a second moves the bar and leaves the slot alone", () => {
  const state = after([[0, FETCH]]);
  const slot = slotView(state, BACKGROUND_NAMED_AFTER - 1);
  assert.equal(slot.text, null);
  assert.equal(slot.busy, true);
  // The slot has to be drawn again when the second is up, although no event arrives then.
  assert.equal(slot.redrawIn, 1);
});

test("a background read past a second is named, dimmed, with its count", () => {
  const state = after([
    [0, FETCH],
    [400, { type: "step", id: 2, label: "Pull requests", done: 20, total: 40 }],
  ]);
  const slot = slotView(state, BACKGROUND_NAMED_AFTER);
  assert.equal(slot.text, "Pull requests 20/40");
  assert.equal(slot.dimmed, true);
  assert.equal(slot.redrawIn, null);
});

test("a write comes before older background work, and the rest is counted", () => {
  const state = after([
    [0, FETCH],
    [0, start(3, "Read repository", "background")],
    [2_000, SUBMIT],
  ]);
  const slot = slotView(state, 2_000);
  assert.equal(slot.text, "Submit stack");
  assert.equal(slot.more, 2);
  assert.equal(
    slot.description,
    "Submit stack\nPull requests\nRead repository"
  );
});

test("a read that has run for under a second is not counted beside a write", () => {
  // The read after a file save would otherwise change the count to +1 and back.
  const state = after([
    [0, SUBMIT],
    [900, FETCH],
  ]);
  assert.equal(slotView(state, 1_000).more, 0);
});

test("a queued write is counted beside the running one, and named when its turn comes", () => {
  const queued = after([
    [0, SUBMIT],
    [100, start(4, "Rebase onto trunk", "write", true)],
  ]);
  const waiting = slotView(queued, 100);
  assert.equal(waiting.text, "Submit stack");
  assert.equal(waiting.more, 1);
  assert.equal(waiting.description, "Submit stack\nRebase onto trunk (queued)");

  const running = after([
    [0, SUBMIT],
    [100, start(4, "Rebase onto trunk", "write", true)],
    [900, end(1)],
    [900, { type: "run", id: 4 }],
  ]);
  const turn = slotView(running, 900);
  assert.equal(turn.text, "Rebase onto trunk");
  assert.equal(turn.more, 0);
  assert.equal(turn.description, "Rebase onto trunk");
});

test("an operation leaves the slot when it ends, whichever way it ended", () => {
  const state = after([
    [0, SUBMIT],
    [0, FETCH],
    [10, end(1, { error: "refused" })],
    [20, end(2)],
  ]);
  assert.deepEqual(state.running, []);
  assert.equal(slotView(state, 20).busy, false);
});

test("a finished operation becomes an entry, newest first, with its commands and its error", () => {
  const state = after([
    [0, start(1, "Goto main", "write")],
    [50, end(1, { commands: ["git switch main"], elapsedMilliseconds: 48 })],
    [60, SUBMIT_AGAIN],
    [
      900,
      end(7, {
        error: "! [rejected] b -> b (stale info)",
        commands: ["git push --force-with-lease -u origin b:b"],
        elapsedMilliseconds: 1_240,
      }),
    ],
  ]);
  assert.deepEqual(
    state.finished.map(entry => [entry.title, entry.ok]),
    [
      ["Submit b", false],
      ["Goto main", true],
    ]
  );
  // A failed action keeps the commands it ran.
  assert.equal(
    entryText(state.finished[0]),
    [
      "Submit b — failed (1.2s)",
      "! [rejected] b -> b (stale info)",
      "$ git push --force-with-lease -u origin b:b",
    ].join("\n")
  );
  assert.equal(
    entryText(state.finished[1]),
    "Goto main (48ms)\n$ git switch main"
  );
});

test("a read that no reader asked for by name leaves no entry", () => {
  const state = after([
    [0, start(3, "Read repository", "background")],
    [5, end(3, { commands: ["git status"] })],
  ]);
  assert.deepEqual(state.finished, []);
});

test("a message is filed under its operation, whether it arrives before the end or after", () => {
  const message = { text: "Checked out main ✓", isError: false };
  const started = after([[0, start(1, "Goto main", "write")]]);
  // The browser host's reply and its end event travel on two connections, in either order.
  const before = reduceActivity(addMessage(started, 1, message), end(1), 50);
  const afterEnd = addMessage(reduceActivity(started, end(1), 50), 1, message);
  for (const state of [before, afterEnd]) {
    assert.equal(state.finished.length, 1);
    assert.deepEqual(state.finished[0].messages, [message]);
  }
});

test("an error that a message already carries is printed once", () => {
  const failed = after([
    [0, start(1, "Pull", "write")],
    [10, end(1, { error: "HEAD is detached" })],
  ]);
  const reported = addMessage(failed, 1, {
    text: "HEAD is detached",
    isError: true,
  });
  assert.equal(
    entryText(reported.finished[0]),
    "Pull — failed (0ms)\nHEAD is detached"
  );
});

test("a message with no operation gets an entry of its own", () => {
  const state = addMessage(NO_ACTIVITY, null, {
    text: "Copied 1a2b3c4d ✓",
    isError: false,
  });
  assert.equal(entryText(state.finished[0]), "Copied 1a2b3c4d ✓");
});

test("an outcome line is copied as written, with no prompt in front", () => {
  const state = after([
    [0, FETCH],
    [
      400,
      end(2, {
        commands: ["gh api graphql -F query=@-", "  → ok in 380ms"],
        elapsedMilliseconds: 400,
      }),
    ],
  ]);
  assert.equal(
    entryText(state.finished[0]),
    "Pull requests (400ms)\n$ gh api graphql -F query=@-\n  → ok in 380ms"
  );
});

test("the panel keeps the newest hundred entries", () => {
  let state = NO_ACTIVITY;
  for (let id = 1; id <= KEPT_ENTRIES + 5; id++) {
    state = reduceActivity(state, start(id, `Goto ${id}`, "write"), id);
    state = reduceActivity(state, end(id), id);
  }
  assert.equal(state.finished.length, KEPT_ENTRIES);
  assert.equal(state.finished[0].title, `Goto ${KEPT_ENTRIES + 5}`);
  assert.equal(state.finished.at(-1)?.title, "Goto 6");
});
