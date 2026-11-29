/**
 * What runs and what ran, built from the host's events for the top bar's slot and the
 * Activity panel.
 *
 * Every function is pure and takes the clock as an argument. The operation that the slot
 * names depends on how long a background read has run, and a test has to choose that age.
 */
import type { ActivityEvent, ActivityKind } from "#ui/activity";

/** A message that the message box showed, kept with the operation it reports on. */
export type EntryMessage = { text: string; isError: boolean };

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
  /** Whether the panel keeps an entry for it once it ends. */
  listed: boolean;
  /** Messages that arrived before the operation ended. The finished entry takes them over. */
  messages: EntryMessage[];
  startedAt: number;
};

/** One finished operation, or one message that belongs to none. */
export type Entry = {
  /** Unique among the entries, for a list key. */
  key: string;
  /** The operation's id, or null for a message that no operation raised. */
  operation: number | null;
  title: string;
  ok: boolean;
  /** Why it failed, when no message already says so. */
  error: string | null;
  commands: string[];
  elapsedMilliseconds: number | null;
  messages: EntryMessage[];
};

export type ActivityState = {
  /** Every operation that has started and not ended, oldest first. */
  running: Operation[];
  /** What the panel keeps, newest first. */
  finished: Entry[];
  /** How many messages were filed on their own. The count numbers their keys. */
  loose: number;
};

export const NO_ACTIVITY: ActivityState = {
  running: [],
  finished: [],
  loose: 0,
};

/**
 * How long a background read runs before the slot names it. A shorter read shows only the
 * thin bar. A read after a file save takes a few milliseconds, and naming each one would
 * flicker the slot on every save.
 */
export const BACKGROUND_NAMED_AFTER = 1_000;

/** How many entries the panel keeps. */
export const KEPT_ENTRIES = 100;

export function reduceActivity(
  state: ActivityState,
  event: ActivityEvent,
  now: number
): ActivityState {
  switch (event.type) {
    case "start":
      return {
        ...state,
        running: [
          ...state.running,
          {
            id: event.id,
            title: event.title,
            kind: event.kind,
            label: "",
            done: null,
            total: null,
            queued: event.queued,
            listed: event.listed,
            messages: [],
            startedAt: now,
          },
        ],
      };
    case "run":
      return {
        ...state,
        running: state.running.map(operation =>
          operation.id === event.id
            ? { ...operation, queued: false, startedAt: now }
            : operation
        ),
      };
    case "step":
      return {
        ...state,
        running: state.running.map(operation =>
          operation.id === event.id
            ? {
                ...operation,
                label: event.label,
                done: event.done,
                total: event.total,
              }
            : operation
        ),
      };
    case "end": {
      const ended = state.running.find(operation => operation.id === event.id);
      const running = state.running.filter(
        operation => operation.id !== event.id
      );
      if (!ended?.listed) {
        return { ...state, running };
      }
      const entry: Entry = {
        key: `operation-${event.id}`,
        operation: event.id,
        title: ended.title,
        ok: event.ok,
        error: event.error,
        commands: event.commands,
        elapsedMilliseconds: event.elapsedMilliseconds,
        messages: ended.messages,
      };
      return {
        ...state,
        running,
        finished: [entry, ...state.finished].slice(0, KEPT_ENTRIES),
      };
    }
  }
}

/**
 * File a message under the operation it reports on, or on its own when it has none.
 *
 * The operation can still be running. In the browser host, the reply that raises the message
 * and the event that ends the operation travel on two connections, and arrive in either order.
 */
export function addMessage(
  state: ActivityState,
  operation: number | null,
  message: EntryMessage
): ActivityState {
  if (operation !== null) {
    if (state.running.some(candidate => candidate.id === operation)) {
      return {
        ...state,
        running: state.running.map(candidate =>
          candidate.id === operation
            ? { ...candidate, messages: [...candidate.messages, message] }
            : candidate
        ),
      };
    }
    if (state.finished.some(entry => entry.operation === operation)) {
      return {
        ...state,
        finished: state.finished.map(entry =>
          entry.operation === operation
            ? { ...entry, messages: [...entry.messages, message] }
            : entry
        ),
      };
    }
  }
  const entry: Entry = {
    key: `message-${state.loose}`,
    operation: null,
    title: message.text,
    ok: !message.isError,
    error: null,
    commands: [],
    elapsedMilliseconds: null,
    messages: [],
  };
  return {
    ...state,
    finished: [entry, ...state.finished].slice(0, KEPT_ENTRIES),
    loose: state.loose + 1,
  };
}

/** `1.2s`, or `340ms` under a second. */
export function describeElapsed(milliseconds: number): string {
  return milliseconds < 1_000
    ? `${milliseconds}ms`
    : `${(milliseconds / 1_000).toFixed(1)}s`;
}

/** The error to print under an entry: its own, unless one of its messages already says it. */
export function entryError(entry: Entry): string | null {
  return entry.error !== null &&
    !entry.messages.some(message => message.text === entry.error)
    ? entry.error
    : null;
}

/**
 * A recorded line that is a command's outcome, not a command: the pull request fetch records
 * `  → ok in 412ms` under each `gh` call it makes.
 */
export function isOutcomeLine(line: string): boolean {
  return line.startsWith("  ");
}

/** What **Copy** takes from one entry: its title and outcome, its messages, then its commands. */
export function entryText(entry: Entry): string {
  const elapsed =
    entry.elapsedMilliseconds === null
      ? ""
      : ` (${describeElapsed(entry.elapsedMilliseconds)})`;
  const error = entryError(entry);
  return [
    `${entry.title}${entry.ok ? "" : " — failed"}${elapsed}`,
    ...entry.messages.map(message => message.text),
    ...(error === null ? [] : [error]),
    ...entry.commands.map(command =>
      isOutcomeLine(command) ? command : `$ ${command}`
    ),
  ].join("\n");
}

/** `Submit stack 3/8 · push b`: the title, how far it is, and the step it is on. */
export function describeOperation(operation: Operation): string {
  const progress =
    operation.done !== null && operation.total !== null
      ? ` ${operation.done}/${operation.total}`
      : "";
  // A step can repeat the title, as the pull request fetch's step does. Such a step shows
  // only its count.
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
   * Milliseconds until a background read reaches `BACKGROUND_NAMED_AFTER`. The slot has to be
   * drawn again then, although no event arrives. Null when no read is waiting.
   */
  redrawIn: number | null;
};

/**
 * The slot names a write at once, and the running write before the writes queued behind it.
 * With no write running, the slot names a background read once the read has run for
 * `BACKGROUND_NAMED_AFTER`.
 */
export function slotView(state: ActivityState, now: number): SlotView {
  const age = (operation: Operation) => now - operation.startedAt;
  const background = state.running.filter(
    operation => operation.kind === "background"
  );
  const writes = state.running.filter(operation => operation.kind === "write");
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
    busy: state.running.length > 0,
    redrawIn: waiting.length ? Math.min(...waiting) : null,
  };
}
