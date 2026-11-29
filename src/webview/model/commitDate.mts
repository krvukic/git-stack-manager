/**
 * When a commit was made, in the few characters that a row has room for.
 *
 * A row prints recent work as an age and everything older as a date. GitHub's `relative-time`
 * element and Slack both use that pattern, because the two cases answer different questions.
 * For a commit from the last few hours, a reader wants to know how long ago. For a commit
 * from last March, they want to know *when*, because nobody can turn "4 months ago" back into
 * a date.
 *
 * The cap keeps the label testable, and the screenshots with it. An age alone would make
 * every row depend on the wall clock, and the picture suite already masks its one clock for
 * that reason. The demo repository's commits are all years old, so every recorded row shows a
 * fixed date.
 *
 * `now` is a parameter and not a call to `Date.now()` in here, so a test can assert each
 * boundary below at an exact second and not near one.
 */

/**
 * Where the age stops and the date starts. Past a day, the hour count is no longer the
 * useful part of the answer.
 */
export const RELATIVE_LIMIT_MS = 24 * 60 * 60 * 1000;

/** Under this, the age is noise: a commit made during the last render is not "0 seconds" old. */
const JUST_NOW_MS = 5000;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * English, spelled out here and not taken from `Intl.RelativeTimeFormat`.
 *
 * Every other string that this UI draws is a literal, such as "not submitted", "You are
 * here", and "commits hidden", because the extension ships no translations. A formatter for
 * this one string would make the date the only part of the UI that follows the reader's
 * locale, and the unit suite would assert whichever locale its machine has. The date past the
 * cap is locale-free by construction, which is the other reason that this needs no formatter.
 */
function ago(count: number, unit: "second" | "minute" | "hour"): string {
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/** `YYYY-MM-DD` in the reader's own zone, where `toISOString` would return UTC. */
function isoDate(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * How a row prints `date`, or an empty string when git gave a date that does not parse.
 *
 * The result is empty and not a placeholder. The date is an optional column, so a row with no
 * date leaves the column blank and does not print `Invalid Date` across the tree.
 *
 * A commit dated in the future reads "just now" and does not count forwards. An author date
 * ahead of the clock means that the two machines disagree, not that the commit is from next
 * week. "in 3 hours" would send a reader looking for a cause that is not in the history.
 */
export function commitDateLabel(date: string, now: number): string {
  const when = new Date(date);
  const time = when.getTime();
  if (Number.isNaN(time)) {
    return "";
  }
  const elapsed = now - time;
  if (elapsed >= RELATIVE_LIMIT_MS) {
    return isoDate(when);
  }
  if (elapsed < JUST_NOW_MS) {
    return "just now";
  }
  if (elapsed < MINUTE_MS) {
    return ago(Math.floor(elapsed / 1000), "second");
  }
  if (elapsed < HOUR_MS) {
    return ago(Math.floor(elapsed / MINUTE_MS), "minute");
  }
  return ago(Math.floor(elapsed / HOUR_MS), "hour");
}
