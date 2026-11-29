/**
 * The smartlog's state, and every action that changes it.
 *
 * One hook rather than a store: the whole UI reads one `RenderModel` and the actions all
 * do the same thing to it — run one RPC, report its outcome, adopt the model it
 * returns. Nothing here reaches into the DOM, so what the previous version needed a
 * `sync…` function for (button labels, disabled states, selection counts) is now derived
 * where it is rendered.
 *
 * The working-copy selection and the commit draft still live here rather than in the
 * inputs that show them, and for the original reason: the browser host polls every five
 * seconds, so a draft held only in the DOM was destroyed mid-sentence. Keeping them in
 * state is what makes the poll invisible — React reconciles the input rather than
 * rebuilding it, so the caret no longer needs saving and restoring either.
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
 * which is what building a stack does; the form insists on a name only where the host would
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
   * When the model on screen was read, as a timestamp, or 0 before the first one arrives.
   *
   * Recorded on adoption rather than read where it is used: a commit's age belongs to the
   * data it describes, and `Date.now()` in a render would make that render impure. The
   * enrichment paths below leave it alone — a pull request status arriving does not make the
   * commits any younger.
   */
  const [modelReadAt, setModelReadAt] = useState(0);
  const [pullRequestsLoading, setPullRequestsLoading] = useState(false);

  /**
   * Paths git reported as dirty at the last reconcile.
   *
   * A ref, not state: it is only read to decide whether a path is newly dirty, and making
   * it state would re-render on every poll that changed nothing.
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

  /** Run `report`, with each message it shows filed under the operation `response` names. */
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
   * A path that stopped being dirty — committed, reverted, absorbed — is dropped, and a
   * newly dirty one arrives ticked. Without the drop, a stale path would be sent to
   * `commit`, which refuses anything git does not report as changed.
   *
   * The previous set is read into `known` before the ref moves, because React may run an
   * updater more than once and long after the call that queued it. An updater that read
   * `knownPaths.current` itself would see the set this call just installed, count every path
   * as already seen, and leave a file the reader started editing unticked.
   */
  const syncSelection = useCallback((uncommitted: FileChange[]) => {
    const changed = new Set(uncommitted.map(file => file.path));
    const known = knownPaths.current;
    knownPaths.current = changed;
    setPickedPaths(picked => {
      const next = new Set<string>();
      for (const path of changed) {
        // Newly dirty arrives ticked; an existing path keeps whatever it was.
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
   * Put `next` on screen, unless a newer read is already there. Answers whether it did.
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
   * Only a full model is adopted: pull request status is an enrichment, so a malformed
   * response leaves what is on screen alone rather than blanking the tree.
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
        // The transport failed, so no model arrived to carry the outcome. Say so in the
        // header anyway, or a timeout leaves it reading as a success.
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
      // This read began before the fetch did, so a write can have landed since. The pull
      // request status is cached on the host, and a fresh read picks it up.
      if (!adoptModel(response.data)) {
        const fresh = await rpc<RenderModel>("model");
        if (fresh.ok && fresh.data) {
          adoptModel(fresh.data);
        }
      }
      // Explain an empty result only when it was asked for, so a plain git repository
      // does not nag on every open.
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
        // Replace the placeholder so a first-load failure carries its reason instead of
        // freezing; a later poll that recovers re-renders.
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
      // is cached and the fetch happens once, out of band, afterwards.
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
   * First paint, then keep up with the host. The browser polls; in the webview the extension's
   * file watcher drives the re-read, which is cheaper and immediate.
   *
   * Fetching in an effect is what the lint rule warns about, and here it is the right shape
   * anyway: this is a subscription to something outside React — a git repository that changes
   * under us — not state derived from a prop. The `loaded` guard is what keeps it to one read,
   * since `loadModel`'s identity changes whenever its own dependencies do.
   *
   * `setInterval` rather than a recursive `setTimeout`, deliberately: the end-to-end suite
   * stubs `window.setInterval` before any page script runs, which is how it stops the poll
   * from landing between an action and a snapshot read. A timeout chain would slip past that
   * and reintroduce torn reads in the pictures.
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
   * `selectSha` follows the commit a rewrite produced, because every history edit
   * replaces the commit it touched — so the sha the panel was open on no longer exists,
   * and acting on it would fail with "not a local-only commit".
   */
  const runAction = useCallback(
    async <T>(
      action: string,
      payload: Record<string, unknown>,
      options: {
        onSuccess?: (data: T) => void;
        /** Model carried inside `data`, which most edits return. */
        modelFrom?: (data: T) => RenderModel | undefined;
        selectSha?: (data: T) => string | null | undefined;
        /** Re-read after a failure, since the repository may have moved anyway. */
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
   * One button for both directions: with everything ticked the only useful action is
   * clearing, and a second button would sit disabled half the time.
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
