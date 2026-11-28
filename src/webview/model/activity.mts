/**
 * What the top bar's slot says about the work in flight, from the host's activity events.
 *
 * Pure, with the clock passed in: which operation the slot names depends on how long a
 * background read has run, and a test has to choose that age.
 */
import type { ActivityEvent, ActivityKind } from "#ui/activity";

export type Operation = {
  id: number;
  title: string;
  kind: ActivityKind;
  /** The step it is on, such as `push b`. Empty before the first step. */
  label: string;
  done: number | null;
  total: number | null;
  /** True for a write that waits behind another one. */
  queued: boolean;
  startedAt: number;
};

/** Every operation that has started and not ended, oldest first. */
export type ActivityState = Operation[];

export const NO_ACTIVITY: ActivityState = [];

/**
 * How long a background read runs before the slot names it. Under this, the thin bar is the
 * whole of what it shows: a read after a file save takes a few milliseconds, and naming each
 * one would flicker the slot on every save.
 */
export const BACKGROUND_NAMED_AFTER = 1_000;

export function reduceActivity(
  state: ActivityState,
  event: ActivityEvent,
  now: number
): ActivityState {
  switch (event.type) {
    case "start":
      return [
        ...state,
        {
          id: event.id,
          title: event.title,
          kind: event.kind,
          label: "",
          done: null,
          total: null,
          queued: event.queued,
          startedAt: now,
        },
      ];
    case "run":
      return state.map(operation =>
        operation.id === event.id
          ? { ...operation, queued: false, startedAt: now }
          : operation
      );
    case "step":
      return state.map(operation =>
        operation.id === event.id
          ? {
              ...operation,
              label: event.label,
              done: event.done,
              total: event.total,
            }
          : operation
      );
    case "end":
      return state.filter(operation => operation.id !== event.id);
  }
}

/** `Submit stack 3/8 · push b`: the title, how far it is, and the step it is on. */
export function describeOperation(operation: Operation): string {
  const progress =
    operation.done !== null && operation.total !== null
      ? ` ${operation.done}/${operation.total}`
      : "";
  // A step that repeats the title, as the pull request fetch's does, only counts.
  const label =
    operation.label && operation.label !== operation.title
      ? ` · ${operation.label}`
      : "";
  return `${operation.title}${progress}${label}`;
}

export type SlotView = {
  /** The operation the slot names, or null while it shows the freshness note. */
  text: string | null;
  /** How many more operations run beside the named one. */
  more: number;
  /** True for a background read, which the slot names in a quieter colour. */
  dimmed: boolean;
  /** Every operation the slot counts, one per line, for its hover text. */
  description: string;
  /** Whether anything runs at all, which is what moves the thin bar. */
  busy: boolean;
  /**
   * Milliseconds until a background read crosses `BACKGROUND_NAMED_AFTER`, when the slot has to
   * be drawn again though no event arrives. Null when none is waiting to.
   */
  redrawIn: number | null;
};

/**
 * A write is named at once, the running one before those queued behind it. With no write
 * running, a background read is named once it has run for `BACKGROUND_NAMED_AFTER`.
 */
export function slotView(state: ActivityState, now: number): SlotView {
  const age = (operation: Operation) => now - operation.startedAt;
  const background = state.filter(operation => operation.kind === "background");
  const writes = state.filter(operation => operation.kind === "write");
  const counted = [
    ...writes.filter(operation => !operation.queued),
    ...writes.filter(operation => operation.queued),
    ...background.filter(operation => age(operation) >= BACKGROUND_NAMED_AFTER),
  ];
  const waiting = background
    .filter(operation => age(operation) < BACKGROUND_NAMED_AFTER)
    .map(operation => BACKGROUND_NAMED_AFTER - age(operation));
  const named = counted[0];
  return {
    text: named ? describeOperation(named) : null,
    more: Math.max(0, counted.length - 1),
    dimmed: named?.kind === "background",
    description: counted
      .map(
        operation =>
          `${describeOperation(operation)}${operation.queued ? " (queued)" : ""}`
      )
      .join("\n"),
    busy: state.length > 0,
    redrawIn: waiting.length ? Math.min(...waiting) : null,
  };
}
