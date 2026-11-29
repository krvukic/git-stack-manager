/**
 * The smartlog: what the panels share, and where each one is wired up.
 *
 * Composition rather than behaviour. The repository's state lives in `useSmartlog`, and the
 * actions live in one hook per surface — `useRepositoryActions` for the top bar and the conflict
 * banner, `useCommitActions` for the tree and the commit panel, `useWorkingCopy` for the
 * uncommitted changes, `useCommitFiles` for the reads. What stays here is what no single surface
 * owns: which commit is selected, which drawer is open, whether the Activity panel is open, and
 * the sidebar's width.
 *
 * Nothing here reads the DOM to decide what to draw. That is the substance of the port: the
 * previous version rebuilt the tree with `innerHTML` on every refresh and then had to put
 * back what the rebuild destroyed — focus, the caret, a half-typed commit message, the
 * disabled state of five buttons. Those repairs are gone, along with the bugs they carried.
 */
import type { UICommit } from "#ui/renderModel";
import { useCallback, useMemo, useState } from "react";
import { ActivityBar } from "./components/ActivityBar";
import { ActivityPanel } from "./components/ActivityPanel";
import {
  ChangesOverlay,
  type WorkingChoosing,
} from "./components/ChangesOverlay";
import { CommitPanel } from "./components/CommitPanel";
import { ConfigDrawer } from "./components/ConfigDrawer";
import { ConflictBanner } from "./components/ConflictBanner";
import { ContextMenu } from "./components/ContextMenu";
import { type DrawerName } from "./components/Drawer";
import { EmptyState } from "./components/Field";
import { Hairline } from "./components/Hairline";
import { HelpDrawer } from "./components/HelpDrawer";
import { MessageBox } from "./components/MessageBox";
import { SplitPanel } from "./components/SplitPanel";
import { Splitter } from "./components/Splitter";
import { Tooltip } from "./components/Tooltip";
import { TopBar } from "./components/TopBar";
import { Tree } from "./components/Tree";
import { WorkingCopy } from "./components/WorkingCopy";
import { amendTargets, findCommit } from "./model/commits.mjs";
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
} from "./model/sidebarWidth.mjs";
import { rpc } from "./rpc";
import type { HostSettings } from "./settings";
import { useCommitActions } from "./state/useCommitActions";
import { useCommitFiles } from "./state/useCommitFiles";
import { commitMenuItems } from "./state/useCommitMenu";
import { useConfig } from "./state/useConfig";
import { useKeyboard } from "./state/useKeyboard";
import { useLineChoices } from "./state/useLineChoices";
import { useLineCounts } from "./state/useLineCounts";
import { useMergedBranchDeletion } from "./state/useMergedBranchDeletion";
import { useRepositoryActions } from "./state/useRepositoryActions";
import { useSmartlog } from "./state/useSmartlog";
import { useStoredWidth } from "./state/useStoredWidth";
import { useWorkingCopy } from "./state/useWorkingCopy";
import {
  readStoredActivityOpen,
  readStoredSidebarWidth,
  storeActivityOpen,
  storeSidebarWidth,
} from "./storage";

/**
 * The tree's scrolling column, shared by the loading branch and the loaded one.
 *
 * A constant rather than a component: both uses are `id="tree"` in two arms of the same render,
 * and the utilities stay legible in devtools where a wrapper would hide them.
 */
const TREE_SCROLLER = "flex-1 overflow-y-auto pt-3.5 pr-2 pb-10 pl-3.5";

