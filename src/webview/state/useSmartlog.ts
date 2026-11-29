/**
 * The smartlog's state, and every action that changes it.
 *
 * The state is one hook and not a store. The whole UI reads one `RenderModel`, and every
 * action does the same thing to it: run one RPC, report its outcome, and adopt the model that
 * the RPC returns. Nothing here touches the DOM. The previous version needed a `sync…`
 * function for button labels, disabled states, and selection counts, and each of those is
 * now derived where it is rendered.
 *
 * The working-copy selection and the commit draft are still kept here and not in the inputs
 * that show them, for the original reason: the browser host polls every five seconds, so a
 * draft held only in the DOM was destroyed mid-sentence. With both in state, the reader does
 * not notice the poll. React reconciles the input and does not rebuild it, so the caret no
 * longer needs saving and restoring either.
 */
import type { FileChange } from "#git/snapshot";
import type { RenderModel } from "#ui/renderModel";
import { useCallback, useEffect, useRef, useState } from "react";
import { reuseRows } from "../model/reuseRows.mjs";
import { inWebview, onHostRefresh, rpc, type RpcResult } from "../rpc";
import { recordMessage } from "./useActivity";
import { useMessages } from "./useMessages";

/** How often the browser host re-reads. In the webview, a file watcher drives the re-read. */
const POLL_INTERVAL = 5_000;

/**
 * What the commit form holds between keystrokes.
 *
 * `branch` is a branch to start for the commit. Empty means "extend the branch HEAD is on",
 * which is what building a stack does. The form requires a name only where the host would
 * refuse the commit without one, which `model.commitNeedsBranch` reports.
 */
export type CommitDraft = { subject: string; body: string; branch: string };

