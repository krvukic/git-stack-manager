/**
 * What the discard confirmation promises, per status letter.
 *
 * These tests cover the letters that delete the file, because a wrong letter promises the
 * reader a restore and then removes the file. `A` is the letter to watch. It reads as "added",
 * and it belongs with untracked and not with modified, because a staged addition has no
 * committed version to restore either.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  discardConsequence,
  discardDeletesFile,
} from "../src/webview/model/discard.mts";

test("an untracked file and a staged addition are deleted", () => {
  assert.equal(discardDeletesFile("?"), true);
  assert.equal(discardDeletesFile("A"), true);
});

test("every letter that has a committed version restores the file instead", () => {
  // A rename restores too. HEAD holds the file under its old name, and the file returns to
  // that name.
  for (const status of ["M", "D", "R", "C", "T"]) {
    assert.equal(discardDeletesFile(status), false, status);
  }
});

test("the wording says which of the two is about to happen", () => {
  assert.match(discardConsequence("?"), /deleted/);
  assert.match(discardConsequence("M"), /goes back/);
});
