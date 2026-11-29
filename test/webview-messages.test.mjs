/**
 * The message box's rules, which `reduceMessages` owns apart from the component.
 *
 * An error stays on screen until the reader dismisses it. Each test here covers a way that a
 * newer message used to replace an older one, when the box had one slot and a timer cleared
 * it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  copyText,
  NO_MESSAGES,
  reduceMessages,
} from "../src/webview/model/messages.mts";

/** @typedef {import("../src/webview/model/messages.mts").MessageAction} MessageAction */

/**
 * The state after `actions`, in order.
 *
 * @param {...MessageAction} actions
 */
const after = (...actions) => actions.reduce(reduceMessages, NO_MESSAGES);

/** @param {string} text @returns {MessageAction} */
const error = text => ({ type: "error", text });

/** @param {import("../src/webview/model/messages.mts").MessageBoxState} state */
const shownText = state => state.errors[state.shown]?.text;

test("a new error raises the count and leaves the error on screen in place", () => {
  const state = after(error("first"), error("second"), error("third"));
  assert.equal(state.errors.length, 3);
  assert.equal(shownText(state), "first");
});

test("an info message never takes an error's place, and a newer one replaces it", () => {
  const state = after(
    error("push refused"),
    { type: "info", text: "Checked out a ✓" },
    { type: "info", text: "Checked out b ✓" }
  );
  assert.equal(shownText(state), "push refused");
  assert.equal(state.info?.text, "Checked out b ✓");
});

test("a repeated error adds no entry", () => {
  // A read that fails after every file save reports one message, however often it fails.
  const state = after(error("not a repository"), error("not a repository"));
  assert.equal(state.errors.length, 1);
});

test("the arrows step through the errors and stop at each end", () => {
  const three = after(error("first"), error("second"), error("third"));
  const forward = reduceMessages(three, { type: "step", by: 1 });
  assert.equal(shownText(forward), "second");
  const end = [1, 1, 1].reduce(
    state => reduceMessages(state, { type: "step", by: 1 }),
    three
  );
  assert.equal(shownText(end), "third");
  const start = reduceMessages(three, { type: "step", by: -1 });
  assert.equal(shownText(start), "first");
});

test("dismissing from the middle shows the error that took its place", () => {
  const middle = after(error("first"), error("second"), error("third"), {
    type: "step",
    by: 1,
  });
  const dismissed = reduceMessages(middle, { type: "dismiss" });
  assert.deepEqual(
    dismissed.errors.map(entry => entry.text),
    ["first", "third"]
  );
  assert.equal(shownText(dismissed), "third");
});

test("dismissing the last error shows the one before it, and the only one empties the box", () => {
  const last = after(error("first"), error("second"), { type: "step", by: 1 });
  const one = reduceMessages(last, { type: "dismiss" });
  assert.equal(shownText(one), "first");
  const none = reduceMessages(one, { type: "dismiss" });
  assert.deepEqual(none.errors, []);
  assert.equal(none.shown, 0);
});

test("a timer that fires after its message was replaced clears nothing", () => {
  const first = after({ type: "info", text: "Folded ✓" });
  const firstId = first.info?.id ?? 0;
  const second = reduceMessages(first, {
    type: "info",
    text: "Message amended ✓",
  });
  // The first message's timer fires after the second message replaced it.
  const expired = reduceMessages(second, { type: "expire", id: firstId });
  assert.equal(expired.info?.text, "Message amended ✓");
  assert.equal(
    reduceMessages(second, { type: "expire", id: second.info?.id ?? 0 }).info,
    null
  );
});

test("Copy puts a failed command above its output, and a worded refusal alone", () => {
  const failed = after({
    type: "error",
    text: "! [rejected] b -> b (stale info)",
    command: "git push --force-with-lease -u origin b:b",
  });
  assert.equal(
    copyText(failed.errors[0]),
    "$ git push --force-with-lease -u origin b:b\n! [rejected] b -> b (stale info)"
  );
  const refused = after(error("HEAD is detached, so Pull has no branch."));
  assert.equal(
    copyText(refused.errors[0]),
    "HEAD is detached, so Pull has no branch."
  );
});
