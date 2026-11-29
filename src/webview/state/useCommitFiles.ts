/**
 * What a commit changed, and every way of looking at it: the panel's file list, one file's
 * diff, the file as it is now, and the whole-commit diff overlay. The working copy's own
 * changes use the same code, with a read and an opener of their own.
 *
 * The hook only reads. Nothing here changes the repository, so the hook is separate from the
 * action hooks. The host chooses how a diff opens: VS Code has a diff editor, and the web
 * host has none. So when the host refuses, the diff opens in the overlay, scoped to one file.
 * The button then works in both hosts and is not disabled in one.
 */
import type { CommitDiff } from "#git/diff";
import type { FileChange } from "#git/snapshot";
import type { WorkingFileDiff } from "#history/partialSelection";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangesState } from "../components/ChangesOverlay";
import type { FilesState } from "../components/CommitPanel";
import { findCommit } from "../model/commits.mjs";
import { rpc } from "../rpc";
import type { Smartlog } from "./useSmartlog";

export function useCommitFiles(smartlog: Smartlog) {
  const { model, selectedSha, showMessage } = smartlog;
  const [files, setFiles] = useState<FilesState>({ state: "loading" });
  const [changes, setChanges] = useState<ChangesState>(null);

  /**
   * The files of whichever commit is selected.
   *
   * `current` discards a response when the selection has changed since the request, so a
   * slow read for one commit cannot fill the panel of another. That is why the click does not
   * simply await the read.
   *
   * The lint rule flags the `setFiles` below, because a state write in an effect is usually
   * derived state that the render should compute. This write is different: the effect sends a
   * request to the host that is keyed on a prop, and the "loading" write puts the panel in
   * that state while the request is pending.
   */
  useEffect(() => {
    if (!selectedSha) {
      return;
    }
    let current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- an async read, not derived state
    setFiles({ state: "loading" });
    void rpc<FileChange[]>("files", { sha: selectedSha }).then(response => {
      if (!current) {
        return;
      }
      setFiles(
        response.ok
          ? { state: "ready", files: response.data ?? [] }
          : { state: "error", error: response.error }
      );
    });
    return () => {
      current = false;
    };
  }, [selectedSha]);

  // The scope that the overlay was last opened on while it shows the uncommitted changes,
  // and null otherwise. A refresh reads it to find whether it has anything to read again.
  const workingCopyScope = useRef<{ onlyPath: string | null } | null>(null);

  const closeChanges = useCallback(() => {
    workingCopyScope.current = null;
    setChanges(null);
  }, []);

  /**
   * The checked-out commit's whole diff goes to the host first, because the host's
   * multi-diff editor keeps the files editable. When the host refuses, as the web host does
   * and as any host does once HEAD has moved, the diff opens in the overlay. A scoped read is
   * itself the fallback of a refused `openDiff`, so it skips the host.
   */
  const showChanges = useCallback(
    async (sha: string, onlyPath: string | null = null) => {
      workingCopyScope.current = null;
      if (
        !onlyPath &&
        model?.headSha === sha &&
        (await rpc("openCommitChanges", { sha })).ok
      ) {
        return;
      }
      const commit = model ? findCommit(model, sha) : null;
      const title = onlyPath
        ? onlyPath
        : `Changes in ${commit ? commit.shortSha : sha.slice(0, 8)}`;
      setChanges({ state: "loading", title });
      const response = await rpc<CommitDiff>("commitDiff", { sha });
      if (!response.ok) {
        setChanges({ state: "error", title, error: response.error });
        return;
      }
      const all = response.data?.files ?? [];
      setChanges({
        state: "ready",
        title,
        // The state includes the sha, because a file that the viewer draws and does not
        // diff, such as an image, has to fetch its own blobs. The diff alone does not say
        // where from.
        sha,
        files: onlyPath ? all.filter(file => file.path === onlyPath) : all,
      });
    },
    [model]
  );

  /**
   * The same read for the changes that no commit holds: the working copy against HEAD, staged
   * changes included. `onlyPath` scopes the read itself, where `showChanges` above filters
   * the response. The host reads an untracked file from disk to show it, so a request for one
   * row must not read every other row first.
   */
  const showWorkingCopyChanges = useCallback(
    async (onlyPath: string | null = null, quiet = false) => {
      workingCopyScope.current = { onlyPath };
      const title = onlyPath
        ? `${onlyPath} — uncommitted`
        : "Uncommitted changes";
      if (!quiet) {
        setChanges({ state: "loading", title });
      }
      const response = await rpc<{ files: WorkingFileDiff[] }>(
        "workingCopyDiff",
        onlyPath ? { path: onlyPath } : {}
      );
      // The reader may have closed the overlay, or opened a commit's, while this request was
      // pending.
      if (workingCopyScope.current?.onlyPath !== onlyPath) {
        return;
      }
      if (!response.ok) {
        setChanges({ state: "error", title, error: response.error });
        return;
      }
      // Null where a commit's read has a sha. The null tells an image to fetch its after
      // side from disk.
      setChanges({
        state: "ready",
        title,
        sha: null,
        files: response.data?.files ?? [],
      });
    },
    []
  );

  /**
   * Reads the uncommitted changes again when the overlay shows them. The read skips the
   * loading state, so a file whose choice was reset redraws in place and does not scroll away.
   */
  const refreshWorkingCopyChanges = useCallback(() => {
    const scope = workingCopyScope.current;
    if (scope) {
      void showWorkingCopyChanges(scope.onlyPath, true);
    }
  }, [showWorkingCopyChanges]);

  /**
   * `background` asks the host for a tab that does not take focus, which is what a
   * modifier-click means. The web host has no tabs and ignores it.
   */
  const openFileDiff = useCallback(
    async (sha: string, file: FileChange, background = false) => {
      const response = await rpc("openDiff", {
        sha,
        path: file.path,
        oldPath: file.oldPath,
        background,
      });
      if (response.ok) {
        return;
      }
      await showChanges(sha, file.path);
    },
    [showChanges]
  );

  /**
   * One uncommitted change in the diff editor: HEAD's version against the file on disk. A
   * request with no sha means the working copy. The web host has no diff editor at all, so it
   * falls back to the overlay scoped to this file, exactly as a commit's diff does.
   */
  const openWorkingCopyDiff = useCallback(
    async (file: FileChange, background = false) => {
      const response = await rpc("openDiff", {
        path: file.path,
        oldPath: file.oldPath,
        background,
      });
      if (response.ok) {
        return;
      }
      await showWorkingCopyChanges(file.path);
    },
    [showWorkingCopyChanges]
  );

  const openCurrentFile = useCallback(
    (sha: string, path: string, background = false) => {
      void rpc("openFile", { path, sha, background }).then(response => {
        if (response.ok === false) {
          showMessage(response.error);
        }
      });
    },
    [showMessage]
  );

  /**
   * Open every file of the commit whose list is on screen, in the order the list shows them.
   *
   * The request sends the paths, and the host does not read the commit again. So the tabs
   * are exactly the rows that the reader was looking at. Otherwise a refresh between the read
   * and the click would open a different set from the one they clicked on. The hook sends one
   * request and not one per file, because the host opens the files in sequence, and a race
   * between requests would scramble the tab order.
   */
  const openAllFiles = useCallback(
    (sha: string) => {
      if (files.state !== "ready" || !files.files.length) {
        return;
      }
      void rpc("openFiles", {
        sha,
        paths: files.files.map(file => file.path),
      }).then(response => {
        if (response.ok === false) {
          showMessage(response.error);
        }
      });
    },
    [files, showMessage]
  );

  return {
    files,
    changes,
    closeChanges,
    showChanges,
    showWorkingCopyChanges,
    refreshWorkingCopyChanges,
    openFileDiff,
    openWorkingCopyDiff,
    openCurrentFile,
    openAllFiles,
  };
}
