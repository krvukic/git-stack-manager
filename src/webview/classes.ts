/**
 * Join class names, dropping the ones that do not apply.
 *
 * Use this for any class list with a condition in it, never a template literal. The class
 * sorter rewrites `` `row${isHead ? " head" : ""}` `` into `class="rowhead"`, which joins two
 * names into one that matches no rule. The sorter does not rewrite function arguments.
 * `LEARNINGS.md` has the investigation and the command that checks the claim again.
 */
export function classes(
  ...parts: (string | false | null | undefined)[]
): string {
  return parts.filter(Boolean).join(" ");
}