export function App({ settings }: { settings: HostSettings }) {
  const smartlog = useSmartlog();
  const { model, selectedSha, setSelectedSha } = smartlog;
  const {
    config,
    update: updateConfig,
    reset: resetConfig,
    rowHeight,
  } = useConfig();

  const [openDrawer, setOpenDrawer] = useState<DrawerName | null>(null);
  /**
   * Where the right-click menu opened, and on which commit. The state holds no entries:
   * `commitMenuItems` builds them on each render, from the model on screen. So an open menu
   * shows current entries, and `openMenu` depends on neither the model nor the actions.
   */
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    sha: string;
  } | null>(null);
  const [activityOpen, setActivityOpen] = useState(readStoredActivityOpen);

  // Kept across loads and re-fitted to the window; the changes overlay's width works the same
  // way, through the same hook.
  const { width: sidebarWidth, onResize: onSidebarResize } = useStoredWidth({
    initial: () => readStoredSidebarWidth() ?? SIDEBAR_DEFAULT_WIDTH,
    clamp: clampSidebarWidth,
    store: storeSidebarWidth,
  });

  /**
   * The selected commit, or null when nothing is selected — *or* when what was selected no
   * longer exists, because it was folded away or replaced by a rewrite.
   *
   * Looking it up each render rather than clearing `selectedSha` in an effect. Both close the
   * panel, but the lookup closes it in the same paint that dropped the commit; an effect
   * renders once with a stale sha first, which is the frame where the panel's buttons still
   * point at a commit git no longer has.
   */
  const selectedCommit = useMemo(
    () => (model && selectedSha ? findCommit(model, selectedSha) : null),
    [model, selectedSha]
  );

  const repository = useRepositoryActions(smartlog);
  const commitActions = useCommitActions(smartlog, config.draftByDefault);
  const commitFiles = useCommitFiles(smartlog);
  const lineCounts = useLineCounts(model, config.showLineCounts);
  // A file reset while its diff is on screen is read again, so the overlay stops showing the
  // lines the reset just dropped.
  const lineChoices = useLineChoices(
    smartlog,
    commitFiles.refreshWorkingCopyChanges
  );
  const workingCopy = useWorkingCopy(smartlog, selectedCommit, lineChoices);
  const { closeChanges } = commitFiles;
  const { amendInto, openCommitForm } = workingCopy;

  const choosing = useMemo((): WorkingChoosing => {
    const uncommitted = model?.uncommitted ?? [];
    return {
      rowPaths: new Set(uncommitted.map(file => file.path)),
      pickedPaths: smartlog.pickedPaths,
      choices: lineChoices.choices,
      chooser: lineChoices.chooser,
      targets: model ? amendTargets(model) : [],
      selectedSha,
      canAct:
        !model?.conflict &&
        uncommitted.some(file => smartlog.pickedPaths.has(file.path)),
      amending: workingCopy.amending,
      // The form sits under the list the overlay covers, so the overlay makes way for it.
      onCommit: () => {
        closeChanges();
        openCommitForm();
      },
      onAmend: target =>
        void amendInto(target).then(response => {
          if (response.ok) {
            closeChanges();
          }
        }),
    };
  }, [
    amendInto,
    closeChanges,
    lineChoices.chooser,
    lineChoices.choices,
    model,
    openCommitForm,
    selectedSha,
    smartlog.pickedPaths,
    workingCopy.amending,
  ]);
  useMergedBranchDeletion(smartlog, config.deleteMergedBranches);

  const { showMessage } = smartlog;
  const copyFailed = useCallback(
    () =>
      showMessage("Could not reach the clipboard. Select the text to copy it."),
    [showMessage]
  );

  const openUrl = useCallback((url: string) => {
    void rpc("openUrl", { url });
  }, []);

  /** Kept across loads, so the panel a reader opened is still open after a reload. */
  const showActivity = useCallback((open: boolean) => {
    storeActivityOpen(open);
    setActivityOpen(open);
  }, []);

  const toggleDrawer = useCallback((name: string) => {
    setOpenDrawer(current => (current === name ? null : (name as DrawerName)));
  }, []);

  /**
   * Stable, so the menu's own dismissal listeners are registered once rather than on
   * every render the five-second poll causes.
   */
  const closeMenu = useCallback(() => setMenu(null), []);

  /**
   * The tree's handlers. `Tree` states why each one must be the same function on every
   * render. An inline arrow function here would draw every row again on each keystroke in the
   * commit form.
   */
  const selectCommit = useCallback(
    (commit: UICommit) => setSelectedSha(commit.sha),
    [setSelectedSha]
  );
  const openMenu = useCallback(
    (event: React.MouseEvent, commit: UICommit) => {
      event.preventDefault();
      setSelectedSha(commit.sha);
      setMenu({ x: event.clientX, y: event.clientY, sha: commit.sha });
    },
    [setSelectedSha]
  );
  const { gotoCommit } = commitActions;
  const gotoRow = useCallback(
    (commit: UICommit) => void gotoCommit(commit),
    [gotoCommit]
  );
  const { gotoTrunk, gotoBranch } = repository;
  const gotoTrunkRow = useCallback(() => void gotoTrunk(), [gotoTrunk]);
  const gotoBranchRow = useCallback(
    (branch: string) => void gotoBranch(branch),
    [gotoBranch]
  );

  const closeTopmost = useCallback(() => {
    // Innermost first: the context menu sits over everything, then the diff overlay over
    // the split panel, which sits over the panel — so one Escape dismisses whatever is
    // actually on top rather than clearing the selection out from under it.
    if (menu) {
      closeMenu();
      return;
    }
    if (commitFiles.changes) {
      commitFiles.closeChanges();
      return;
    }
    if (commitActions.split) {
      commitActions.closeSplit();
      return;
    }
    setSelectedSha(null);
  }, [closeMenu, commitActions, commitFiles, menu, setSelectedSha]);

  useKeyboard({
    model,
    selectedSha,
    onSelect: setSelectedSha,
    onGoto: commit => void commitActions.gotoCommit(commit),
    onAbsorb: () => void workingCopy.previewAbsorb(),
    onUndo: () => void repository.undoLast(),
    onRefresh: () => void smartlog.refresh(),
    onToggleActivity: () => showActivity(!activityOpen),
    onToggleHelp: () => toggleDrawer("help"),
    onCloseTopmost: closeTopmost,
  });

  const menuCommit = model && menu ? findCommit(model, menu.sha) : null;

  if (!model) {
    return (
      <>
        <div id="tree" className={TREE_SCROLLER}>
          <EmptyState>{smartlog.loadError ?? "Loading…"}</EmptyState>
        </div>
        <MessageBox
          messages={smartlog.messages}
          onDismissError={smartlog.dismissError}
          onStepError={smartlog.stepError}
          onHoldInfo={smartlog.holdInfo}
          onCopyFailed={copyFailed}
        />
        <Tooltip />
      </>
    );
  }

  return (
    <>
      <TopBar
        model={model}
        version={settings.version}
        activityOpen={activityOpen}
        openDrawer={openDrawer}
        pullRequestsLoading={smartlog.pullRequestsLoading}
        pulling={repository.pulling}
        onPull={() => void repository.pull()}
        onUndo={() => void repository.undoLast()}
        onRefresh={() => void smartlog.refresh()}
        onToggleActivity={() => showActivity(!activityOpen)}
        onOpenActivity={() => showActivity(true)}
        onToggleDrawer={toggleDrawer}
      />
      <ActivityBar />
      <div id="main" className="flex min-h-0 flex-1">
        {/* The left column stacks the tree over the Activity panel: while it is open the
            panel takes the bottom quarter, and the tree scrolls in what remains. The panel spans the full height at
            the right. `min-w-0` so a long subject shrinks the column rather than widening it. */}
        <div id="left" className="flex min-w-0 flex-1 flex-col">
          <ConflictBanner
            conflict={model.conflict}
            continuing={repository.continuing}
            onMergeTool={() => void repository.openMergeTool()}
            onContinue={() => void repository.continueRebase()}
            onAbort={() => void repository.abortRebase()}
          />
          <ConfigDrawer
            isOpen={openDrawer === "config"}
            config={config}
            onChange={updateConfig}
            onReset={resetConfig}
            onClose={() => toggleDrawer("config")}
          />
          <HelpDrawer
            isOpen={openDrawer === "help"}
            onClose={() => toggleDrawer("help")}
          />
          {/* Bottom padding well past the last row, so the deepest stack is not flush
              against the Activity panel and can still be scrolled clear of it. */}
          <div id="tree" className={TREE_SCROLLER}>
            {model.uncommitted.length ? (
              <WorkingCopy
                model={model}
                pickedPaths={smartlog.pickedPaths}
                choices={lineChoices.choices}
                amendTarget={selectedCommit}
                commitDraft={smartlog.commitDraft}
                commitFormOpen={workingCopy.commitFormOpen}
                committing={workingCopy.committing}
                absorbPlan={workingCopy.absorbPlan}
                absorbing={workingCopy.absorbing}
                discardTarget={workingCopy.discardTarget}
                discarding={workingCopy.discarding}
                onPick={lineChoices.pickFile}
                onToggleAll={lineChoices.toggleAll}
                onViewChanges={() => void commitFiles.showWorkingCopyChanges()}
                onChooseLines={path =>
                  void commitFiles.showWorkingCopyChanges(path)
                }
                onOpenDiff={(file, background) =>
                  void commitFiles.openWorkingCopyDiff(file, background)
                }
                onRequestDiscard={workingCopy.requestDiscard}
                onConfirmDiscard={() => void workingCopy.confirmDiscard()}
                onCancelDiscard={workingCopy.cancelDiscard}
                onDraftChange={smartlog.setCommitDraft}
                onOpenCommitForm={workingCopy.openCommitForm}
                onCancelCommitForm={workingCopy.closeCommitForm}
                onCommit={() => void workingCopy.commitPicked()}
                onAmendInto={() => void workingCopy.amendInto()}
                onPreviewAbsorb={() => void workingCopy.previewAbsorb()}
                onApplyAbsorb={() => void workingCopy.applyAbsorb()}
                onCancelAbsorb={workingCopy.closeAbsorbPlan}
              />
            ) : null}
            {model.uncommitted.length ? <Hairline className="mb-2" /> : null}
            <Tree
              rows={model.rows}
              headBranch={model.headBranch}
              emptyText={
                model.error ||
                `No local branches ahead of ${model.trunkRef || "trunk"}. Commit something to see your stacks here.`
              }
              rowHeight={rowHeight}
              selectedSha={selectedSha}
              dimForeign={config.dimOtherAuthors}
              showDate={config.showDate}
              lineCounts={config.showLineCounts ? lineCounts : null}
              readAt={config.showDate ? smartlog.modelReadAt : 0}
              onSelect={selectCommit}
              onContextMenu={openMenu}
              onGoto={gotoRow}
              onGotoTrunk={gotoTrunkRow}
              onGotoBranch={gotoBranchRow}
              onOpenUrl={openUrl}
            />
          </div>
          <ActivityPanel hidden={!activityOpen} />
        </div>
        <Splitter
          isOpen={Boolean(selectedCommit)}
          width={sidebarWidth}
          onResize={onSidebarResize}
        />
        {selectedCommit ? (
          <CommitPanel
            // Keyed on the sha, so a rewrite that replaces the commit remounts the panel with
            // the new one rather than leaving a dead sha on screen. See the panel's own header
            // for why the sha alone covers the message too.
            key={selectedCommit.sha}
            commit={selectedCommit}
            model={model}
            files={commitFiles.files}
            fileClick={config.fileClick}
            width={sidebarWidth}
            submitting={commitActions.submitting}
            amending={commitActions.amending}
            onAmendMessage={message =>
              void commitActions.amendMessage(selectedCommit.sha, message)
            }
            onAmendWorkingChanges={() => void workingCopy.amendWorkingChanges()}
            onGoto={() => void commitActions.gotoCommit(selectedCommit)}
            draftByDefault={config.draftByDefault}
            onSetDraft={(branch, draft) =>
              void commitActions.setDraft(branch, draft)
            }
            onSubmit={() => void commitActions.submitCommit(selectedCommit)}
            onSubmitStack={() => void commitActions.submitStack(selectedCommit)}
            onViewChanges={() =>
              void commitFiles.showChanges(selectedCommit.sha)
            }
            onOpenAllFiles={() => commitFiles.openAllFiles(selectedCommit.sha)}
            onOpenDiff={(file, background) =>
              void commitFiles.openFileDiff(
                selectedCommit.sha,
                file,
                background
              )
            }
            onOpenFile={(file, background) =>
              commitFiles.openCurrentFile(
                selectedCommit.sha,
                file.path,
                background
              )
            }
            onOpenUrl={openUrl}
          />
        ) : (
          <div id="sidebar" />
        )}
      </div>
      <SplitPanel
        split={commitActions.split}
        splitting={commitActions.splitting}
        onCancel={commitActions.closeSplit}
        onApply={(selected, firstMessage, secondMessage) =>
          void commitActions.applySplit(selected, firstMessage, secondMessage)
        }
      />
      <ChangesOverlay
        changes={commitFiles.changes}
        choosing={choosing}
        onClose={commitFiles.closeChanges}
      />
      <ContextMenu
        // The menu closes when the model no longer holds its commit. An amend, for example,
        // can replace the commit while the menu is open.
        menu={menuCommit ? menu : null}
        items={
          menuCommit ? commitMenuItems(model, menuCommit, commitActions) : []
        }
        onClose={closeMenu}
      />
      <Tooltip />
      <MessageBox
        messages={smartlog.messages}
        onDismissError={smartlog.dismissError}
        onStepError={smartlog.stepError}
        onHoldInfo={smartlog.holdInfo}
        onCopyFailed={copyFailed}
      />
    </>
  );
}
