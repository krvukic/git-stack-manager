/**
 * Actions on the left, in the order a session uses them: catch up, then rewrite, then
 * re-read. The view controls sit apart on the right, because they change what you see
 * rather than what the repository contains.
 *
 * `Refresh` carries the activity slot, which shows the freshness note while nothing runs,
 * rather than that note floating beside the repository name where it read as a property of
 * the repository. The two are one thing — a button and the outcome of the last time it ran —
 * so they are one group.
 */
import type { RenderModel } from "#ui/renderModel";
import { canUndo } from "../model/actionGuards.mjs";
import { truncate } from "../model/commits.mjs";
import { ActivitySlot } from "./ActivitySlot";
import { Button } from "./Button";

/**
 * A hairline between groups of actions — catch up, rewrite, re-read — so the row reads as
 * three short lists instead of one long undifferentiated strip. Cheaper than spacing alone,
 * which at this density just looks like an accident.
 */
function Separator() {
  return <span className="mx-0.5 h-4.5 w-px flex-none bg-edge" />;
}

export type TopBarProps = {
  model: RenderModel;
  /** The extension's version. Empty when no host stamped one; see `settings.ts`. */
  version: string;
  logHidden: boolean;
  unseenLogEntries: number;
  openDrawer: string | null;
  pullRequestsLoading: boolean;
  pulling: boolean;
  onPull: () => void;
  onUndo: () => void;
  onRefresh: () => void;
  onToggleLog: () => void;
  /** Open the command log, which the activity slot's click asks for. */
  onShowLog: () => void;
  onToggleDrawer: (name: string) => void;
};

export function TopBar({
  model,
  version,
  logHidden,
  unseenLogEntries,
  openDrawer,
  pullRequestsLoading,
  pulling,
  onPull,
  onUndo,
  onRefresh,
  onToggleLog,
  onShowLog,
  onToggleDrawer,
}: TopBarProps) {
  const conflicted = Boolean(model.conflict);
  return (
    <div
      id="topbar"
      // The bar scrolls sideways rather than wrapping. A wrapped bar doubles its height in a
      // narrow window, which reads as a rendering fault; scrolling keeps every label on one line.
      className="flex flex-none items-center gap-2 overflow-x-auto overflow-y-hidden border-b border-b-edge px-3.5 py-2"
    >
      {/* Which build you are looking at, first thing on the row — the question a bug report
          starts with. Rendered only when a host stamped a version, so a bare `v` never
          appears. The recorded screenshots print a fixed placeholder instead, so a release
          does not re-record them; `PINNED_VERSION` in the snapshot fixture says why. */}
      {version ? (
        <span
          className="flex-none font-[monospace] text-meta whitespace-nowrap text-muted"
          id="version"
          title={`Git Stack Manager ${version}`}
        >
          v{version}
        </span>
      ) : null}
      {/* The repository name and trunk ref give up their space first — they are context, not
          controls, and the buttons are what a narrow window must keep reachable. */}
      <span
        className="flex-none font-semibold whitespace-nowrap"
        id="repo-name"
      >
        {model.repoName || "repo"}
      </span>
      <span
        className="flex-none font-[monospace] text-body/auto whitespace-nowrap text-muted"
        id="trunk-name"
      >
        {model.trunkRef ? `trunk: ${model.trunkRef}` : "no trunk detected"}
      </span>
      <Separator />
      <Button
        id="btn-pull"
        // Pulling mid-rebase would move the branch git is replaying onto.
        disabled={conflicted || pulling}
        title="Fetch and fast-forward the branch you are on. Never merges or rebases, so a diverged branch is refused rather than quietly rewritten."
        onClick={onPull}
      >
        {pulling ? "Pulling…" : "Pull"}
      </Button>
      <Button
        id="btn-undo"
        // `canUndo` is shared with the `u` shortcut, and explains why a conflict leaves this
        // one alone while Pull above is dead.
        disabled={!canUndo(model)}
        title={
          model.undoLabel
            ? `Restore the refs that '${model.undoLabel}' moved. Your files are left alone.`
            : "Reverse the last history edit by restoring the refs it moved. Nothing to undo yet."
        }
        onClick={onUndo}
      >
        {model.undoLabel ? `Undo ${truncate(model.undoLabel, 22)}` : "Undo"}
      </Button>
      <Separator />
      {/* Refresh and the slot are one unit: a button plus the outcome of the last
          time it ran. The gap is tighter than the bar's own, so the pair groups visually before
          the eye reaches the next button. */}
      <span className="inline-flex items-center gap-1.5">
        <Button
          id="btn-refresh"
          // Dead only while pull request status loads, which the slot beside it counts: the
          // local read has landed by then, and every file save and ref move already runs it
          // without the button.
          disabled={pullRequestsLoading}
          title="Re-read local git state — branches, commits, working copy — and then pull request status through the gh CLI. The panel re-reads local state by itself and keeps pull request status for a minute; this button reads both now."
          onClick={onRefresh}
        >
          {pullRequestsLoading ? "Refreshing PRs…" : "Refresh"}
        </Button>
        <ActivitySlot model={model} onOpen={onShowLog} />
      </span>
      {/* Pushes the view controls to the right; everything before it stays left. */}
      <span className="flex-1" />
      <Button
        id="btn-log"
        title={
          logHidden
            ? "Show the command log — the git commands each action ran" +
              (unseenLogEntries
                ? `, ${unseenLogEntries} of them logged while it was hidden`
                : "")
            : "Hide the command log and give the tree its space back"
        }
        onClick={onToggleLog}
      >
        {logHidden
          ? `Show log${unseenLogEntries ? ` (${unseenLogEntries})` : ""}`
          : "Hide log"}
      </Button>
      <Button
        id="btn-help"
        title="Show or hide the help: a legend of every pill and badge the tree can draw, with a live sample of each, and the keyboard shortcuts this view responds to."
        onClick={() => onToggleDrawer("help")}
      >
        {openDrawer === "help" ? "Hide help" : "Help"}
      </Button>
      <Button
        id="btn-config"
        title="Set how the tree reads: where the branch pills go, what each row shows, and how large the text is. Choices are remembered."
        onClick={() => onToggleDrawer("config")}
      >
        Config
      </Button>
    </div>
  );
}
