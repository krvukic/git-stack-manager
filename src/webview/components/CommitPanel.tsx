/**
 * The commit panel: identity, the message editor, the actions, and the files changed.
 *
 * The parent keys the panel on the commit's sha. A history edit replaces the commit it
 * touched, so the panel remounts with the new commit, and the editor starts from that
 * commit's current message. The previous version's `reselect` did this by hand, and its bug
 * was there: the open panel went on describing a sha that no longer existed, and its Amend
 * button acted on that sha.
 *
 * The sha is enough as a key, because a sha covers the message: no rewrite can change a
 * commit's message and keep its sha. Every action that rewrites the selected commit selects
 * the replacement, and that selection changes the key.
 *
 * Every mutating button is disabled while a rebase is stopped. That guard used to be
 * applied twice, once when a commit was selected and again after each render, because a
 * conflict can begin while the panel is already open. The second pass was missing at first:
 * Submit stayed enabled mid-conflict and really pushed a branch while `git status` still
 * reported an unmerged path. The guard is derived from `model.conflict` here, so it has no
 * second copy that could fall out of date.
 */
import type { FileChange } from "#git/snapshot";
import type { RenderModel, UICommit } from "#ui/renderModel";
import { useRef, useState } from "react";
import { stackStatusText } from "../model/badges.mjs";
import {
  gotoDescription,
  gotoTarget,
  splitMessage,
  stackBranchesUpTo,
  stackStop,
  submitMode,
  submitTarget,
} from "../model/commits.mjs";
import type { FileClick } from "../model/config.mjs";
import { draftToggle } from "../model/draft.mjs";
import {
  DESCRIPTION_HEIGHT_KEY,
  DESCRIPTION_MIN_HEIGHT,
} from "../model/messageHeight.mjs";
import { useStoredHeight } from "../state/useStoredHeight";
import { Button, ButtonRow } from "./Button";
import { Checkbox } from "./Checkbox";
import { FieldLabel, TextArea, TextInput } from "./Field";
import { CommitFileRow } from "./FileRow";
import { Hairline } from "./Hairline";
import { BranchPills } from "./Pills";

/** How near the bottom-right corner a double-click counts as hitting the grip. */
const GRIP_SIZE = 18;

/**
 * Fits the box to its text when the reader double-clicks the resize grip.
 *
 * A long commit body otherwise means dragging the grip, and dragging is awkward in a panel
 * that scrolls. `scrollHeight` is the height that the content needs. The minimum height stops
 * a one-line message from collapsing the box, and a second double-click returns the box to
 * that minimum, so the gesture toggles instead of only growing the box.
 *
 * The gesture covers the corner only, not the whole box. A double-click anywhere in a
 * textarea selects a word, and taking that away everywhere would be worse than the problem.
 * The native grip is the bottom-right ~18px, and `GRIP_SIZE` matches it.
 */
function fitDescriptionToText(
  textarea: HTMLTextAreaElement,
  event: React.MouseEvent
) {
  const box = textarea.getBoundingClientRect();
  const onGrip =
    event.clientX >= box.right - GRIP_SIZE &&
    event.clientY >= box.bottom - GRIP_SIZE;
  if (!onGrip) {
    return;
  }
  // Word selection is the default here, and it fires before this runs.
  event.preventDefault();
  // `scrollHeight` counts padding but not the border, and the box is `border-box`. A height
  // set to exactly `scrollHeight` leaves the last line a border's width short, and the box
  // measurably still scrolls. Adding the two borders back makes the text fit.
  const style = getComputedStyle(textarea);
  const borders =
    parseFloat(style.borderTopWidth || "0") +
    parseFloat(style.borderBottomWidth || "0");
  const fitted = Math.max(
    DESCRIPTION_MIN_HEIGHT,
    Math.ceil(textarea.scrollHeight + borders)
  );
  const current = Math.round(box.height);
  // The box is already fitted, so collapse it to the minimum height. That makes the gesture
  // reversible.
  textarea.style.height =
    current >= fitted - 2 && current > DESCRIPTION_MIN_HEIGHT
      ? `${DESCRIPTION_MIN_HEIGHT}px`
      : `${fitted}px`;
}

/** The file list for one commit, from the request to the answer. */
export type FilesState =
  | { state: "loading" }
  | { state: "error"; error: string }
  | { state: "ready"; files: FileChange[] };

/**
 * The description of *Open all files*, which differs in every state of the list.
 *
 * A disabled button still shows its description. One sentence per state is clearer than a
 * single count, which would read as "this commit has no files" while the list is still
 * loading.
 */
function openAllDescription(files: FilesState): string {
  if (files.state === "loading") {
    return "The file list is still loading.";
  }
  if (files.state === "error") {
    return "The file list did not load, so Open all files has nothing to open.";
  }
  const count = files.files.length;
  if (!count) {
    return "This commit has no files to open.";
  }
  return `Open all ${count} ${count === 1 ? "file" : "files"} in tabs, leaving focus here.`;
}

