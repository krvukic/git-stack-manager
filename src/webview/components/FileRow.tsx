/**
 * One file in a list: its status letter, its path, and what you can do with it.
 *
 * A row has one of two shapes. A `pickable` row carries the checkbox that sets whether the
 * change goes into the next commit or amend. A plain row is a link to the file, and every
 * commit's file list uses that shape.
 */
import type { FileChange } from "#git/snapshot";
import { classes } from "../classes";
import { backgroundModifierName, opensInBackground } from "../model/clicks.mjs";
import type { FileClick } from "../model/config.mjs";
import type { CheckState } from "../model/lineChoice.mjs";
import { IconButton, type IconSize } from "./Button";
import { Checkbox } from "./Checkbox";

/**
 * The key that opens a file in a background tab, named once per load.
 *
 * `navigator` cannot change while the page is loaded, so the tooltips below hold the name and
 * do not recompute it per row. A commit that touches two hundred files renders two hundred
 * tooltips.
 */
const BACKGROUND_KEY = backgroundModifierName(navigator.userAgent);

/** The shell that every file row shares. The hover actions depend on `group/file`. */
const FILE_ROW =
  "file group/file flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-0.75 hover:bg-card";

/**
 * The status letter, coloured by what happened to the file.
 *
 * The letters are git's own, in the colours that the editor uses for them in its own Source
 * Control view, so a reader who knows one knows the other. `?` is an untracked file, which git
 * reports separately but which is coloured as an addition here.
 */
const STATUS_COLOURS: Record<string, string> = {
  M: "text-mod",
  A: "text-add",
  "?": "text-add",
  D: "text-del",
  R: "text-accent",
  C: "text-accent",
  /** Git's letter for an unmerged path, which is always an error here. */
  U: "text-err",
};

function StatusLetter({
  status,
  onClick,
}: {
  status: string;
  onClick?: (event: React.MouseEvent) => void;
}) {
  return (
    <span
      className={classes(
        "w-3.5 flex-none text-center font-[monospace] font-bold",
        STATUS_COLOURS[status] ?? "text-fg"
      )}
      onClick={onClick}
    >
      {status}
    </span>
  );
}

/**
 * The path, truncated from the *left*.
 *
 * `direction: rtl` does that. A path that does not fit loses its leading directories and keeps
 * its filename, which is the part that a reader looks for. `text-left` aligns the path to the
 * left edge again, because `rtl` alone would align it to the right.
 */
function FilePath({ path, className }: { path: string; className?: string }) {
  return (
    <span
      className={classes("fp truncate text-left [direction:rtl]", className)}
      title={path}
    >
      {path}
    </span>
  );
}

/**
 * A working-copy row. It starts with the checkbox that sets whether the change goes into the
 * next commit or amend. The actions on the change follow: choose some of its lines, read it, or
 * discard it.
 *
 * Clicking the row selects nothing and opens nothing. The whole row used to be one target for
 * ticking, so a click on the diff icon beside it had to be precise. Only the box and the status
 * letter toggle the tick, which leaves the rest of the row free.
 *
 * The icons stay on screen, unlike a commit's row, where hovering reveals them. A commit's row
 * opens its own diff on a plain click, so its icons are a shortcut to something already
 * reachable. Here the icon is the only way to open the diff, and a reader would have to move the
 * pointer over the rows to find a control that appears only on hover.
 *
 * ± opens the changes overlay even where ⇄ opens the editor's diff, because the editor's diff has
 * no boxes to tick.
 *
 * The icons follow the path and are not at the panel's far edge, and they are one size larger
 * than a commit row's. On a wide panel the edge was too far from the name for the icons to read
 * as the file's controls.
 */
