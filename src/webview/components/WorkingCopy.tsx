/**
 * Uncommitted changes: the dirty files, which of them go in, and the actions that take them.
 *
 * `CommitForm` renders the form below the file list, and explains why the form belongs here.
 */
import type { FileChange } from "#git/snapshot";
import type { RenderModel, UICommit } from "#ui/renderModel";
import { canAbsorb } from "../model/actionGuards.mjs";
import { truncate } from "../model/commits.mjs";
import {
  chosenLineCount,
  goesInWhole,
  type LineChoice,
} from "../model/lineChoice.mjs";
import type { CommitDraft } from "../state/useSmartlog";
import { AbsorbPreview, type AbsorbPlan } from "./AbsorbPreview";
import { Button } from "./Button";
import { CommitForm } from "./CommitForm";
import { DiscardConfirm } from "./DiscardConfirm";
import { PickableFileRow } from "./FileRow";

export type WorkingCopyProps = {
  model: RenderModel;
  pickedPaths: Set<string>;
  /** The lines left out of each partly chosen path. */
  choices: ReadonlyMap<string, LineChoice>;
  /** The commit that *Amend into…* would write to, HEAD by default. */
  amendTarget: UICommit | null;
  commitDraft: CommitDraft;
  commitFormOpen: boolean;
  committing: boolean;
  absorbPlan: AbsorbPlan | null;
  absorbing: boolean;
  /** The change whose discard is waiting for confirmation, or null when none is. */
  discardTarget: FileChange | null;
  discarding: boolean;
  onPick: (path: string, picked: boolean) => void;
  onToggleAll: () => void;
  /** Opens every uncommitted change at once, in the overlay that the commit rows open. */
  onViewChanges: () => void;
  /** Opens one change in that overlay, where the reader chooses its lines. */
  onChooseLines: (path: string) => void;
  /** Opens one change in the diff editor, or in the overlay when the host has no diff editor. */
  onOpenDiff: (file: FileChange, background: boolean) => void;
  onRequestDiscard: (file: FileChange) => void;
  onConfirmDiscard: () => void;
  onCancelDiscard: () => void;
  onDraftChange: (draft: CommitDraft) => void;
  onOpenCommitForm: () => void;
  onCancelCommitForm: () => void;
  onCommit: () => void;
  onAmendInto: () => void;
  onPreviewAbsorb: () => void;
  onApplyAbsorb: () => void;
  onCancelAbsorb: () => void;
};

