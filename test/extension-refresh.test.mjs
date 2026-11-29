/**
 * The extension host's freshness wiring: which editor events make the panel re-read.
 *
 * These tests exist because of a bug: a file saved in VS Code did not reach the smartlog. The
 * host watched `.git` and nothing else, so a commit or a rebase refreshed the tree and an edit
 * did not. Switching to the panel's tab showed whatever the working-copy list had held when
 * some action last rebuilt the model.
 *
 * So these tests cover the signals themselves, which no test could see before.
 * `refresh.test.mjs` covers what the coalescer does with the signals once they arrive.
 *
 * Each test opens its own host, because the open panel is module state.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { REFRESH_WINDOW_MS } from "#app/refresh";
import { present } from "./present.mjs";
import { scratchRoot } from "./repoFixture.mjs";
import { openHostPanel } from "./vscodeStub.mjs";

/**
 * A host whose panel is open on a scratch directory.
 *
 * No repository is created in it: every assertion here is about a signal reaching the
 * webview, and the host reads git only when the webview asks it to.
 *
 * @param {import("node:test").TestContext} t
 */
function openPanel(t) {
  const repositoryPath = scratchRoot(t, "gsm-host-");
  return { repositoryPath, ...openHostPanel({ repositoryPath }) };
}

/**
 * Each watcher's base and glob, as plain values.
 *
 * @param {{ watchers: Array<{ pattern: unknown }> }} panel
 */
function watchedPatterns(panel) {
  return panel.watchers.map(watcher => {
    const { base, pattern } = /** @type {{ base: string, pattern: string }} */ (
      watcher.pattern
    );
    return { base, pattern };
  });
}

/** @param {number} milliseconds */
function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

test("saving a file in the working copy asks the panel to re-read", t => {
  const panel = openPanel(t);
  panel.fire.save(join(panel.repositoryPath, "src/app.ts"));
  assert.equal(panel.refreshes().length, 1);
});

test("saving a file outside the repository asks for nothing", t => {
  const panel = openPanel(t);
  panel.fire.save("/tmp/notes-elsewhere.md");
  assert.equal(panel.refreshes().length, 0);
});

/**
 * Source Control writes the commit message that it is editing into the repository's own git
 * directory. A host that followed those saves would re-read on every save of a message that
 * is being typed.
 */
test("saving a file under .git asks for nothing", t => {
  const panel = openPanel(t);
  panel.fire.save(join(panel.repositoryPath, ".git/COMMIT_EDITMSG"));
  assert.equal(panel.refreshes().length, 0);
});

test("creating, deleting, and renaming files each ask for a re-read", async t => {
  const panel = openPanel(t);
  const inside = (/** @type {string} */ name) =>
    join(panel.repositoryPath, name);
  panel.fire.created([inside("added.ts")]);
  assert.equal(
    panel.refreshes().length,
    1,
    "a new file is a new uncommitted change"
  );
  // Each event arrives after the window has passed, so the coalescer does not merge the three.
  await sleep(REFRESH_WINDOW_MS + 50);
  panel.fire.deleted([inside("gone.ts")]);
  assert.equal(panel.refreshes().length, 2);
  await sleep(REFRESH_WINDOW_MS + 50);
  panel.fire.renamed(inside("old.ts"), inside("new.ts"));
  assert.equal(panel.refreshes().length, 3);
});

/** The host keeps the signal that it already had: a commit, a checkout, a rebase. */
test("a change under .git's refs asks the panel to re-read", t => {
  const panel = openPanel(t);
  const gitDirectory = join(panel.repositoryPath, ".git");
  assert.deepEqual(
    watchedPatterns(panel),
    [
      { base: gitDirectory, pattern: "{HEAD,index}" },
      {
        base: gitDirectory,
        pattern: "refs/**",
      },
    ],
    "the watchers should be scoped to the git directory"
  );
  panel.watchers[0]?.fireChange(panel.uriFor(join(gitDirectory, "HEAD")));
  assert.equal(panel.refreshes().length, 1);
});

/**
 * A linked worktree's `.git` is a file, so watching `<checkout>/.git/refs` saw nothing: a
 * commit made there left the tree as it was.
 */
