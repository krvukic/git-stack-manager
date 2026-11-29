/**
 * The helpers with no dependencies of their own, below every other layer.
 *
 * This module holds two kinds of helper. Narrowers describe values whose shape the type
 * system cannot see: JSON decoded from `gh` output or from an action payload, and whatever a
 * `catch` binds. One list normaliser puts a set of branch names into a canonical form.
 *
 * Several layers need both kinds. `#github` parses JSON, `#history` and `#ui` describe thrown
 * values, and `#app` and `#history` both report the branches that a rebase moved. So the
 * helpers are in the bottom layer, where no layer has to import them sideways or upward.
 */

/** Narrow an unknown JSON value to an object, or null when it is not one. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

/** Narrow an unknown JSON value to an array, treating anything else as empty. */
export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * The message from a thrown value of unknown type.
 *
 * `catch` binds `unknown` under `useUnknownInCatchVariables`, and the thrown value is not
 * always an `Error`. A rejected `execFile` promise and a stray `throw "string"` both reach
 * this function.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/**
 * Abbreviate a sha for display. Eight characters stay unambiguous in practice.
 *
 * `#ui` prints one on every row, and `#history` puts one in the sentence that explains why a
 * merged branch stays, so this function sets the length once and not once per layer.
 */
export function shortSha(sha: string): string {
  return sha.slice(0, 8);
}

/** Deduplicate and sort, so a report of what moved reads the same however it was gathered. */
export function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}
