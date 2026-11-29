/**
 * Delete merged branches as they appear, while the Config drawer's setting is on.
 *
 * The host works out which branches qualify and lists them on the model. This hook only
 * asks, and only for the branches that the host reports as deletable. The hook asks for each
 * branch once at each commit, and stores that memory, which holds across reloads. With the
 * memory, the hook does not ask again on every poll for a branch that the host then keeps. A
 * branch that Undo brought back stays, because the reader who pressed Undo wanted it. Turning
 * the setting off clears the memory, which is the way to ask a second time.
 *
 * The hook writes the memory when the response arrives, not before the request. When the
 * memory was written first, a request that failed left every branch in it remembered, so the
 * hook never retried them. The branch stayed in the tree, and turning the setting off and on
 * again was the only way to delete it.
 *
 * "As they appear" runs only as fast as the host learns. Two reads bring in pull request
 * status, one per load and one on *Refresh*. So a pull request that merges while this view is
 * open reaches the model at the next of those reads, not within seconds.
 *
 * The hook uses an effect, because the trigger is a model that arrives from the host, not a
 * click.
 */
import type { MergedBranch } from "#history/pruneMerged";
import type { RenderModel } from "#ui/renderModel";
import { useEffect, useRef } from "react";
import {
  deletableMerged,
  describeMergedDeletion,
} from "../model/mergedBranches.mjs";
import {
  readStoredAskedMergedBranches,
  storeAskedMergedBranches,
} from "../storage";
import type { Smartlog } from "./useSmartlog";

/** A branch counts as new again once it moves, so the sha is part of the key. */
function askedKey(branch: MergedBranch): string {
  return `${branch.name}@${branch.sha}`;
}

export function useMergedBranchDeletion(smartlog: Smartlog, enabled: boolean) {
  const { model, runAction, showMessage } = smartlog;
  const asked = useRef<Set<string> | null>(null);
  const requesting = useRef(false);
  const merged = model?.mergedBranches;

  useEffect(() => {
    if (!enabled) {
      // Only on a change from on to off: a reader who never turned it on has nothing stored.
      if (asked.current?.size) {
        asked.current.clear();
        storeAskedMergedBranches(asked.current);
      }
      return;
    }
    asked.current ??= readStoredAskedMergedBranches();
    const memory = asked.current;
    const branches = deletableMerged(merged ?? []).filter(
      branch => !memory.has(askedKey(branch))
    );
    // One request at a time. Nothing is remembered until the answer arrives, so a poll that
    // arrives meanwhile would ask for the same branches a second time.
    if (!branches.length || requesting.current) {
      return;
    }
    requesting.current = true;
    void runAction<{ deleted: string[]; model: RenderModel }>(
      "deleteMergedBranches",
      { branches: branches.map(branch => branch.name) },
      {
        modelFrom: data => data.model,
        reloadOnError: true,
        onSuccess: data => {
          // Remember every branch asked for, not only the deleted ones. The host skips a
          // branch whose tip no longer matches, and it would skip the same request at that
          // same tip again.
          for (const branch of branches) {
            memory.add(askedKey(branch));
          }
          storeAskedMergedBranches(memory);
          // Name only the branches that were deleted. Automatic removal is not the place to
          // name a branch that the reader did not ask about.
          if (data.deleted.length) {
            showMessage(describeMergedDeletion(data.deleted), false);
          }
        },
      }
    ).finally(() => {
      requesting.current = false;
    });
  }, [enabled, merged, runAction, showMessage]);
}
