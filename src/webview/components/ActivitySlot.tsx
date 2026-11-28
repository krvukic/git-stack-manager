/**
 * The slot beside Refresh: what is running and how far it got, such as
 * `Submit stack 3/8 · push b`, and the pull request freshness note while nothing runs.
 *
 * The two share one place because they answer one question, whether what the panel shows is
 * current. While work runs the answer is "not yet", and the note returns when the work ends.
 */
import type { RenderModel } from "#ui/renderModel";
import { useEffect, useState } from "react";
import { classes } from "../classes";
import { describeFreshness } from "../model/freshness.mjs";
import { useActivitySlot } from "../state/useActivity";

/** How often the age is recomputed, so it does not freeze and read as fresh. */
const FRESHNESS_TICK = 15_000;

function Freshness({ model }: { model: RenderModel }) {
  // The age is rendered text, so it needs a tick of its own; the model does not change
  // between refreshes but "2m ago" has to become "3m ago".
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), FRESHNESS_TICK);
    return () => clearInterval(timer);
  }, []);
  const note = describeFreshness(model.pullRequestRefresh, now);
  return (
    <span
      // Reports the button's outcome, so a failure that leaves stale badges on screen is
      // visible rather than silent. `empty:hidden` keeps it from claiming the group's gap
      // before the first refresh has run.
      className={classes(
        "flex-none text-meta whitespace-nowrap empty:hidden",
        note.failed ? "text-err" : "text-muted"
      )}
      id="pr-freshness"
      title={note.description}
    >
      {note.text}
    </span>
  );
}

export function ActivitySlot({
  model,
  onOpen,
}: {
  model: RenderModel;
  /** Open the list of what ran, which the slot is the one-line summary of. */
  onOpen: () => void;
}) {
  const slot = useActivitySlot();
  if (slot.text === null) {
    return <Freshness model={model} />;
  }
  return (
    <button
      id="activity-slot"
      type="button"
      className={classes(
        "flex flex-none cursor-pointer items-center gap-1.5 rounded-sm text-meta whitespace-nowrap",
        "focus-visible:outline focus-visible:outline-accent",
        slot.dimmed ? "text-muted" : "text-fg"
      )}
      title={slot.description}
      onClick={onOpen}
    >
      <span
        aria-hidden
        className="size-2.5 animate-spin rounded-full border-2 border-current border-t-transparent"
      />
      <span role="status">{slot.text}</span>
      {slot.more ? <span className="text-muted">{`+${slot.more}`}</span> : null}
    </button>
  );
}
