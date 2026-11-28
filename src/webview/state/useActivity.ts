/**
 * The work in flight, as the top bar's slot and the thin bar read it.
 *
 * A store outside React, read through `useSyncExternalStore`, for two reasons. The events
 * arrive from the host whether or not a component is mounted, so a store that a component owned
 * would miss the start of an operation that began before it rendered. And the slot depends on
 * the clock: a background read is named once it has run for a second, with no event to say so.
 * The store sets that timer and stamps the time into its snapshot, which keeps `Date.now()` out
 * of every render.
 */
import { useMemo, useSyncExternalStore } from "react";
import {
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

export function useActivity(): SlotView {
  const { activity, now } = useSyncExternalStore(subscribe, readSnapshot);
  return useMemo(() => slotView(activity, now), [activity, now]);
}
