/**
 * What the webview keeps between loads, and the one guard that every access needs.
 *
 * `localStorage` is the only store that both hosts share. A read throws, and does not return
 * null, when a sandbox forbids it: a webview can run with a null origin, and a browser in
 * private mode refuses every access. So every access here goes through a guard. Every value is
 * a convenience, so a refusal costs only persistence: the choice holds for the session, and
 * the next session starts from the default.
 *
 * The accessors are together in this file, and not beside the state that each one feeds,
 * because the guard is the only logic in any of them. What each value *means* stays with its
 * own module: `model/config.mts` validates a stored config, and `model/sidebarWidth.mts`,
 * `model/changesWidth.mts`, and `model/messageHeight.mts` own their bounds.
 *
 * Every measurement is stored under its own key and not inside the config object. The config
 * is edited in a drawer and written once per choice. A measurement is dragged, so storing it
 * in the config would rewrite the whole config on the release of every drag. A separate key
 * also lets a reader clear one stuck value without losing the rest.
 */
import { CHANGES_WIDTH_KEY } from "./model/changesWidth.mjs";
import {
  CONFIG_DEFAULTS,
  CONFIG_KEY,
  parseConfig,
  type Config,
} from "./model/config.mjs";
import { SIDEBAR_WIDTH_KEY } from "./model/sidebarWidth.mjs";

const ACTIVITY_OPEN_KEY = "gsm.activityOpen";

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Nothing to do: the value still applies for this session.
  }
}

export function loadConfig(): Config {
  try {
    return parseConfig(JSON.parse(readStored(CONFIG_KEY) || "{}"));
  } catch {
    // A hand-edited value can be malformed JSON. The defaults apply then.
    return { ...CONFIG_DEFAULTS };
  }
}

export function saveConfig(config: Config): void {
  writeStored(CONFIG_KEY, JSON.stringify(config));
}

/**
 * A stored measurement, or null when storage holds no usable value. That covers an absent
 * key, a hand-edited value, and a value that another version wrote.
 *
 * Returns null and not a default, because one default depends on the window: the changes
 * overlay opens at a share of the window's width. Each caller supplies its own fallback.
 */
function readStoredPixels(key: string): number | null {
  const stored = Number(readStored(key));
  return Number.isFinite(stored) && stored > 0 ? stored : null;
}

export function readStoredSidebarWidth(): number | null {
  return readStoredPixels(SIDEBAR_WIDTH_KEY);
}

export function storeSidebarWidth(width: number): void {
  writeStored(SIDEBAR_WIDTH_KEY, String(width));
}

export function readStoredChangesWidth(): number | null {
  return readStoredPixels(CHANGES_WIDTH_KEY);
}

export function storeChangesWidth(width: number): void {
  writeStored(CHANGES_WIDTH_KEY, String(width));
}

/** Keyed by the box, because each message box has its own height. */
export function readStoredMessageHeight(key: string): number | null {
  return readStoredPixels(key);
}

export function storeMessageHeight(key: string, height: number): void {
  writeStored(key, String(height));
}

/** Whether the Activity panel is open. Closed until the reader opens it. */
export function readStoredActivityOpen(): boolean {
  return readStored(ACTIVITY_OPEN_KEY) === "true";
}

export function storeActivityOpen(open: boolean): void {
  writeStored(ACTIVITY_OPEN_KEY, String(open));
}

const ASKED_MERGED_BRANCHES_KEY = "gsm.askedMergedBranches";

/**
 * Enough for every branch that a reader merges between two visits, and small enough that the
 * list never needs pruning by age.
 */
const ASKED_MERGED_BRANCHES_LIMIT = 200;

/** Each entry is `name@sha`, so a branch that moves to another merged commit counts as new. */
export function readStoredAskedMergedBranches(): Set<string> {
  try {
    const stored: unknown = JSON.parse(
      readStored(ASKED_MERGED_BRANCHES_KEY) || "[]"
    );
    return new Set(
      Array.isArray(stored)
        ? stored.filter(entry => typeof entry === "string")
        : []
    );
  } catch {
    return new Set();
  }
}

/** Keeps the newest entries, since a Set iterates in insertion order. */
export function storeAskedMergedBranches(asked: Set<string>): void {
  writeStored(
    ASKED_MERGED_BRANCHES_KEY,
    JSON.stringify([...asked].slice(-ASKED_MERGED_BRANCHES_LIMIT))
  );
}
