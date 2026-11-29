/**
 * The banner shown while a rebase is stopped on a conflict.
 *
 * Everything else stays interactive on purpose. Inspecting other commits is useful
 * mid-conflict, and each action that would corrupt the rebase is disabled individually, so
 * the banner does not need to be a modal.
 */
import type { ConflictState } from "#git/snapshot";
import { Button, ButtonRow } from "./Button";
import { ConflictFileRow } from "./FileRow";

/**
 * `continuing` comes from the caller and not from local state, because a continue that fails
 * has to enable the button again. `git rebase --continue` refuses while conflict markers
 * remain, and a flag that this component set itself would stay set. One bad resolve left
 * Continue reading "Continuing…" forever, and only a reload cleared it.
 */
export function ConflictBanner({
  conflict,
  continuing,
  onMergeTool,
  onContinue,
  onAbort,
}: {
  conflict: ConflictState | null;
  continuing: boolean;
  onMergeTool: () => void;
  onContinue: () => void;
  onAbort: () => void;
}) {
  if (!conflict) {
    return <div id="conflict" />;
  }

  const progress = conflict.totalSteps
    ? ` (step ${conflict.step} of ${conflict.totalSteps})`
    : "";
  return (
    /*
      The banner is above the tree while a rebase is stopped. It has a light tint of the error
      colour and not a solid fill. It has to look urgent without making the tree behind it
      unreadable, because inspecting other commits mid-conflict is useful and stays possible.
    */
    <div
      id="conflict"
      // `open` carries no styling. The end-to-end suite waits on `#conflict.open` to know
      // that the banner is showing, so the class is part of the contract.
      className="open mx-3.5 mt-2 flex-none rounded-card border border-err bg-err/12 px-3 py-2"
    >
      <div className="mb-1 font-semibold text-err">{`Rebase stopped on a conflict${progress}`}</div>
      <div className="mb-2 text-body text-muted">
        {`Conflicting changes${conflict.branch ? ` while rebasing ${conflict.branch}` : ""}. `}
        Resolve each file, then continue, or abort to restore the original
        commits.
      </div>
      <div className="mt-1.5 mb-2" id="conflict-files">
        {conflict.unmergedFiles.map(path => (
          <ConflictFileRow key={path} path={path} />
        ))}
      </div>
      <ButtonRow className="mt-2">
        <Button
          id="btn-mergetool"
          variant="primary"
          title="Runs git mergetool, which opens your configured merge tool"
          onClick={onMergeTool}
        >
          Open merge tool
        </Button>
        <Button
          id="btn-continue"
          title="git rebase --continue"
          disabled={continuing}
          onClick={onContinue}
        >
          {continuing ? "Continuing…" : "Continue rebase"}
        </Button>
        <Button id="btn-abort" title="git rebase --abort" onClick={onAbort}>
          Abort
        </Button>
      </ButtonRow>
    </div>
  );
}
