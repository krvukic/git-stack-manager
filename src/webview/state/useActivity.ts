/**
 * The running operations and the finished ones, as the top bar and the Activity panel read
 * them.
 *
 * The store is outside React and is read through `useSyncExternalStore`, for two reasons.
 * First, the events arrive from the host whether or not a component is mounted, so a store
 * that a component owned would miss the start of an operation that began before the component
 * rendered. Second, the slot depends on the clock: the slot names a background read once the
 * read has run for a second, and no event arrives at that moment. The store sets that timer
 * and records the time in its snapshot, which keeps `Date.now()` out of every render.
 */
import { useMemo, useSyncExternalStore } from "react";
import {
  addMessage,
  NO_ACTIVITY,
  reduceActivity,
  slotView,
  type ActivityState,
  type SlotView,
} from "../model/activity.mjs";
import { onActivity } from "../rpc";

type Snapshot = { activity: ActivityState; now: number };

let snapshot: Snapshot = { activity: NO_ACTIVITY, now: 0 };
let redraw: ReturnType<typeof setTimeout> | undefined;
const subscribers = new Set<() => void>();

function publish(activity: ActivityState): void {
  const now = Date.now();
  snapshot = { activity, now };
  clearTimeout(redraw);
  const wait = slotView(activity, now).redrawIn;
  if (wait !== null) {
    redraw = setTimeout(() => publish(snapshot.activity), wait);
  }
  for (const notify of subscribers) {
    notify();
  }
}

onActivity(event =>
  publish(reduceActivity(snapshot.activity, event, Date.now()))
);

function subscribe(notify: () => void): () => void {
  subscribers.add(notify);
  return () => subscribers.delete(notify);
}

function readSnapshot(): Snapshot {
  return snapshot;
}

/**
 * Keep a message that the message box showed, under the operation it reports on. `operation`
 * is null for a message that no operation raised, which gets an entry of its own.
 */
export function recordMessage(
  operation: number | null,
  text: string,
  isError: boolean
): void {
  publish(addMessage(snapshot.activity, operation, { text, isError }));
}

/** What the top bar's slot and the thin bar show. */
export function useActivitySlot(): SlotView {
  const { activity, now } = useSyncExternalStore(subscribe, readSnapshot);
  return useMemo(() => slotView(activity, now), [activity, now]);
}

/** What the Activity panel lists: the running operations, then the finished entries. */
export function useActivityEntries(): ActivityState {
  return useSyncExternalStore(subscribe, readSnapshot).activity;
}