export function WorkingCopy({
  model,
  pickedPaths,
  choices,
  amendTarget,
  commitDraft,
  commitFormOpen,
  committing,
  absorbPlan,
  absorbing,
  discardTarget,
  discarding,
  onPick,
  onToggleAll,
  onViewChanges,
  onChooseLines,
  onOpenDiff,
  onRequestDiscard,
  onConfirmDiscard,
  onCancelDiscard,
  onDraftChange,
  onOpenCommitForm,
  onCancelCommitForm,
  onCommit,
  onAmendInto,
  onPreviewAbsorb,
  onApplyAbsorb,
  onCancelAbsorb,
}: WorkingCopyProps) {
  const uncommitted: FileChange[] = model.uncommitted;
  const count = uncommitted.length;
  const picked = uncommitted.filter(file => pickedPaths.has(file.path)).length;
  const allPicked = picked === count;
  const partly = choices.size;
  const conflicted = Boolean(model.conflict);
  // Nothing selected means nothing to commit or amend, whatever else is true.
  const nothingPicked = picked === 0;

  return (
    <div id="wc" className="mb-2">
      <div className="flex flex-wrap items-center gap-2">
        {/*
          Dashed and not solid. These changes are not committed to anything yet, and the border
          shows that before the reader reads the label.

          A button, because it opens every uncommitted change in the overlay. That is the view
          that a commit's *View changes* gives, for the changes that no commit holds. The chip
          kept `cursor-pointer` through several versions without a click handler, so the
          pointer already suggested a click.
        */}
        <button
          type="button"
          id="btn-wc-changes"
          className="chip inline-flex cursor-pointer items-center gap-1.5 rounded-shell border border-dashed border-edge bg-transparent px-2 py-0.75 font-[inherit] text-body/auto text-mod"
          title="Read every uncommitted change against HEAD"
          onClick={event => {
            event.stopPropagation();
            onViewChanges();
          }}
        >
          {`✎ ${count} uncommitted change${count > 1 ? "s" : ""}`}
        </button>
        <span className="text-meta text-muted" id="wc-selcount">
          {allPicked && !partly
            ? ""
            : `${picked} of ${count} selected${partly ? `, ${partly} in part` : ""}`}
        </span>
        <Button
          size="small"
          id="btn-commit"
          disabled={nothingPicked || conflicted}
          title="Commit the ticked changes as a new commit on top"
          onClick={event => {
            event.stopPropagation();
            onOpenCommitForm();
          }}
        >
          Commit…
        </Button>
        {/*
          The label names the destination. Without the name, the reader cannot see the target
          until the message reports it. The one invalid case, a commit on a branch that the
          working copy does not descend from, could then be found only by clicking and reading
          an error.
        */}
        <Button
          size="small"
          id="btn-amend-into"
          disabled={nothingPicked || conflicted}
          title={
            amendTarget && !amendTarget.isHead
              ? `Fold the ticked changes into “${amendTarget.subject}”, keeping its message`
              : "Fold the ticked changes into the commit you are on, keeping its message"
          }
          onClick={event => {
            event.stopPropagation();
            onAmendInto();
          }}
        >
          {amendTarget && !amendTarget.isHead
            ? `Amend into ${truncate(amendTarget.subject, 24)}…`
            : "Amend into HEAD…"}
        </Button>
        {/*
          Absorb ignores the checkboxes, because it places every change by the lines it touches.
          So `nothingPicked` is not part of its guard, unlike the two buttons before it. The `a`
          shortcut shares `canAbsorb`.
        */}
        <Button
          size="small"
          id="btn-absorb"
          disabled={!canAbsorb(model)}
          title="Fold each change into the commit whose lines it touches"
          onClick={event => {
            event.stopPropagation();
            onPreviewAbsorb();
          }}
        >
          Absorb…
        </Button>
        {count > 1 ? (
          <Button
            size="small"
            id="btn-pick-all"
            onClick={event => {
              event.stopPropagation();
              onToggleAll();
            }}
          >
            {allPicked ? "Select none" : "Select all"}
          </Button>
        ) : null}
      </div>
      <AbsorbPreview
        plan={absorbPlan}
        applying={absorbing}
        onApply={onApplyAbsorb}
        onCancel={onCancelAbsorb}
      />
      <DiscardConfirm
        file={discardTarget}
        discarding={discarding}
        onConfirm={onConfirmDiscard}
        onCancel={onCancelDiscard}
      />
      {/* The list is always visible once there is a selection to make. With the checkboxes
          hidden behind the chip, the reader would click twice to choose what goes in, and this
          row exists for that choice. */}
      <div className="files mt-1.5 ml-2">
        {uncommitted.map(file => {
          const choice = choices.get(file.path);
          return (
            <PickableFileRow
              key={file.path}
              file={file}
              state={
                !pickedPaths.has(file.path) ? "none" : choice ? "some" : "all"
              }
              chosenLines={
                choice
                  ? { chosen: chosenLineCount(choice), total: choice.total }
                  : null
              }
              onPick={isPicked => onPick(file.path, isPicked)}
              onChooseLines={
                goesInWhole(file) ? null : () => onChooseLines(file.path)
              }
              onOpenDiff={background => onOpenDiff(file, background)}
              onDiscard={() => onRequestDiscard(file)}
            />
          );
        })}
      </div>
      <CommitForm
        isOpen={commitFormOpen}
        draft={commitDraft}
        needsBranch={model.commitNeedsBranch}
        headBranch={model.headBranch}
        blocked={nothingPicked || conflicted}
        committing={committing}
        onDraftChange={onDraftChange}
        onCommit={onCommit}
        onCancel={onCancelCommitForm}
      />
    </div>
  );
}
