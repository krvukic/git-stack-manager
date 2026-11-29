/**
 * When the panel re-reads, and how often at most.
 *
 * These tests guard against the bug that a reader notices first. A file edited while the
 * smartlog was in another tab stayed off the uncommitted list, because only git's own writes
 * asked the panel to re-read. So the cases below cover which signals lead to a read, above
 * all a return to the panel. They also cover the two ways that a naive fix goes wrong: a read
 * per file of a forty-file save, and reads for a panel that nobody is looking at.
 *
 * The tests inject the clock and the timer, so they can assert on a quarter-second window
 * without waiting for one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  affectsWorkingCopy,
  REFRESH_WINDOW_MS,
  RefreshCoalescer,
} from "#app/refresh";

/**
 * A coalescer over a clock that the test moves by hand. The harness counts the coalescer's
 * pokes.
 *
 * The scheduler holds one pending task, because the coalescer never asks for more. `advance`
 * runs the task once its delay has elapsed, so a test states "a quarter of a second passed"
 * instead of sleeping.
 */
function harness({ windowMs = REFRESH_WINDOW_MS } = {}) {
  let now = 1000;
  let pokes = 0;
  /** @type {{ task: () => void, dueAt: number } | null} */
  let pending = null;
  const coalescer = new RefreshCoalescer(() => pokes++, {
    windowMs,
    now: () => now,
    schedule: (task, delayMs) => {
      pending = { task, dueAt: now + delayMs };
      return () => {
        pending = null;
      };
    },
  });
  return {
    coalescer,
    pokes: () => pokes,
    pending: () => pending !== null,
    /** @param {number} milliseconds */
    advance(milliseconds) {
      now += milliseconds;
      if (pending && pending.dueAt <= now) {
        const due = pending;
        pending = null;
        due.task();
      }
    },
  };
}

test("the first signal pokes immediately, so an edit shows without a wait", () => {
  const { coalescer, pokes } = harness();
  coalescer.signal();
  assert.equal(pokes(), 1);
});

/**
 * One `git commit` writes HEAD, the index, and a ref. One formatter run saves forty files.
 * Each of those is a burst, and a read per event would spawn dozens of git processes.
 */
test("a burst inside the window causes one further read, at the window's end", () => {
  const { coalescer, pokes, advance } = harness({ windowMs: 250 });
  coalescer.signal();
  for (let index = 0; index < 40; index++) {
    coalescer.signal();
  }
  assert.equal(pokes(), 1, "the burst itself adds no reads");
  advance(250);
  assert.equal(
    pokes(),
    2,
    "one trailing read lands on the state the burst ended in"
  );
});

/**
 * The trailing read is not an optimisation. Correctness depends on it: without it, the panel
 * would show the repository as it was after the first write of the burst.
 */
test("a signal during the window is answered even when nothing follows it", () => {
  const { coalescer, pokes, advance } = harness({ windowMs: 250 });
  coalescer.signal();
  advance(10);
  coalescer.signal();
  assert.equal(pokes(), 1);
  advance(240);
  assert.equal(pokes(), 2);
});

test("a signal after the window has passed pokes immediately again", () => {
  const { coalescer, pokes, advance } = harness({ windowMs: 250 });
  coalescer.signal();
  advance(250);
  coalescer.signal();
  assert.equal(pokes(), 2);
});

test("a signal causes no read while the panel is hidden", () => {
  const { coalescer, pokes, pending } = harness();
  coalescer.observe({ visible: false, active: false });
  coalescer.signal();
  coalescer.signal();
  assert.equal(pokes(), 0);
  assert.equal(pending(), false, "nor is a read left scheduled for it");
});

/** The reported flow, in full: edit a file in another tab, then come back to this one. */
test("a panel that comes back into view reads, so an edit made elsewhere is on screen", () => {
  const { coalescer, pokes, advance } = harness();
  coalescer.observe({ visible: false, active: false });
  coalescer.signal();
  assert.equal(pokes(), 0);
  advance(REFRESH_WINDOW_MS);
  coalescer.observe({ visible: true, active: true });
  assert.equal(pokes(), 1);
});

