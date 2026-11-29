/**
 * The confirmation between clicking discard and losing the change.
 *
 * Only discard asks for a confirmation, for one reason. The result of every other action is in
 * a commit, and Undo restores the refs. A discard overwrites the working copy, which no
 * checkpoint holds, so this card is the reader's only chance to stop. The card states which of
 * the two things is about to happen to the file, instead of a generic warning.
 *
 * The card is shaped like `AbsorbPreview` deliberately. Both are under the uncommitted header,
 * and both ask the reader to read first and then confirm, so one shape covers them.
 */
import type { FileChange } from "#git/snapshot";
import { discardConsequence } from "../model/discard.mjs";
import { Button, ButtonRow } from "./Button";
import { FieldLabel } from "./Field";

export function DiscardConfirm({
  file,
  discarding,
  onConfirm,
  onCancel,
}: {
  /** The change under the pointer when discard was clicked, or null while closed. */
  file: FileChange | null;
  discarding: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  // An empty div and not nothing, so the end-to-end suite can wait on the element and see the
  // card appear. `AbsorbPreview` keeps the same contract.
  if (!file) {
    return <div id="discard-confirm" />;
  }
  return (
    <div
      id="discard-confirm"
      className="mt-2 ml-2 rounded-card border border-edge bg-card p-2"
    >
      <FieldLabel as="div" heading>
        Discard changes
      </FieldLabel>
      <div className="py-0.5 text-ui/none">
        <span className="font-[monospace]">{file.path}</span>
      </div>
      <div className="text-meta text-muted">
        {discardConsequence(file.status)}
      </div>
      {/* Red, and worded as a limit and not as a warning. Undo is in the top bar, and a reader
          who has relied on it needs to know that it cannot restore this change. */}
      <div className="text-meta text-err">
        Undo cannot bring it back, because the change is in no commit.
      </div>
      <ButtonRow className="mt-2">
        <Button
          id="btn-discard-do"
          variant="primary"
          disabled={discarding}
          onClick={onConfirm}
        >
          {discarding ? "Discarding…" : "Discard"}
        </Button>
        <Button id="btn-discard-cancel" onClick={onCancel}>
          Cancel
        </Button>
      </ButtonRow>
    </div>
  );
}
