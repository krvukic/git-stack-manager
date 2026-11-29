/**
 * The Activity panel. It lists what is running and queued, then what finished, newest first.
 * Each finished entry carries its messages and the exact commands it ran.
 *
 * The panel is closed until the reader opens it, and it never opens by itself. An error already
 * stays on screen in the message box, so the panel is where to look afterwards. A hidden panel
 * gives its quarter of the viewport to the tree.
 */
import { useState } from "react";
import { classes } from "../classes";
import {
  describeElapsed,
  describeOperation,
  entryError,
  entryText,
  isOutcomeLine,
  type Entry,
  type Operation,
} from "../model/activity.mjs";
import { useActivityEntries } from "../state/useActivity";
import { Button } from "./Button";
import { FieldLabel } from "./Field";

/** One line between entries, and none above the first. */
const ENTRY = "activity-entry border-t border-t-edge py-1.5 first:border-t-0";

function RunningEntry({ operation }: { operation: Operation }) {
  return (
    <div className={ENTRY}>
      <span className="activity-title">{describeOperation(operation)}</span>
      <span className="text-muted">
        {operation.queued ? " — queued" : " — running"}
      </span>
    </div>
  );
}

function FinishedEntry({ entry }: { entry: Entry }) {
  const [copied, setCopied] = useState(false);
  const error = entryError(entry);
  return (
    <div className={ENTRY}>
      <div className="flex items-baseline gap-2">
        <span
          className={classes("activity-title", !entry.ok && "text-err")}
        >{`${entry.ok ? "✓" : "✕"} ${entry.title}`}</span>
        {entry.elapsedMilliseconds === null ? null : (
          <span className="text-muted">
            {describeElapsed(entry.elapsedMilliseconds)}
          </span>
        )}
        <span className="flex-1" />
        <Button
          size="small"
          title="Copy this entry: its messages and its commands"
          onClick={() =>
            void navigator.clipboard
              .writeText(entryText(entry))
              .then(() => setCopied(true))
          }
        >
          {copied ? "Copied ✓" : "Copy"}
        </Button>
      </div>
      {entry.messages.map((message, index) => (
        <div
          className={classes(
            "wrap-anywhere whitespace-pre-wrap",
            message.isError && "text-err"
          )}
          key={index}
        >
          {message.text}
        </div>
      ))}
      {error === null ? null : (
        <div className="wrap-anywhere whitespace-pre-wrap text-err">
          {error}
        </div>
      )}
      {entry.commands.map((command, index) => (
        // A command wraps instead of scrolling sideways, and `break-all` allows the wrap. A
        // command can hold a single token hundreds of characters long, such as a
        // `for-each-ref` format string, with no space to break at. `wrap-anywhere` would not
        // do: it breaks only a word that would overflow on its own, and leaves the rest of
        // the line intact.
        <div
          className={classes(
            "activity-command font-[monospace] break-all whitespace-pre-wrap",
            isOutcomeLine(command) && "text-muted"
          )}
          key={index}
        >
          {isOutcomeLine(command) ? null : (
            <span className="text-accent select-none">$ </span>
          )}
          {command}
        </div>
      ))}
    </div>
  );
}

export function ActivityPanel({ hidden }: { hidden: boolean }) {
  const { running, finished } = useActivityEntries();
  return (
    <div
      id="activity"
      // The panel takes a quarter of the viewport. `hidden` removes it from the layout instead
      // of shrinking it to zero height, and the removal gives the height to the tree, which is
      // the sibling that grows. At zero height the border would still paint and the tree
      // would stay a quarter short.
      className={classes(
        "h-1/4 flex-none flex-col border-t border-t-edge",
        hidden ? "hidden" : "flex"
      )}
    >
      <div className="flex flex-none items-center gap-2 border-b border-b-edge px-3 py-1 text-meta/auto">
        <FieldLabel as="span" heading>
          Activity
        </FieldLabel>
      </div>
      <div
        id="activity-body"
        className="flex-1 overflow-y-auto px-3 py-2 text-body/auto"
      >
        {running.length + finished.length === 0 ? (
          <div className="text-muted">
            Operations appear here as they run, with the git commands they ran.
          </div>
        ) : null}
        {running.map(operation => (
          <RunningEntry operation={operation} key={operation.id} />
        ))}
        {finished.map(entry => (
          <FinishedEntry entry={entry} key={entry.key} />
        ))}
      </div>
    </div>
  );
}
