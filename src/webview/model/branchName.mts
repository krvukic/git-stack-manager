/**
 * A branch name suggested from the commit summary.
 *
 * The name is only a suggestion. The commit form offers it as a placeholder, and the reader
 * can edit or replace it before committing. So `suggestBranchName` returns a plain slug and
 * checks no naming policy.
 *
 * `suggestBranchName` removes the conventional-commit prefix first. `feat(case): add
 * camelCase` describes the change twice, once as a type and once in words.
 * `feat-case-add-camelcase` spends a third of the name on the type, which a branch does not
 * need.
 */

/** `type:` or `type(scope)!:` at the start of a summary, which adds nothing to a branch name. */
const CONVENTIONAL_PREFIX = /^[a-z]+(\([^)]*\))?!?:\s*/i;

/**
 * The length that a suggestion is cut to, at a word boundary.
 *
 * The limit is long enough for a sentence's worth of subject, and short enough to fit the
 * character cap at its 24-character default. A longer name is still legal, and the reader can
 * type one, so the limit applies to the suggestion alone.
 */
const SUGGESTION_LIMIT = 32;

/**
 * Slug of `subject`, or an empty string when nothing is left to slug.
 *
 * An empty string is a real answer and not a failure. An unwritten summary has no name in
 * it, and the form shows no placeholder until the reader types a summary.
 */
export function suggestBranchName(subject: string): string {
  const words = subject
    .replace(CONVENTIONAL_PREFIX, "")
    .toLowerCase()
    // Drops everything that git would reject, and everything that a reader would not want
    // in a name. An apostrophe is removed and does not become a dash, so `prop's` becomes
    // `props`.
    .replace(/['"`]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const kept: string[] = [];
  let length = 0;
  for (const word of words) {
    // `+ 1` for the dash that this word would need. The first word is always kept, however
    // long, because an empty name is worse than a name over the limit.
    if (kept.length && length + word.length + 1 > SUGGESTION_LIMIT) {
      break;
    }
    length += kept.length ? word.length + 1 : word.length;
    kept.push(word);
  }
  return kept.join("-");
}
