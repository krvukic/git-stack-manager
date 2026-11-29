/**
 * The branch name that the commit form suggests from a summary.
 *
 * The reader sees and can edit every suggestion, and the host validates whatever name it
 * finally receives, so none of these cases is about safety. They are about a suggestion that
 * is worth accepting. A reader retypes a name that repeats the commit type or runs to sixty
 * characters, and a suggestion that is always retyped is no suggestion.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { suggestBranchName } from "../src/webview/model/branchName.mts";

test("a plain summary becomes a dashed slug", () => {
  assert.equal(
    suggestBranchName("Add the missing index"),
    "add-the-missing-index"
  );
});

test("the suggestion drops a conventional-commit prefix", () => {
  // The type and the scope repeat what the rest of the summary says, and a branch pill has
  // only one line.
  assert.equal(suggestBranchName("feat(case): add camelCase"), "add-camelcase");
  assert.equal(suggestBranchName("fix: stop the crash"), "stop-the-crash");
  assert.equal(
    suggestBranchName("refactor(ui)!: split the drawers"),
    "split-the-drawers"
  );
});

test("only a single word directly before the colon counts as a commit type", () => {
  // Narrow on purpose. The suggestion must not drop everything before a colon. An issue
  // identifier is the most useful thing a branch name can carry, and a phrase is the summary
  // itself.
  assert.equal(
    suggestBranchName("ENG-1234: fix the thing"),
    "eng-1234-fix-the-thing"
  );
  assert.equal(suggestBranchName("two words: and more"), "two-words-and-more");
});

test("the suggestion drops punctuation and case, and joins the letters around an apostrophe", () => {
  assert.equal(
    suggestBranchName("fix: correct the progress prop's doc"),
    "correct-the-progress-props-doc"
  );
  assert.equal(suggestBranchName("Use `classes()` here"), "use-classes-here");
});

test("the suggestion stops at a word boundary rather than mid-word", () => {
  const suggestion = suggestBranchName(
    "feat: remember the width the diff was last read at, across reloads"
  );
  assert.equal(suggestion, "remember-the-width-the-diff-was");
  assert.ok(suggestion.length <= 32, `${suggestion.length} characters`);
  // Cut between words, so every word in it is a whole one.
  assert.equal(suggestion.endsWith("-"), false);
});

test("the suggestion keeps one over-long word whole", () => {
  // An empty name is worse than a name over the limit, and the reader can shorten it.
  assert.equal(
    suggestBranchName("Supercalifragilisticexpialidocious behaviour"),
    "supercalifragilisticexpialidocious"
  );
});

test("a summary with no letters or digits suggests nothing", () => {
  // The form shows its placeholder only when it has a name to suggest, so an empty string is
  // a valid result and not a failure.
  assert.equal(suggestBranchName(""), "");
  assert.equal(suggestBranchName("   "), "");
  assert.equal(suggestBranchName("!!! ---"), "");
});
