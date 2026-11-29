/**
 * The oldest git version that works (the floor), checked once per runner.
 *
 * Two commands set the floor at 2.45. The batched read gets HEAD from
 * `for-each-ref --include-root-refs`, and one rebase carries a whole stack with
 * `rebase --update-refs`. An older git rejects the first command outright. Without the
 * second, a rebase leaves every intermediate branch behind. Both failures look like a broken
 * extension and not like an old git: a graph with no branch pills, or a stack left pointing
 * at abandoned commits. This check reports them as one sentence.
 */
import { GitError, GitRunner } from "#git/runner";

const MINIMUM_MAJOR = 2;
const MINIMUM_MINOR = 45;
export const MINIMUM_GIT = `${MINIMUM_MAJOR}.${MINIMUM_MINOR}`;

/**
 * The pending or settled check for each runner, so a session spawns `git version` at most
 * once. The cache holds the promise and not a boolean, which covers concurrent reads. The UI
 * polls while the user acts, so two reads often run at the same time, and a boolean set on
 * resolution would let both spawn the probe.
 */
const checks = new WeakMap<GitRunner, Promise<void>>();

export function requireSupportedGit(git: GitRunner): Promise<void> {
  const existing = checks.get(git);
  if (existing) {
    return existing;
  }
  const check = checkVersion(git);
  checks.set(git, check);
  // A failed check must not stay cached. The failure may be a spawn error and not an old
  // git, so a refresh should retry and not repeat a stale result.
  check.catch(() => checks.delete(git));
  return check;
}

async function checkVersion(git: GitRunner): Promise<void> {
  const output = await git.run(["version"], { silent: true });
  const [, major, minor] = /(\d+)\.(\d+)/.exec(output) ?? [];
  // The output is unparseable. Assume a modern git, and do not block on an unfamiliar build.
  if (
    !major ||
    !minor ||
    isAtLeastFloor(parseInt(major, 10), parseInt(minor, 10))
  ) {
    return;
  }
  throw new GitError(
    `Git Stack Manager needs git ${MINIMUM_GIT} or newer (found "${output.trim()}").`,
    "version"
  );
}

function isAtLeastFloor(major: number, minor: number): boolean {
  return (
    major > MINIMUM_MAJOR || (major === MINIMUM_MAJOR && minor >= MINIMUM_MINOR)
  );
}
