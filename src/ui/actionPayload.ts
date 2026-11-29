/**
 * Reads fields out of the untyped payloads that the UI sends.
 *
 * An action payload arrives as JSON from a webview or an HTTP request, so its shape is unknown
 * to the type checker. Typing a payload as `any` would hide that, and a missing field would
 * pass silently into git arguments. These readers narrow each field, and report what was
 * wrong when a required field is absent.
 *
 * This module holds only the payload readers. The generic narrowers are in `#core/values`,
 * because `#github` and `#history` use them too and neither should import from the UI layer.
 * `errorMessage` is re-exported for the controller suite, which reads it through this module.
 */
import { asRecord } from "#core/values";
import { LineSelection } from "#history/partialSelection";

export { errorMessage } from "#core/values";

/** A decoded JSON object, before any field has been checked. */
export type ActionPayload = Record<string, unknown>;

/**
 * One action request, as the webview posts it.
 *
 * Both ends of an untyped bridge share this type, so they agree on the envelope:
 * `webview/rpc.ts` builds it, and the extension host reads it. The reply comes back as an
 * `ActionResult` with the same `id`. The web host needs no envelope, because there the action
 * is in the URL and the body is the payload alone.
 */
export type UIRequest = {
  /** Matches a reply to the call that still waits for it. */
  id: number;
  action: string;
  payload: ActionPayload;
};

/** Coerce an unknown JSON value into a payload object, defaulting to empty. */
export function toActionPayload(value: unknown): ActionPayload {
  return asRecord(value) ?? {};
}

/** Read a required string field. */
export function requireString(payload: ActionPayload, field: string): string {
  const value = payload[field];
  if (typeof value !== "string" || !value) {
    // A plain Error is enough. The boundary turns every error into `{ok: false, error}`, so
    // this failure needs no type of its own.
    throw new Error(`Action is missing the "${field}" value.`);
  }
  return value;
}

/** Read an optional string field, treating an empty string as absent. */
export function optionalString(
  payload: ActionPayload,
  field: string
): string | undefined {
  const value = payload[field];
  return typeof value === "string" && value ? value : undefined;
}

/** Read a boolean field, defaulting to false so an absent flag means "off". */
export function readFlag(payload: ActionPayload, field: string): boolean {
  return payload[field] === true;
}

/**
 * Read the lines left out of partly chosen files, defaulting to none.
 *
 * Strict where `readStringList` is lenient. Skipping a malformed entry would commit that file
 * whole, so the excluded lines would reach the commit and no error would report it.
 */
export function readLineSelections(
  payload: ActionPayload,
  field: string
): LineSelection[] {
  const value = payload[field];
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`Action has a malformed "${field}" value.`);
  }
  return value.map(entry => {
    const record = asRecord(entry);
    const path = record?.["path"];
    const fingerprint = record?.["fingerprint"];
    const excludedRemovals = record?.["excludedRemovals"];
    const excludedAdditions = record?.["excludedAdditions"];
    if (
      typeof path !== "string" ||
      !path ||
      typeof fingerprint !== "string" ||
      !isLineNumberList(excludedRemovals) ||
      !isLineNumberList(excludedAdditions)
    ) {
      throw new Error(`Action has a malformed "${field}" entry.`);
    }
    return { path, fingerprint, excludedRemovals, excludedAdditions };
  });
}

function isLineNumberList(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every(number => Number.isInteger(number) && number > 0)
  );
}

/** Read an array-of-strings field, ignoring any non-string entries. */
export function readStringList(
  payload: ActionPayload,
  field: string
): string[] {
  const value = payload[field];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}