export function PickableFileRow({
  file,
  state,
  chosenLines,
  onPick,
  onChooseLines,
  onOpenDiff,
  onDiscard,
}: {
  file: FileChange;
  /** "some" when a few of the file's lines are left out. */
  state: CheckState;
  /** How many of the file's lines go in, when only some do. */
  chosenLines: { chosen: number; total: number } | null;
  onPick: (picked: boolean) => void;
  /** Opens the file where its lines are chosen, or null when it can only go in whole. */
  onChooseLines: (() => void) | null;
  onOpenDiff: (background: boolean) => void;
  onDiscard: () => void;
}) {
  return (
    // `pl-0`: this row starts at its checkbox, unlike a commit's file row, which is indented to
    // line up under the panel's heading.
    <div className={classes(FILE_ROW, "pl-0")}>
      <Checkbox
        className="pick mr-0.5"
        state={state}
        label={`Choose ${file.path}`}
        onToggle={onPick}
      />
      <StatusLetter
        status={file.status}
        onClick={() => onPick(state !== "all")}
      />
      <FilePath path={file.path} />
      {onChooseLines ? (
        <IconButton
          className="chooselines"
          size="large"
          alwaysVisible
          aria-label="Choose which lines of this change go in"
          data-tip="Choose which lines of this change go in"
          onClick={(event: React.MouseEvent) => {
            event.stopPropagation();
            onChooseLines();
          }}
        >
          ±
        </IconButton>
      ) : null}
      <FileAction
        kind="diff"
        size="large"
        alwaysVisible
        description={`Open diff view — this uncommitted change against HEAD. Hold ${BACKGROUND_KEY} to open it in a background tab.`}
        onRun={onOpenDiff}
      />
      <DiscardAction onDiscard={onDiscard} />
      {chosenLines ? (
        <span className="linecount ml-auto flex-none text-meta text-muted">
          {`${chosenLines.chosen} of ${chosenLines.total} lines`}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Discards one change. Source Control puts the same icon in the same place, for the same reason:
 * a change that you did not mean to make is per-file, and the alternative was a terminal.
 *
 * This is a component of its own and not a third `kind` on `FileAction`, because the two openers
 * read the modifier and this button must not. Deleting someone's work has no quieter variant,
 * so the click always goes through the confirmation that the caller opens.
 *
 * The button shows without hovering, unlike the openers. While it was hidden, a reader had to
 * find it by moving the pointer across the rows, and nobody looks for a way to undo an edit
 * that way. The ✕ and the deletion colour on hover give the warning that hiding the button was
 * meant to give, and the confirmation dialog is the actual guard on the click.
 */
function DiscardAction({ onDiscard }: { onDiscard: () => void }) {
  const description = "Discard this change, restoring the file";
  return (
    <IconButton
      className="discard"
      tone="danger"
      size="large"
      alwaysVisible
      aria-label={description}
      data-tip={description}
      onClick={(event: React.MouseEvent) => {
        event.stopPropagation();
        onDiscard();
      }}
    >
      ✕
    </IconButton>
  );
}

/**
 * The per-file actions are on the row and appear on hover, the way Sapling puts "open diff"
 * beside each file and Source Control puts its icons in the row's gutter. A header button that
 * acted on a "selected" file took two clicks, one to select the file and one to act, and the
 * first click already opened a tab.
 *
 * All three ways to open a file read the modifier: the row, the diff icon, and the file icon.
 * Holding the modifier opens the new tab behind this panel. Reading three files takes three
 * clicks, and an editor that took focus on each click would make the reader return here between
 * them.
 */
export function CommitFileRow({
  file,
  fileClick,
  onOpenDiff,
  onOpenFile,
}: {
  file: FileChange;
  fileClick: FileClick;
  onOpenDiff: (background: boolean) => void;
  onOpenFile: (background: boolean) => void;
}) {
  return (
    <div
      className={classes(FILE_ROW, "relative")}
      data-path={file.path}
      // The row itself runs the shortcut chosen in the Config drawer, so a plain click still
      // works for a reader who does not look for the icons.
      onClick={event => {
        const background = opensInBackground(event, navigator.userAgent);
        if (fileClick === "diff") {
          onOpenDiff(background);
          return;
        }
        onOpenFile(background);
      }}
    >
      <StatusLetter status={file.status} />
      <FilePath path={file.path} className="flex-1" />
      <FileAction
        kind="diff"
        description={`Open diff view — this commit against its parent. Hold ${BACKGROUND_KEY} to open it in a background tab.`}
        onRun={onOpenDiff}
      />
      <FileAction
        kind="file"
        description={`Open the current file in an editor. Hold ${BACKGROUND_KEY} to open it in a background tab.`}
        onRun={onOpenFile}
      />
    </div>
  );
}

/**
 * One of a row's actions, shown on hover unless `alwaysVisible` keeps it on screen.
 *
 * The actions are glyphs and not words, because the row is mainly a file path. A pair of
 * labelled buttons per row would take more width than the paths they belong to. Each glyph still
 * carries its own description, which the tooltip layer shows on hover.
 */
function FileAction({
  kind,
  description,
  size = "small",
  alwaysVisible = false,
  onRun,
}: {
  kind: "diff" | "file";
  description: string;
  size?: IconSize;
  alwaysVisible?: boolean;
  onRun: (background: boolean) => void;
}) {
  return (
    <IconButton
      className={kind}
      size={size}
      alwaysVisible={alwaysVisible}
      aria-label={description}
      data-tip={description}
      onClick={(event: React.MouseEvent) => {
        // The row has its own click handler, which would run straight after this one.
        event.stopPropagation();
        onRun(opensInBackground(event, navigator.userAgent));
      }}
    >
      {/* ⇄ for a diff, as two sides compared, and a document glyph for the file itself. */}
      {kind === "diff" ? "⇄" : "🗎"}
    </IconButton>
  );
}

/** A conflicted path in the rebase banner. Read-only: the banner's buttons act on it. */
export function ConflictFileRow({ path }: { path: string }) {
  return (
    <div className={FILE_ROW}>
      <StatusLetter status="U" />
      <FilePath path={path} />
    </div>
  );
}
