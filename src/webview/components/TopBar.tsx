/**
 * The top bar. Actions are on the left, in the order that a session uses them: catch up, then
 * rewrite, then re-read. The view controls are apart on the right, because they change what
 * you see and not what the repository contains.
 *
 * The activity slot is beside `Refresh`, and shows the freshness note while nothing runs. The
 * note is not beside the repository name, because there it read as a property of the
 * repository. A button and the outcome of its last run are one thing, so the two are one group.
 */
import type { RenderModel } from "#ui/renderModel";
import { canUndo } from "../model/actionGuards.mjs";
import { truncate } from "../model/commits.mjs";
import { ActivitySlot } from "./ActivitySlot";
import { Button } from "./Button";

/**
 * A hairline between the groups of actions (catch up, rewrite, re-read), so the row reads as
 * three short lists and not as one long strip. A hairline works better than spacing alone,
 * which looks accidental at this density.
 */
function Separator() {
  return <span className="mx-0.5 h-4.5 w-px flex-none bg-edge" />;
}

export type TopBarProps = {
  model: RenderModel;
  /** The extension's version. Empty when no host stamped one. See `settings.ts`. */
  version: string;
  activityOpen: boolean;
  openDrawer: string | null;
  pullRequestsLoading: boolean;
  pulling: boolean;
  onPull: () => void;
  onUndo: () => void;
  onRefresh: () => void;
  onToggleActivity: () => void;
  /** Opens the Activity panel. A click on the slot calls it. */
  onOpenActivity: () => void;
  onToggleDrawer: (name: string) => void;
};

export function TopBar({
  model,
  version,
  activityOpen,
  openDrawer,
  pullRequestsLoading,
  pulling,
  onPull,
  onUndo,
  onRefresh,
  onToggleActivity,
  onOpenActivity,
  onToggleDrawer,
}: TopBarProps) {
  const conflicted = Boolean(model.conflict);
  return (
    <div
      id="topbar"
      // The bar scrolls sideways rather than wrapping. A wrapped bar doubles its height in a
      // narrow window, which looks like a rendering fault. Scrolling keeps every label on one
      // line.
      className="flex flex-none items-center gap-2 overflow-x-auto overflow-y-hidden border-b border-b-edge px-3.5 py-2"
    >
      {/* The build you are looking at, first on the row, because a bug report starts with that
          question. Rendered only when a host stamped a version, so a bare `v` never appears.
          The recorded screenshots print a fixed placeholder instead, so a release does not
          re-record them. `PINNED_VERSION` in the snapshot fixture explains why. */}
      {version ? (
        <span
          className="flex-none font-[monospace] text-meta whitespace-nowrap text-muted"
          id="version"
          title={`Git Stack Manager ${version}`}
        >
          v{version}
        </span>
      ) : null}
      {/* The repository name and trunk ref are the first to lose their space. They are
          context and not controls, and a narrow window must keep the buttons reachable. */}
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
        // Pulling mid-rebase would move the branch that git is replaying onto.
        disabled={conflicted || pulling}
        title="Fetch and fast-forward the branch you are on. Never merges or rebases, so a diverged branch is refused rather than quietly rewritten."
        onClick={onPull}
      >
        {pulling ? "Pulling…" : "Pull"}
      </Button>
      <Button
        id="btn-undo"
        // The `u` shortcut shares `canUndo`, which explains why a conflict leaves this button
        // enabled while Pull above is disabled.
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
      {/* Refresh and the slot are one unit: a button and the outcome of its last run. The gap
          is smaller than the bar's own gap, so the pair reads as a group, apart from the next
          button. */}
      <span className="inline-flex items-center gap-1.5">
        <Button
          id="btn-refresh"
          // Disabled only while pull request status loads, which the slot beside it counts.
          // The local read has finished by then, and every file save and ref move already runs
          // that read without the button.
          disabled={pullRequestsLoading}
          title="Re-read local git state (branches, commits, and the working copy), then pull request status through the gh CLI. The panel re-reads local state by itself and keeps pull request status for a minute. This button reads both now."
          onClick={onRefresh}
        >
          {pullRequestsLoading ? "Refreshing PRs…" : "Refresh"}
        </Button>
        <ActivitySlot model={model} onOpen={onOpenActivity} />
      </span>
      {/* Pushes the view controls to the right. Everything before it stays left. */}
      <span className="flex-1" />
      <Button
        id="btn-activity"
        aria-pressed={activityOpen}
        title="Show or hide the Activity panel: what is running and queued, and each finished operation with its messages and the git commands it ran."
        onClick={onToggleActivity}
      >
        Activity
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