export function useSmartlog() {
  const [model, setModel] = useState<RenderModel | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const {
    messages,
    showMessage: showInBox,
    dismissError,
    stepError,
    holdInfo,
  } = useMessages();
  const [pickedPaths, setPickedPaths] = useState<Set<string>>(new Set());
  const [commitDraft, setCommitDraft] = useState<CommitDraft>({
    subject: "",
    body: "",
    branch: "",
  });
  /**
   * When the model on screen was read, as a timestamp, or 0 before the first model arrives.
   *
   * The time is recorded when the model is adopted, and not read where it is used. A commit's
   * age belongs to the data that it describes, and `Date.now()` in a render would make that
   * render impure. The enrichment paths below leave the time alone, because a pull request
   * status that arrives does not make the commits any younger.
   */
  const [modelReadAt, setModelReadAt] = useState(0);
  const [pullRequestsLoading, setPullRequestsLoading] = useState(false);

  /**
   * Paths git reported as dirty at the last reconcile.
   *
   * A ref, not state. It is read only to find whether a path is newly dirty, and as state
   * it would re-render on every poll that changed nothing.
   */
  const knownPaths = useRef<Set<string>>(new Set());
  const pullRequestsRequested = useRef(false);

  /** The operation whose reply is being handled, or null between replies. */
  const reportingOn = useRef<number | null>(null);

  /**
   * Report an outcome: in the message box now, and in the Activity panel for afterwards,
   * under the operation whose reply raised it. An error stays in the box until it is
   * dismissed, and `command` is the `git` or `gh` command whose output it is.
   */
  const showMessage = useCallback(
    (text: string, isError = true, command?: string) => {
      showInBox(text, isError, command);
      recordMessage(reportingOn.current, text, isError);
    },
    [showInBox]
  );

  /** Run `report`, with each message it shows filed under the operation that `response` names. */
  const reportingFor = useCallback(
    <T>(response: RpcResult<unknown>, report: () => T): T => {
      reportingOn.current = response.activity ?? null;
      try {
        return report();
      } finally {
        reportingOn.current = null;
      }
    },
    []
  );

  /**
   * Reconcile the selection with what git now reports.
   *
   * A path that is no longer dirty (committed, reverted, or absorbed) is dropped, and a
   * newly dirty path arrives ticked. Without the drop, a stale path would be sent to
   * `commit`, which refuses any path that git does not report as changed.
   *
   * `known` holds the previous set, read before the ref changes, because React may run an
   * updater more than once, and long after the call that queued it. An updater that read
   * `knownPaths.current` itself would read the set that this call just stored. It would
   * count every path as already seen, and leave unticked a file that the reader started
   * editing.
   */
  const syncSelection = useCallback((uncommitted: FileChange[]) => {
    const changed = new Set(uncommitted.map(file => file.path));
    const known = knownPaths.current;
    knownPaths.current = changed;
    setPickedPaths(picked => {
      const next = new Set<string>();
      for (const path of changed) {
        // A newly dirty path arrives ticked, and an existing path keeps its state.
        if (!known.has(path) || picked.has(path)) {
          next.add(path);
        }
      }
      return next;
    });
  }, []);

  /** The sequence of the model on screen. `RenderModel.sequence` says what it orders. */
  const shownSequence = useRef(0);

  /**
   * Put `next` on screen, unless a newer read is already there. Returns whether it did.
   */
  const adoptModel = useCallback(
    (next: RenderModel): boolean => {
      if (next.sequence < shownSequence.current) {
        return false;
      }
      shownSequence.current = next.sequence;
      syncSelection(next.uncommitted);
      setModelReadAt(Date.now());
      // A row that this read did not change keeps its object, so the tree draws only the
      // rows that changed. `reuseRows` says why `next` cannot go on screen as it arrived.
      setModel(current =>
        current ? { ...next, rows: reuseRows(current.rows, next.rows) } : next
      );
      return true;
    },
    [syncSelection]
  );

  /**
   * Fetch pull request status and adopt the model it returns.
   *
   * Only a full model is adopted. Pull request status is an enrichment, so a malformed
   * response leaves the screen as it is and does not blank the tree.
   */
  const loadPullRequests = useCallback(
    async (force: boolean) => {
      setPullRequestsLoading(true);
      const response = await rpc<RenderModel>("pullRequests", { force });
      setPullRequestsLoading(false);
      if (!response.ok) {
        if (force) {
          reportingFor(response, () => showMessage(response.error));
        }
        // The transport failed, so no model arrived with the outcome. Record the failure
        // for the header anyway, or the header would read as a success after a timeout.
        setModel(current =>
          current
            ? {
                ...current,
                pullRequestRefresh: {
                  lastAttemptSucceeded: false,
                  lastSuccessAt:
                    current.pullRequestRefresh?.lastSuccessAt ?? null,
                  lastError: response.error,
                },
              }
            : current
        );
        return;
      }
      if (!response.data || !Array.isArray(response.data.rows)) {
        return;
      }
      // This read began before the fetch did, so a write can have finished since. The pull
      // request status is cached on the host, and a fresh read includes it.
      if (!adoptModel(response.data)) {
        const fresh = await rpc<RenderModel>("model");
        if (fresh.ok && fresh.data) {
          adoptModel(fresh.data);
        }
      }
      // Explain an empty result only when the reader asked for it, so a plain git
      // repository shows no notice on every open.
      const notice = response.data.pullRequestNotice;
      if (force && notice) {
        reportingFor(response, () => showMessage(notice, false));
      }
    },
    [adoptModel, reportingFor, showMessage]
  );

  const loadModel = useCallback(
    async (silent = false, asRefresh = false) => {
      // `refresh` makes the host list this read in the Activity panel, under the button's name.
      const response = await rpc<RenderModel>(
        "model",
        asRefresh ? { refresh: true } : {}
      );
      if (!response.ok) {
        if (!silent) {
          reportingFor(response, () => showMessage(response.error));
        }
        // Replace the placeholder, so a first-load failure shows its reason and the screen
        // does not stay on the placeholder. A later poll that succeeds re-renders.
        setModel(current => {
          if (!current) {
            setLoadError(response.error);
          }
          return current;
        });
        return;
      }
      setLoadError(null);
      adoptModel(response.data!);
      // Pull request status costs a ~1s `gh` round trip, so the first paint uses whatever
      // is cached, and the fetch runs once afterwards, apart from the read.
      if (!pullRequestsRequested.current) {
        pullRequestsRequested.current = true;
        void loadPullRequests(false);
      }
    },
    [adoptModel, loadPullRequests, reportingFor, showMessage]
  );

  /**
   * The top bar's Refresh: re-read local state, then pull request status past its cache.
   *
   * In that order, so the tree repaints from the local read, which takes milliseconds, without
   * waiting for the network.
   */
  const refresh = useCallback(async () => {
    await loadModel(false, true);
    await loadPullRequests(true);
  }, [loadModel, loadPullRequests]);

  /**
   * First paint, then follow the host. The browser polls. In the webview, the extension's
   * file watcher drives the re-read, which is cheaper and immediate.
   *
   * The lint rule warns about a fetch in an effect, but an effect is the right shape here.
   * The effect subscribes to something outside React, a git repository that changes while the
   * page is open, and does not derive state from a prop. The `loaded` guard limits the first
   * load to one read, because `loadModel`'s identity changes whenever its own dependencies
   * do.
   *
   * The poll uses `setInterval` and not a recursive `setTimeout`, deliberately. The
   * end-to-end suite stubs `window.setInterval` before any page script runs, which stops the
   * poll from arriving between an action and a snapshot read. The stub would not stop a
   * timeout chain, and the pictures would have torn reads again.
   */
  const loaded = useRef(false);
  useEffect(() => {
    if (!loaded.current) {
      loaded.current = true;
      void loadModel();
    }
    if (inWebview) {
      return onHostRefresh(full => void (full ? refresh() : loadModel()));
    }
    const timer = setInterval(() => void loadModel(true), POLL_INTERVAL);
    return () => clearInterval(timer);
  }, [loadModel, refresh]);

  /**
   * Run a mutating action: one RPC, then the model it returns. Each message that the reply
   * raises is filed under the action's operation in the Activity panel.
   *
   * `selectSha` selects the commit that a rewrite produced. Every history edit replaces the
   * commit that it touched, so the sha that the panel was open on no longer exists, and an
   * action on it would fail with "not a local-only commit".
   */
  const runAction = useCallback(
    async <T>(
      action: string,
      payload: Record<string, unknown>,
      options: {
        onSuccess?: (data: T) => void;
        /** The model inside `data`, which most edits return. */
        modelFrom?: (data: T) => RenderModel | undefined;
        selectSha?: (data: T) => string | null | undefined;
        /** Re-read after a failure, because the repository may have changed anyway. */
        reloadOnError?: boolean;
      } = {}
    ): Promise<RpcResult<T>> => {
      const response = await rpc<T>(action, payload);
      return reportingFor(response, () => {
        if (!response.ok) {
          showMessage(response.error, true, response.command);
          if (options.reloadOnError) {
            void loadModel(true);
          }
          return response;
        }
        const data = response.data as T;
        const next = options.modelFrom?.(data);
        if (next) {
          adoptModel(next);
        }
        const sha = options.selectSha?.(data);
        if (sha !== undefined) {
          setSelectedSha(sha);
        }
        options.onSuccess?.(data);
        return response;
      });
    },
    [adoptModel, loadModel, reportingFor, showMessage]
  );

  const setPicked = useCallback((path: string, picked: boolean) => {
    setPickedPaths(current => {
      const next = new Set(current);
      if (picked) {
        next.add(path);
      } else {
        next.delete(path);
      }
      return next;
    });
  }, []);

  /**
   * One button for both directions. With everything ticked, the only useful action is to
   * clear, and a second button would be disabled half the time.
   */
  const toggleAllPicked = useCallback(() => {
    const paths = model?.uncommitted ?? [];
    setPickedPaths(current =>
      current.size === paths.length
        ? new Set()
        : new Set(paths.map(file => file.path))
    );
  }, [model]);

  return {
    model,
    loadError,
    selectedSha,
    setSelectedSha,
    messages,
    showMessage,
    dismissError,
    stepError,
    holdInfo,
    pickedPaths,
    setPicked,
    toggleAllPicked,
    commitDraft,
    setCommitDraft,
    modelReadAt,
    pullRequestsLoading,
    loadModel,
    loadPullRequests,
    refresh,
    runAction,
  };
}

export type Smartlog = ReturnType<typeof useSmartlog>;
