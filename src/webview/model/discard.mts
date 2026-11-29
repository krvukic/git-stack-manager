/**
 * What a discard does to the file on disk. The confirmation has to say it before someone
 * presses the button.
 *
 * The status letter selects one of two outcomes. A file that the commit you are on already
 * holds goes back to that version. A file that only the working copy has ever held is deleted
 * from disk. The word "discard" covers both, so it is true and useless: the reader needs to
 * know whether they are about to lose an edit or a whole file.
 *
 * `A` belongs with `?` and not with the modifications, and that pairing is easy to misread.
 * Git reports `A` for a *staged addition*, so HEAD has no version of the file either, and a
 * discard has no version to restore.
 */

/** True when a discard deletes the file rather than restoring an earlier version of it. */
export function discardDeletesFile(status: string): boolean {
  return status === "?" || status === "A";
}

/** The consequence, phrased for the confirmation card. */
export function discardConsequence(status: string): string {
  return discardDeletesFile(status)
    ? "The file is deleted, because no commit holds a version of it yet."
    : "The file goes back to the version in the commit you are on.";
}
