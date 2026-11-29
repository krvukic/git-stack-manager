/**
 * The messages that need attention now, drawn over the bottom of the panel. Every error stays
 * until its ✕ is clicked. Above the errors is the newest success or info message, which a timer
 * clears.
 *
 * The two regions stay mounted while empty. A screen reader announces a change inside a live
 * region that it already knows, but does not reliably read a region that appears together with
 * its text.
 *
 * `messages` and `tip` are the two elements whose presence in a frame depends on timing, so
 * the end-to-end suite removes both from each picture by setting `display` on them.
 */
import { useState } from "react";
import { classes } from "../classes";
import {
  copyText,
  type BoxMessage,
  type MessageBoxState,
} from "../model/messages.mjs";
import { Button } from "./Button";

const CARD =
  "flex max-w-full items-start gap-2 rounded-card border bg-card px-3 py-2";

/**
 * Copies one message's whole text, and confirms the copy on the button, because the clipboard
 * itself shows nothing. A clipboard write needs a focused document and the browser's
 * permission, so a failure is reported through `onFailed`.
 */
function CopyButton({
  message,
  onFailed,
}: {
  message: BoxMessage;
  onFailed: () => void;
}) {
  const [copiedId, setCopiedId] = useState<number | null>(null);
  return (
    <Button
      size="small"
      className="flex-none"
      title="Copy this message's whole text"
      onClick={() =>
        void navigator.clipboard
          .writeText(copyText(message))
          .then(() => setCopiedId(message.id), onFailed)
      }
    >
      {copiedId === message.id ? "Copied ✓" : "Copy"}
    </Button>
  );
}

/** The text itself, selectable, and scrolling inside the box once it runs long. */
function MessageText({ text }: { text: string }) {
  return (
    <span className="max-h-[30vh] min-w-0 flex-1 overflow-y-auto wrap-anywhere whitespace-pre-wrap select-text">
      {text}
    </span>
  );
}

export function MessageBox({
  messages,
  onDismissError,
  onStepError,
  onHoldInfo,
  onCopyFailed,
}: {
  messages: MessageBoxState;
  onDismissError: () => void;
  onStepError: (by: 1 | -1) => void;
  /** True while the pointer or the keyboard focus is on the info message. */
  onHoldInfo: (held: boolean) => void;
  onCopyFailed: () => void;
}) {
  const { errors, shown, info } = messages;
  const error = errors[shown];
  return (
    <div
      id="messages"
      // Centred on the bottom edge, over everything but the tooltip.
      className="fixed bottom-3.5 left-1/2 z-10 flex w-max max-w-[80%] -translate-x-1/2 flex-col items-center gap-1.5"
    >
      <div id="message-info" role="status" className="max-w-full">
        {info ? (
          <div
            className={classes(CARD, "border-accent text-fg")}
            onPointerEnter={() => onHoldInfo(true)}
            onPointerLeave={() => onHoldInfo(false)}
            onFocus={() => onHoldInfo(true)}
            onBlur={() => onHoldInfo(false)}
          >
            <MessageText text={info.text} />
            <CopyButton message={info} onFailed={onCopyFailed} />
          </div>
        ) : null}
      </div>
      <div id="message-errors" role="alert" className="max-w-full">
        {error ? (
          <div className={classes(CARD, "border-err text-err")}>
            <MessageText text={error.text} />
            {errors.length > 1 ? (
              <span className="flex flex-none items-center gap-1 text-meta whitespace-nowrap">
                <Button
                  size="small"
                  aria-label="Previous error"
                  disabled={shown === 0}
                  onClick={() => onStepError(-1)}
                >
                  ‹
                </Button>
                <span id="message-count">{`${shown + 1} / ${errors.length}`}</span>
                <Button
                  size="small"
                  aria-label="Next error"
                  disabled={shown === errors.length - 1}
                  onClick={() => onStepError(1)}
                >
                  ›
                </Button>
              </span>
            ) : null}
            <CopyButton message={error} onFailed={onCopyFailed} />
            <Button
              size="small"
              className="flex-none"
              id="message-dismiss"
              aria-label="Dismiss this error"
              title="Dismiss this error"
              onClick={onDismissError}
            >
              ✕
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
