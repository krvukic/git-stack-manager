/**
 * The form that turns the ticked changes into a commit: a summary, a description, and the
 * branch to put the commit on.
 *
 * The form renders under the working copy's file list and not in the commit panel, because the
 * changes being committed are listed directly above it. A panel would put the message a
 * selection away from the files it describes.
 *
 * `useSmartlog` controls the inputs, so the browser host's five-second poll does not disturb
 * them. React reconciles the existing input instead of replacing it, so the value and the
 * caret position hold.
 */
import { useRef } from "react";
import { classes } from "../classes";
import { suggestBranchName } from "../model/branchName.mjs";
import {
  COMMIT_BODY_HEIGHT_KEY,
  COMMIT_BODY_MIN_HEIGHT,
} from "../model/messageHeight.mjs";
import type { CommitDraft } from "../state/useSmartlog";
import { useStoredHeight } from "../state/useStoredHeight";
import { Button, ButtonRow } from "./Button";
import { FieldLabel, TextArea, TextInput } from "./Field";

/**
 * The Commit button's description, which is a different sentence in each of three states.
 *
 * This is a function and not a ternary in the attribute. The three states are a disabled
 * button, a commit that starts a branch, and a commit that extends the branch that HEAD is
 * on. Three early returns read faster than a nested ternary.
 */
function commitDescription(
  draft: CommitDraft,
  refusal: string,
  missingBranch: boolean
): string {
  if (missingBranch) {
    return refusal;
  }
  const branch = draft.branch.trim();
  if (branch) {
    return `Start ${branch} here and commit the ticked changes onto it`;
  }
  return "Commit the ticked changes onto the branch you are on";
}

export type CommitFormProps = {
  /**
   * The form is hidden, not unmounted, while closed. The box's remembered height is read on
   * mount, and `useStoredHeight` guards against storing the zero that a hidden box measures.
   * Leave that contract as it is.
   */
  isOpen: boolean;
  draft: CommitDraft;
  /**
   * Why this commit needs a branch of its own, or null when HEAD's branch can take it. The
   * host computes it. See `RenderModel.commitNeedsBranch`.
   */
  needsBranch: string | null;
  /**
   * The branch that HEAD is on. An empty field adds the commit to it. Null while HEAD is
   * detached.
   */
  headBranch: string | null;
  /** True when nothing is ticked or a rebase is stopped. In both cases the commit cannot run. */
  blocked: boolean;
  committing: boolean;
  onDraftChange: (draft: CommitDraft) => void;
  onCommit: () => void;
  onCancel: () => void;
};

export function CommitForm({
  isOpen,
  draft,
  needsBranch,
  headBranch,
  blocked,
  committing,
  onDraftChange,
  onCommit,
  onCancel,
}: CommitFormProps) {
  const draftBody = useRef<HTMLTextAreaElement>(null);
  const draftBodyHeight = useStoredHeight(
    draftBody,
    COMMIT_BODY_HEIGHT_KEY,
    COMMIT_BODY_MIN_HEIGHT
  );
  const suggestion = suggestBranchName(draft.subject);
  // True only where the host would refuse the commit outright. On a feature branch an empty
  // field is the ordinary case: it adds the commit to the branch, as a stack does. Requiring
  // a name there would mean naming a branch per commit.
  const missingBranch = Boolean(needsBranch) && !draft.branch.trim();
  // The host's own wording, which `RenderModel.commitNeedsBranch` carries here. The hint and
  // the disabled button's description share this one sentence.
  const refusal = `Name a branch for this commit: ${needsBranch}.`;

  return (
    <div
      id="commit-form"
      className={classes(
        "mt-2 mb-1 ml-2 max-w-155",
        isOpen ? "block" : "hidden"
      )}
    >
      <FieldLabel>Summary</FieldLabel>
      <TextInput
        className="my-0.5 mb-1.5 py-1.25 text-body"
        id="commit-subject"
        placeholder="What this change does"
        value={draft.subject}
        onChange={event =>
          onDraftChange({ ...draft, subject: event.target.value })
        }
      />
      <FieldLabel>Description</FieldLabel>
      {/* `min-h-16` has to match `COMMIT_BODY_MIN_HEIGHT`. The grip cannot drag the box below
          that height, and a stored height is clamped to the same minimum. */}
      <TextArea
        className="my-0.5 mb-1.5 min-h-16 py-1.25 text-body"
        id="commit-body"
        ref={draftBody}
        style={{ height: draftBodyHeight }}
        title="Drag the bottom-right corner to resize. The height is remembered."
        placeholder="Why it is needed (optional)"
        value={draft.body}
        onChange={event =>
          onDraftChange({ ...draft, body: event.target.value })
        }
      />
      <FieldLabel>Branch</FieldLabel>
      {/*
        The suggestion is in the placeholder and not typed into the field. A pre-filled field
        would need clearing every time a commit belongs on the branch already checked out,
        which is most commits. For the other commits, the button beside the field fills it in
        one click.
      */}
      <TextInput
        className="my-0.5 py-1.25 font-[monospace] text-body"
        id="commit-branch"
        placeholder={
          suggestion
            ? `${suggestion} — new branch for this commit`
            : "New branch for this commit"
        }
        value={draft.branch}
        onChange={event =>
          onDraftChange({ ...draft, branch: event.target.value })
        }
      />
      <div className="mt-1 text-meta text-muted" id="commit-branch-hint">
        {needsBranch ? (
          refusal
        ) : (
          <>
            {headBranch
              ? `Empty adds the commit to ${headBranch}.`
              : "Empty adds the commit to the branch you are on."}{" "}
            A name starts a branch here and commits onto it.
          </>
        )}
      </div>
      <ButtonRow className="mt-2">
        {/*
          An empty summary disables the button instead of raising an error after the click.
          `commitPicked` still refuses an empty summary, because a paste of whitespace can
          arrive between paint and click. But a disabled button is the simpler response to a
          form that the reader has not filled in yet. A missing branch is the same case: the
          host refuses it, and the button's description reports that first.
        */}
        <Button
          id="btn-commit-do"
          variant="primary"
          disabled={
            blocked || !draft.subject.trim() || missingBranch || committing
          }
          title={commitDescription(draft, refusal, missingBranch)}
          onClick={event => {
            event.stopPropagation();
            onCommit();
          }}
        >
          {committing ? "Committing…" : "Commit"}
        </Button>
        {suggestion && !draft.branch ? (
          <Button
            id="btn-commit-suggest-branch"
            title={`Put this commit on a new branch called ${suggestion}`}
            onClick={event => {
              event.stopPropagation();
              onDraftChange({ ...draft, branch: suggestion });
            }}
          >
            {`Use ${suggestion}`}
          </Button>
        ) : null}
        <Button
          id="btn-commit-cancel"
          onClick={event => {
            event.stopPropagation();
            onCancel();
          }}
        >
          Cancel
        </Button>
      </ButtonRow>
    </div>
  );
}
