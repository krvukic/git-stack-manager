/**
 * `present` asserts that a lookup found a value, and narrows the value for the code after it.
 *
 * `strictNullChecks` reports roughly two hundred property reads across the suite that
 * follow a `find`, a `get`, or an index. The fixture guarantees each of those values, but the
 * compiler cannot see that. `?.` would silence the reports and weaken the assertions. A
 * non-null assertion would leave the failure as `Cannot read properties of undefined`, which
 * names no value.
 *
 * `present` is the third option, and it is why turning the flag on was worth it. The check
 * runs where the lookup happens, so a fixture that stops producing `feature-a` fails
 * with "no commit on feature-a" instead of a dereference twelve lines later.
 *
 * @template T
 * @param {T | null | undefined} value
 * @param {string} what What was being looked up, phrased for a failure message.
 * @returns {T}
 */
export function present(value, what) {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what} to be present, got ${String(value)}`);
  }
  return value;
}

/**
 * The commit that carries a branch's pill. The fixture tests name a commit by its branch.
 *
 * This extension draws one branch per commit, so the branch name is the stable handle. A sha
 * changes on every rewrite, and these tests rewrite history.
 *
 * @param {import("#git/snapshot").RawData} snapshot
 * @param {string} branch
 * @returns {import("#git/snapshot").RawCommit}
 */
export function commitOn(snapshot, branch) {
  return present(
    snapshot.commits.find(commit => commit.branches.includes(branch)),
    `a commit on ${branch}`
  );
}
