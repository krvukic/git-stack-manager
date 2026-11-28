/**
 * What the top bar's slot shows for the work in flight.
 *
 * Each test is one row of the slot's table: nothing running, one write, a write beside other
 * work, and a background read on either side of the second after which the slot names it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BACKGROUND_NAMED_AFTER,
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
});

const SUBMIT = start(1, "Submit stack", "write");
const FETCH = start(2, "Pull requests", "background");

test("with nothing running, the slot is the freshness note's and the bar is still", () => {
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
  // The slot has to be drawn again when the second is up, though no event will say so.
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
  // The read after a file save would otherwise flick the count to +1 and back.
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
    [900, { type: "end", id: 1, ok: true }],
    [900, { type: "run", id: 4 }],
  ]);
  const turn = slotView(running, 900);
  assert.equal(turn.text, "Rebase onto trunk");
  assert.equal(turn.more, 0);
  assert.equal(turn.description, "Rebase onto trunk");
});

test("an operation leaves when it ends, whichever way it ended", () => {
  const state = after([
    [0, SUBMIT],
    [0, FETCH],
    [10, { type: "end", id: 1, ok: false }],
    [20, { type: "end", id: 2, ok: true }],
  ]);
  assert.deepEqual(state, []);
});