test("a linked worktree watches the git directories its .git file names", t => {
  const root = scratchRoot(t, "gsm-host-worktree-");
  const commonDirectory = join(root, "main", ".git");
  const gitDirectory = join(commonDirectory, "worktrees", "feature");
  const repositoryPath = join(root, "feature");
  mkdirSync(gitDirectory, { recursive: true });
  mkdirSync(repositoryPath);
  writeFileSync(join(repositoryPath, ".git"), `gitdir: ${gitDirectory}\n`);
  writeFileSync(join(gitDirectory, "commondir"), "../..\n");

  const panel = openHostPanel({ repositoryPath });
  assert.deepEqual(watchedPatterns(panel), [
    { base: gitDirectory, pattern: "{HEAD,index}" },
    {
      base: commonDirectory,
      pattern: "refs/**",
    },
  ]);
});

/**
 * The reported flow, end to end: the panel is in another tab while a file is edited, and a
 * click back to the panel must show the change.
 */
test("an edit made while the panel was hidden shows when the panel is visible again", t => {
  const panel = openPanel(t);
  panel.fire.viewState({ visible: false, active: false });
  panel.fire.save(join(panel.repositoryPath, "src/app.ts"));
  assert.equal(
    panel.refreshes().length,
    0,
    "a hidden panel is not worth reading a repository for"
  );
  panel.fire.viewState({ visible: true, active: true });
  assert.equal(panel.refreshes().length, 1);
});

/**
 * A script run in the integrated terminal leaves the panel visible and unfocused, so a click
 * into the webview is the only event that shows that the reader is looking again.
 */
test("focus returning to a panel that stayed visible asks for a re-read", async t => {
  const panel = openPanel(t);
  panel.fire.viewState({ visible: true, active: false });
  assert.equal(panel.refreshes().length, 0, "losing focus is not news");
  await sleep(REFRESH_WINDOW_MS + 50);
  panel.fire.viewState({ visible: true, active: true });
  assert.equal(panel.refreshes().length, 1);
});

test("a command finishing in a terminal asks for a re-read", t => {
  const panel = openPanel(t);
  panel.fire.terminalCommandEnded();
  assert.equal(panel.refreshes().length, 1);
});

test("the window regaining focus asks for a re-read, and losing it does not", async t => {
  const panel = openPanel(t);
  panel.fire.windowFocus(false);
  assert.equal(panel.refreshes().length, 0);
  panel.fire.windowFocus(true);
  assert.equal(panel.refreshes().length, 1);
  await sleep(REFRESH_WINDOW_MS + 50);
});

/**
 * One formatter run saves every file that it touched. Each save is its own event, and a read
 * per event would spawn dozens of git processes. So the burst must arrive as two reads: one
 * now, and one on the state that the burst ended in.
 */
test("a burst of saves costs two reads, not one per file", async t => {
  const panel = openPanel(t);
  for (let index = 0; index < 20; index++) {
    panel.fire.save(join(panel.repositoryPath, `src/file-${index}.ts`));
  }
  assert.equal(panel.refreshes().length, 1, "the burst itself adds no reads");
  await sleep(REFRESH_WINDOW_MS + 50);
  assert.equal(
    panel.refreshes().length,
    2,
    "one trailing read lands on the state the burst ended in"
  );
});

/**
 * The subscriptions belong to the panel, not to the extension. A closed panel that kept
 * watching would leave one set of subscriptions behind per open, and each set would read a
 * repository for a webview that no longer exists.
 */
test("closing the panel stops the signals", t => {
  const panel = openPanel(t);
  panel.fire.save(join(panel.repositoryPath, "src/app.ts"));
  assert.equal(panel.refreshes().length, 1);
  panel.fire.panelDisposed();
  panel.fire.save(join(panel.repositoryPath, "src/app.ts"));
  panel.fire.terminalCommandEnded();
  panel.fire.windowFocus(true);
  assert.equal(panel.refreshes().length, 1);
});

/**
 * The palette's Refresh runs the same action as the top bar's button, so it asks for pull
 * request status too. A git state change asks for the local read alone. It fires on every
 * save, and the one-minute cache exists to prevent a network round trip per save.
 */
test("the palette's Refresh asks for pull request status, and a save does not", async t => {
  const panel = openPanel(t);
  panel.fire.save(join(panel.repositoryPath, "src/app.ts"));
  await present(panel.commands.get("gsm.refresh"), "the gsm.refresh command")();

  assert.deepEqual(panel.refreshes(), [
    { type: "refresh" },
    { type: "refresh", full: true },
  ]);
});
