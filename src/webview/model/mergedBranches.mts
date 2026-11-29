/**
 * Which merged branches the automatic removal may delete, and the message it shows after
 * deleting them.
 *
 * The host works out which branches can go, and gives each of the others a reason to stay
 * (`keptReason` in `pruneMerged.ts`). These functions only read that result.
 *
 * The functions are separate from the hook, so a test can assert the wording without
 * rendering a tree.
 */
import type { MergedBranch } from "#history/pruneMerged";

export function deletableMerged(merged: MergedBranch[]): MergedBranch[] {
  return merged.filter(branch => !branch.keptReason);
}

/** The message after a removal, naming each branch that went. */
export function describeMergedDeletion(deleted: string[]): string {
  const noun = deleted.length === 1 ? "branch" : "branches";
  return `Deleted merged ${noun} ${deleted.join(", ")} ✓`;
}
