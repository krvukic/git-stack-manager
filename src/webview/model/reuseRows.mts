/**
 * Carries the row objects of the model on screen over to a new read, for each row that the
 * read did not change.
 *
 * A read arrives as newly parsed JSON, so every row is a new object. But most reads change no
 * row: a file save changes the working copy and no commit. `memo` compares props by identity,
 * so the new objects would draw every row again on every read.
 *
 * `reuseRows` gives an unchanged row the object it had before, so React skips that row. When
 * the read changed no row, `reuseRows` returns the previous array, so React skips the whole
 * tree.
 *
 * `reuseRows` compares rows by their JSON text. The comparison is exact, because the rows
 * arrived as JSON.
 */
import type { Row } from "#ui/renderModel";

/** Each row's JSON text, cached while the row object lives, so a reused row is serialised once. */
const serialised = new WeakMap<Row, string>();

function keyOf(row: Row): string {
  let key = serialised.get(row);
  if (key === undefined) {
    key = JSON.stringify(row);
    serialised.set(row, key);
  }
  return key;
}

/**
 * Returns `next`, with each row swapped for the equal row object from `previous`. Returns
 * `previous` itself when both arrays hold equal rows in the same order.
 *
 * A row that moved to another position keeps its object too, so its component receives a new
 * position and the same row.
 */
export function reuseRows(previous: Row[], next: Row[]): Row[] {
  let byKey: Map<string, Row> | null = null;
  let changed = previous.length !== next.length;
  const rows = next.map((row, index) => {
    const key = keyOf(row);
    const inPlace = previous[index];
    if (inPlace !== undefined && keyOf(inPlace) === key) {
      return inPlace;
    }
    changed = true;
    byKey ??= new Map(previous.map(candidate => [keyOf(candidate), candidate]));
    return byKey.get(key) ?? row;
  });
  return changed ? rows : previous;
}
