/**
 * What the uncommitted changes can become: a new commit, an amend into a commit already in
 * the stack, or an absorb that puts each change into the commit that its lines came from.
 *
 * `useSmartlog` holds the ticked paths and the message text, because the browser host's
 * five-second poll must not disturb either. This hook holds the transient state: whether the
 * commit form is open, and the absorb preview. An action closes both when it succeeds.
 *
 * Every action reads the ticked paths at the click and does not take them as a rendered
 * value, so no render computes them for a working copy that the reader leaves alone.
 */
import type { FileChange } from "#git/snapshot";
import type { RenderModel, UICommit } from "#ui/renderModel";
import { useCallback, useState } from "react";
import type { AbsorbPlan } from "../components/AbsorbPreview";
import { rpc } from "../rpc";
import { useBusy } from "./useBusy";
import type { LineChoices } from "./useLineChoices";
import type { Smartlog } from "./useSmartlog";

export function useWorkingCopy(
  smartlog: Smartlog,
  /** The commit that *Amend into…* writes to, or null for HEAD. */
  amendTarget: UICommit | null,
  lineChoices: LineChoices
) {
  const {
    commitDraft,
    model,
    pickedPaths,
    runAction,
    setCommitDraft,
    showMessage,
  } = smartlog;
  const { lineSelections, forget } = lineChoices;
  const { busy, whileBusy } = useBusy<
    "commit" | "amend" | "absorb" | "discard"
  >();
  const [commitFormOpen, setCommitFormOpen] = useState(false);
  const [absorbPlan, setAbsorbPlan] = useState<AbsorbPlan | null>(null);
  const [discardTarget, setDiscardTarget] = useState<FileChange | null>(null);

  const pickedFilePaths = useCallback(
    () =>
      (model?.uncommitted ?? [])
        .filter(file => pickedPaths.has(file.path))
        .map(file => file.path),
    [model, pickedPaths]
  );

  const openCommitForm = useCallback(() => setCommitFormOpen(true), []);
  const closeCommitForm = useCallback(() => setCommitFormOpen(false), []);
  const closeAbsorbPlan = useCallback(() => setAbsorbPlan(null), []);

  const commitPicked = useCallback(async () => {
    const subject = commitDraft.subject.trim();
    if (!subject) {
      showMessage("A commit needs a summary.");
      return;
    }
    const body = commitDraft.body.trim();
    const branch = commitDraft.branch.trim();
    const paths = pickedFilePaths();
    await whileBusy("commit", () =>
      runAction<{
        committed: string[];
        newSha: string;
        branch: string | null;
        model: RenderModel;
      }>(
        "commit",
        {
          paths,
          message: subject + (body ? `\n\n${body}` : ""),
          lines: lineSelections(paths),
          branch,
        },
        {
          modelFrom: data => data.model,
          selectSha: data => data.newSha,
          // Only a re-read fixes a refusal for a file that changed after its lines were
          // chosen. The re-read also resets that file's choice.
          reloadOnError: true,
          onSuccess: data => {
            forget(paths);
            const changes = `${data.committed.length} change${data.committed.length > 1 ? "s" : ""}`;
            showMessage(
              data.branch
                ? `Committed ${changes} on ${data.branch} ✓`
                : `Committed ${changes} ✓`,
              false
            );
            setCommitFormOpen(false);
            // The message belongs to the commit that now exists. Leaving it would pre-fill
            // the next commit with the previous commit's summary. The branch name is cleared
            // too: HEAD is on that branch now, so the next commit extends it and does not
            // fork a second branch off the same name.
            setCommitDraft({ subject: "", body: "", branch: "" });
          },
        }
      )
    );
  }, [
    commitDraft,
    forget,
    lineSelections,
    pickedFilePaths,
    runAction,
    setCommitDraft,
    showMessage,
    whileBusy,
  ]);

  /** `target` overrides the selected commit, for the overlay's own picker. */
  const amendInto = useCallback(
    (target: UICommit | null = amendTarget) => {
      const paths = pickedFilePaths();
      return whileBusy("amend", () =>
        runAction<{ newSha: string; model: RenderModel }>(
          "amendIntoCommit",
          {
            paths,
            sha: target?.sha ?? null,
            lines: lineSelections(paths),
          },
          {
            modelFrom: data => data.model,
            selectSha: data => data.newSha,
            reloadOnError: true,
            onSuccess: () => {
              forget(paths);
              showMessage(
                `Amended into ${target && !target.isHead ? `"${target.subject}"` : "HEAD"} ✓`,
                false
              );
            },
          }
        )
      );
    },
    [
      amendTarget,
      forget,
      lineSelections,
      pickedFilePaths,
      runAction,
      showMessage,
      whileBusy,
    ]
  );

  const amendWorkingChanges = useCallback(
    () =>
      runAction<RenderModel>(
        "amendChanges",
        {},
        {
          modelFrom: data => data,
          selectSha: data => data.headSha,
          onSuccess: () =>
            showMessage("Working changes amended into HEAD ✓", false),
        }
      ),
    [runAction, showMessage]
  );

  /**
   * Discard one change, in two steps.
   *
   * The confirmation is necessary. No other action here destroys anything that Undo cannot
   * restore, so this is the one place where the reader confirms first. The target is the
   * whole `FileChange` and not a path, because the card's wording depends on the status
   * letter: a discard deletes an untracked file and restores a modified one.
   */
  const requestDiscard = useCallback(
    (file: FileChange) => setDiscardTarget(file),
    []
  );
  const cancelDiscard = useCallback(() => setDiscardTarget(null), []);

  const confirmDiscard = useCallback(async () => {
    if (!discardTarget) {
      return;
    }
    const { path } = discardTarget;
    await whileBusy("discard", () =>
      runAction<{ restored: string[]; removed: string[]; model: RenderModel }>(
        "discard",
        { paths: [path] },
        {
          modelFrom: data => data.model,
          // The host refuses a discard from a stale list, and the refusal names a path that
          // the reader can no longer see. A re-read gives them a list that they can act on
          // again.
          reloadOnError: true,
          onSuccess: data => {
            showMessage(
              data.removed.length ? `Deleted ${path} ✓` : `Discarded ${path} ✓`,
              false
            );
            setDiscardTarget(null);
          },
        }
      )
    );
  }, [discardTarget, runAction, showMessage, whileBusy]);

  const previewAbsorb = useCallback(async () => {
    setAbsorbPlan({ state: "loading" });
    const response = await rpc<{
      affected: { sha: string; subject: string; hunks: number }[];
      outcomes: { path: string; skipped: { reason: string }[] }[];
    }>("absorbPlan", {});
    if (!response.ok) {
      setAbsorbPlan({ state: "error", error: response.error });
      return;
    }
    const { affected = [], outcomes = [] } = response.data ?? {};
    setAbsorbPlan({
      state: "ready",
      targets: affected,
      skipped: outcomes.flatMap(outcome =>
        outcome.skipped.map(entry => ({
          path: outcome.path,
          reason: entry.reason,
        }))
      ),
    });
  }, []);

  const applyAbsorb = useCallback(
    () =>
      whileBusy("absorb", () =>
        runAction<{
          appliedHunks: number;
          skippedHunks: number;
          model: RenderModel;
        }>(
          "absorb",
          {},
          {
            modelFrom: data => data.model,
            reloadOnError: true,
            onSuccess: data => {
              showMessage(
                data.skippedHunks
                  ? `${data.appliedHunks} of ${data.appliedHunks + data.skippedHunks} changes absorbed. The rest stayed in the working copy.`
                  : `Absorbed ${data.appliedHunks} change${data.appliedHunks === 1 ? "" : "s"} ✓`,
                false
              );
              setAbsorbPlan(null);
            },
          }
        )
      ),
    [runAction, showMessage, whileBusy]
  );

  return {
    committing: busy.has("commit"),
    amending: busy.has("amend"),
    absorbing: busy.has("absorb"),
    discarding: busy.has("discard"),
    commitFormOpen,
    openCommitForm,
    closeCommitForm,
    absorbPlan,
    closeAbsorbPlan,
    discardTarget,
    requestDiscard,
    confirmDiscard,
    cancelDiscard,
    commitPicked,
    amendInto,
    amendWorkingChanges,
    previewAbsorb,
    applyAbsorb,
  };
}