export type CommitPanelProps = {
  commit: UICommit;
  model: RenderModel;
  files: FilesState;
  fileClick: FileClick;
  /** The Config drawer's *New pull requests*, for a branch with no stored draft choice. */
  draftByDefault: boolean;
  width: number;
  submitting: boolean;
  amending: boolean;
  onAmendMessage: (message: string) => void;
  onAmendWorkingChanges: () => void;
  onGoto: () => void;
  onSetDraft: (branch: string, draft: boolean) => void;
  onSubmit: () => void;
  onSubmitStack: () => void;
  onViewChanges: () => void;
  onOpenAllFiles: () => void;
  onOpenDiff: (file: FileChange, background: boolean) => void;
  onOpenFile: (file: FileChange, background: boolean) => void;
  onOpenUrl: (url: string) => void;
};

export function CommitPanel({
  commit,
  model,
  files,
  fileClick,
  draftByDefault,
  width,
  submitting,
  amending,
  onAmendMessage,
  onAmendWorkingChanges,
  onGoto,
  onSetDraft,
  onSubmit,
  onSubmitStack,
  onViewChanges,
  onOpenAllFiles,
  onOpenDiff,
  onOpenFile,
  onOpenUrl,
}: CommitPanelProps) {
  const original = splitMessage(commit);
  const [subject, setSubject] = useState(original.subject);
  const [body, setBody] = useState(original.body);
  const description = useRef<HTMLTextAreaElement>(null);
  // The stored height is read on mount, which happens once per selected commit. The panel is
  // keyed on the sha, so clicking another commit remounts it, and a height kept only in the
  // element would return to the default on every click.
  const storedHeight = useStoredHeight(
    description,
    DESCRIPTION_HEIGHT_KEY,
    DESCRIPTION_MIN_HEIGHT
  );

  const conflicted = Boolean(model.conflict);
  const openable = files.state === "ready" ? files.files.length : 0;
  const unchanged = subject === original.subject && body === original.body;
  const target = submitTarget(commit);
  const mode = target ? submitMode(target) : null;
  const draft = target ? draftToggle(target, draftByDefault) : null;
  const layers = stackBranchesUpTo(model, commit);
  const stop = stackStop(model, layers);
  const goto = gotoTarget(commit);

  return (
    <div
      id="sidebar"
      className="open flex-none overflow-y-auto px-4 py-3.5"
      style={{ width }}
    >
      <h3 className="mb-0.5 text-title font-semibold">{`Commit ${commit.shortSha}`}</h3>
      <div className="mb-3 font-[monospace] text-meta text-muted">
        {`${commit.authorName} <${commit.authorEmail}>`}
        <br />
        {new Date(commit.date).toLocaleString()}
        <br />
        {commit.sha}
      </div>
      {commit.branchDetails?.length ? (
        <div>
          {commit.branchDetails.map(branch => (
            <BranchPills
              key={branch.name}
              branch={branch}
              onOpenUrl={onOpenUrl}
            />
          ))}
        </div>
      ) : null}
      <Hairline className="my-3" />
      <FieldLabel heading className="mb-1">
        Message
      </FieldLabel>
      <TextInput
        className="text-title"
        id="msg-subject"
        value={subject}
        onChange={event => setSubject(event.target.value)}
      />
      <FieldLabel heading className="mt-2 mb-1">
        Description
      </FieldLabel>
      {/* 110px is both the starting height and the minimum that a fit-to-content shrink stops
          at. `min-height` carries it, because a `height` would conflict with the resize grip,
          and `min-height` also limits the inline height that a stored measurement sets. It
          must match `DESCRIPTION_MIN_HEIGHT`, which a restored height is clamped against. */}
      <TextArea
        className="min-h-27.5 text-body"
        id="msg-body"
        ref={description}
        style={{ height: storedHeight }}
        value={body}
        title="Double-click the bottom-right corner to fit the box to the message, or drag it to resize. The height is remembered."
        onChange={event => setBody(event.target.value)}
        onDoubleClick={event => {
          if (description.current) {
            fitDescriptionToText(description.current, event);
          }
        }}
      />
      {/*
        Every button in this panel takes the primary colour. Here the colour makes an action
        easy to find rather than marking one of them as the panel's purpose.
      */}
      <ButtonRow className="mt-2">
        <Button
          id="btn-amend"
          variant="primary"
          // Amending during a rebase would rewrite the refs that git is replaying.
          disabled={conflicted || unchanged || amending}
          onClick={() =>
            onAmendMessage(subject + (body.trim() ? `\n\n${body}` : ""))
          }
        >
          {amending ? "Amending…" : "Amend message"}
        </Button>
        {commit.isHead && model.uncommitted.length ? (
          <Button
            id="btn-amend-wc"
            variant="primary"
            disabled={conflicted}
            title="git add -A && git commit --amend --no-edit"
            onClick={onAmendWorkingChanges}
          >
            Amend working changes
          </Button>
        ) : null}
        {!commit.isHead ? (
          <Button
            id="btn-goto"
            variant="primary"
            disabled={Boolean(goto.heldBy)}
            title={gotoDescription(commit)}
            onClick={onGoto}
          >
            Goto
          </Button>
        ) : null}
      </ButtonRow>
      <Hairline className="my-3" />
      <div className="[&>div:last-child]:mt-1">
        {target ? (
          <>
            {/* The stack's status in full. The tree's badge has room for only a few words. */}
            {target.stackStatus && target.stackStatus !== "pending" ? (
              <div className="mb-2 text-body" id="stack-status">
                {stackStatusText(target.stackStatus)}
              </div>
            ) : null}
            {/*
              The toggle is above the button it affects, and absent once the branch has an open
              pull request. It sets the state that a pull request opens in, and Submit leaves
              the state of an open pull request alone.
            */}
            {draft === null ? null : (
              <label
                className="mb-2 flex w-fit cursor-pointer items-center gap-1.5 text-body"
                title="Whether Submit opens this branch's pull request as a draft. Submit never changes the state of a pull request that is already open."
              >
                <Checkbox
                  state={draft ? "all" : "none"}
                  label={`Open the pull request for ${target.name} as a draft`}
                  disabled={conflicted || submitting}
                  onToggle={checked => onSetDraft(target.name, checked)}
                />
                Draft pull request
              </label>
            )}
            <ButtonRow>
              <Button
                id="btn-submit"
                variant="primary"
                // Pushing mid-rebase would publish a half-replayed stack. A closed pull request
                // stays closed, and the note below says what to do instead.
                disabled={conflicted || submitting || mode?.kind === "closed"}
                title={
                  mode?.kind === "update"
                    ? `Push ${target.name} and update pull request #${mode.number} so its title and body match this message.`
                    : `Push ${target.name} and open a pull request whose title and body come from this message.`
                }
                onClick={onSubmit}
              >
                {submitting
                  ? "Submitting…"
                  : mode?.kind === "update"
                    ? `Submit → #${mode.number}`
                    : "Submit as pull request"}
              </Button>
              {layers.length > 1 ? (
                <Button
                  id="btn-submit-stack"
                  variant="primary"
                  disabled={conflicted || submitting || stop?.index === 0}
                  title={`Submit ${layers.join(", ")} in that order, so every pull request has its base on GitHub.${stop ? ` Stops at ${stop.branch}, whose pull request #${stop.number} is closed.` : ""}`}
                  onClick={onSubmitStack}
                >
                  Submit stack ({layers.length})
                </Button>
              ) : null}
            </ButtonRow>
            <div
              className="font-[monospace] text-meta text-muted"
              id="submit-note"
            >
              {mode?.kind === "closed"
                ? `#${mode.number} is closed, and Submit leaves it closed. Reopen it on GitHub, or right-click this commit and choose Submit as new pull request.`
                : "Submitting always carries the message across — a force push alone leaves the pull request text stale."}
            </div>
          </>
        ) : (
          <div className="font-[monospace] text-meta text-muted">
            Give this commit a branch to submit it as a pull request.
          </div>
        )}
      </div>
      <Hairline className="my-3" />
      <FieldLabel heading className="mb-1">
        Files changed
      </FieldLabel>
      {/*
        Both header buttons act on the whole commit. The per-file actions are on the rows
        themselves, where each acts on the file under the pointer.
      */}
      <ButtonRow className="mt-1.5 mb-0.5">
        <Button
          size="small"
          variant="primary"
          id="btn-view-changes"
          title="Show every change in this commit as one scrollable diff, editable when the commit is checked out."
          onClick={onViewChanges}
        >
          {`View changes in ${commit.shortSha}`}
        </Button>
        {/*
          Editing a commit's files usually means opening all of them, and the list takes one
          click per file. Every tab opens in the background, however many there are. If each
          tab took focus, the reader would see every file in turn and end on the last one.
        */}
        <Button
          size="small"
          variant="primary"
          id="btn-open-all-files"
          disabled={!openable}
          title={openAllDescription(files)}
          onClick={onOpenAllFiles}
        >
          Open all files
        </Button>
      </ButtonRow>
      <div className="mt-1" id="filelist">
        {files.state === "loading" ? (
          <span className="text-muted">Loading…</span>
        ) : null}
        {files.state === "error" ? (
          <span className="text-muted">{files.error}</span>
        ) : null}
        {files.state === "ready" && !files.files.length ? (
          <span className="text-muted">No files.</span>
        ) : null}
        {files.state === "ready"
          ? files.files.map(file => (
              <CommitFileRow
                key={file.path}
                file={file}
                fileClick={fileClick}
                onOpenDiff={background => onOpenDiff(file, background)}
                onOpenFile={background => onOpenFile(file, background)}
              />
            ))
          : null}
      </div>
    </div>
  );
}