/**
 * No signal tells the panel that a script rewrote files, so the read on return cannot depend
 * on a signal that arrived first.
 */
test("a panel that comes back into view reads even when no signal arrived while it was away", () => {
  const { coalescer, pokes, advance } = harness();
  coalescer.observe({ visible: false, active: false });
  advance(REFRESH_WINDOW_MS);
  coalescer.observe({ visible: true, active: true });
  assert.equal(pokes(), 1);
});

/**
 * A click on a tab changes visibility and focus together in one event, and that one arrival
 * must cause one read, not two.
 */
test("a panel that becomes visible and focused at once reads once", () => {
  const { coalescer, pokes, pending } = harness();
  coalescer.observe({ visible: false, active: false });
  coalescer.observe({ visible: true, active: true });
  assert.equal(pokes(), 1);
  assert.equal(pending(), false);
});

/**
 * The panel stays visible while the integrated terminal has focus, so the return of focus is
 * the only event that shows the reader was typing somewhere else.
 */
test("a panel that stayed visible reads when focus returns to it", () => {
  const { coalescer, pokes, advance } = harness();
  coalescer.observe({ visible: true, active: false });
  advance(REFRESH_WINDOW_MS);
  coalescer.observe({ visible: true, active: true });
  assert.equal(pokes(), 1);
});

test("a panel that only loses focus does not read again", () => {
  const { coalescer, pokes } = harness();
  coalescer.observe({ visible: true, active: false });
  assert.equal(pokes(), 0);
});

test("hiding the panel drops a read that was already scheduled", () => {
  const { coalescer, pokes, pending, advance } = harness({ windowMs: 250 });
  coalescer.signal();
  coalescer.signal();
  assert.equal(pending(), true);
  coalescer.observe({ visible: false, active: false });
  assert.equal(pending(), false);
  advance(250);
  assert.equal(pokes(), 1);
});

test("disposing cancels the read it had scheduled", () => {
  const { coalescer, pokes, advance } = harness({ windowMs: 250 });
  coalescer.signal();
  coalescer.signal();
  coalescer.dispose();
  advance(250);
  assert.equal(pokes(), 1);
});

const REPOSITORY = "/home/dev/project";

test("a file in the working copy affects it", () => {
  assert.equal(
    affectsWorkingCopy(REPOSITORY, `${REPOSITORY}/src/app.ts`),
    true
  );
  assert.equal(affectsWorkingCopy(REPOSITORY, `${REPOSITORY}/README.md`), true);
});

/**
 * A workspace holds files that are not in the repository, such as an editor setting or a
 * scratch note in the home directory. A save of one changes nothing in the repository.
 */
test("a file outside the repository does not affect the working copy", () => {
  assert.equal(affectsWorkingCopy(REPOSITORY, "/home/dev/notes.md"), false);
  assert.equal(
    affectsWorkingCopy(REPOSITORY, "/home/dev/project-two/a.ts"),
    false
  );
  assert.equal(affectsWorkingCopy(REPOSITORY, REPOSITORY), false);
});

/**
 * Source Control saves `.git/COMMIT_EDITMSG` while a message is being typed, and git writes
 * the index on every read. The ref watcher covers the paths under `.git` that matter.
 * Watching the rest would cause a read for every save that follows a keystroke.
 */
test("a path under .git does not affect the working copy, whatever it is", () => {
  assert.equal(
    affectsWorkingCopy(REPOSITORY, `${REPOSITORY}/.git/COMMIT_EDITMSG`),
    false
  );
  assert.equal(
    affectsWorkingCopy(REPOSITORY, `${REPOSITORY}/.git/index`),
    false
  );
  // A file whose name only starts with the same letters is not inside `.git`.
  assert.equal(
    affectsWorkingCopy(REPOSITORY, `${REPOSITORY}/.gitignore`),
    true
  );
});
