/**
 * The actions that move the whole repository: the top bar's Pull and Undo, the Goto on the
 * trunk row and on the row that the trunk branch was left on, and the controls that the
 * banner shows while a rebase is stopped on a conflict.
 *
 * The actions are grouped by what they act on, not by which button runs them. That separates
 * them from `useCommitActions`: no action here needs a selected commit. Both Gotos belong
 * here for that reason. Trunk is the repository's own branch, and neither row names a commit
 * that the reader picked.
 *
 * Every action that can leave a conflict re-reads on failure (`reloadOnError`). A rebase
 * that stopped has already moved refs, so the model on screen is stale whether the action
 * succeeded or not.
 */
import type { RenderModel } from "#ui/renderModel";
import { useCallback } from "react";
import { useBusy } from "./useBusy";
import type { Smartlog } from "./useSmartlog";

export function useRepositoryActions(smartlog: Smartlog) {
  const { loadModel, runAction, showMessage } = smartlog;
  const { busy, whileBusy } = useBusy<"pull" | "continue">();

  const pull = useCallback(
    () =>
      whileBusy("pull", () =>
        runAction<{
          branch: string;
          upstream: string;
          commits: number;
          model: RenderModel;
        }>(
          "pull",
          {},
          {
            modelFrom: data => data.model,
            onSuccess: data =>
              // "Already up to date" is worth saying. The button ran a fetch, so without a
              // message the reader could not tell whether anything happened.
              showMessage(
                data.commits
                  ? `Pulled ${data.commits} commit${data.commits > 1 ? "s" : ""} into ${data.branch} ✓`
                  : `${data.branch} is already up to date with ${data.upstream}`,
                false
              ),
          }
        )
      ),
    [runAction, showMessage, whileBusy]
  );

  /**
   * The trunk row's Goto. It reports the fast-forward when there was one. The row had a
   * badge that said the branch was behind, and without the message nothing would explain why
   * the badge is gone.
   */
  const gotoTrunk = useCallback(
    () =>
      runAction<{
        branch: string;
        trunkRef: string;
        advanced: number;
        model: RenderModel;
      }>(
        "gotoTrunk",
        {},
        {
          modelFrom: data => data.model,
          reloadOnError: true,
          onSuccess: data =>
            showMessage(
              data.advanced
                ? `Checked out ${data.branch}, ${data.advanced} commit${data.advanced > 1 ? "s" : ""} forward to ${data.trunkRef} ✓`
                : `Checked out ${data.branch} ✓`,
              false
            ),
        }
      ),
    [runAction, showMessage]
  );

  /**
   * Check a branch out, with no fast-forward: Goto on the row a fetch left the trunk branch on,
   * and the commit menu's checkout of a stack's top layer.
   */
  const gotoBranch = useCallback(
    (branch: string) =>
      runAction<RenderModel>(
        "checkout",
        { ref: branch, detach: false },
        {
          modelFrom: data => data,
          onSuccess: () => showMessage(`Checked out ${branch} ✓`, false),
        }
      ),
    [runAction, showMessage]
  );

  const undoLast = useCallback(
    () =>
      runAction<{ undone: string; model: RenderModel }>(
        "undo",
        {},
        {
          modelFrom: data => data.model,
          reloadOnError: true,
          onSuccess: data => showMessage(`Undid ${data.undone} ✓`, false),
        }
      ),
    [runAction, showMessage]
  );

  /**
   * The merge tool is interactive and can outlive this call, so refresh afterwards and do
   * not trust the returned model.
   */
  const openMergeTool = useCallback(async () => {
    await runAction("mergetool", {});
    void loadModel(true);
  }, [loadModel, runAction]);

  /**
   * `whileBusy` and not a flag in the banner, because Continue rebase is the one conflict
   * action that routinely fails and leaves the banner up. Git refuses while a resolved file
   * still has conflict markers, so the button has to be enabled again for a second attempt.
   */
  const continueRebase = useCallback(
    () =>
      whileBusy("continue", () =>
        runAction<{
          model: RenderModel;
          conflict: unknown;
        }>(
          "rebaseContinue",
          {},
          {
            modelFrom: data => data.model,
            reloadOnError: true,
            onSuccess: data => {
              if (data.conflict) {
                showMessage("Another conflict — resolve it below.", true);
                return;
              }
              showMessage("Rebase finished ✓", false);
            },
          }
        )
      ),
    [runAction, showMessage, whileBusy]
  );

  const abortRebase = useCallback(
    () =>
      runAction<RenderModel>(
        "rebaseAbort",
        {},
        {
          modelFrom: data => data,
          onSuccess: () =>
            showMessage("Rebase aborted — original commits restored.", false),
        }
      ),
    [runAction, showMessage]
  );

  return {
    pulling: busy.has("pull"),
    continuing: busy.has("continue"),
    pull,
    gotoTrunk,
    gotoBranch,
    undoLast,
    openMergeTool,
    continueRebase,
    abortRebase,
  };
}
