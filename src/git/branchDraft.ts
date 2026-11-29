/**
 * Stores each branch's choice for the pull request that Submit opens: a draft, or ready for
 * review.
 *
 * The repository's git config stores the choice, as `branch.<name>.gsm-draft`. So both hosts
 * read the same value, `git branch -m` moves the section to the new name, and
 * `git branch -D` removes it with the branch.
 *
 * One git process reads the choices together with `user.email`, which every repository read
 * already asks for. So a refresh runs no extra git command to learn each branch's choice.
 */
import { GitRunner } from "#git/runner";

const DRAFT_KEY = /^branch\.(.+)\.gsm-draft$/;

export type RepositoryConfig = {
  /** `user.email` as git resolves it, or "" when it is unset. */
  userEmail: string;
  /** Each branch's stored choice. A branch absent here has none. */
  branchDrafts: Map<string, boolean>;
};

/**
 * Read `git config -z --get-regexp` output, where each entry is `key\nvalue\0`.
 *
 * Git lists a key once per scope that sets it, in rising precedence. So a later entry replaces
 * an earlier one, which matches what `git config <key>` returns.
 */
export function parseConfigEntries(output: string): RepositoryConfig {
  const config: RepositoryConfig = { userEmail: "", branchDrafts: new Map() };
  for (const entry of output.split("\0")) {
    const separator = entry.indexOf("\n");
    if (separator === -1) {
      continue;
    }
    const key = entry.slice(0, separator);
    const value = entry.slice(separator + 1);
    if (key === "user.email") {
      config.userEmail = value;
      continue;
    }
    const branch = DRAFT_KEY.exec(key)?.[1];
    if (branch !== undefined) {
      config.branchDrafts.set(branch, value === "true");
    }
  }
  return config;
}

/** Read `user.email` and every branch's draft choice in one git process. */
export async function readRepositoryConfig(
  git: GitRunner
): Promise<RepositoryConfig> {
  // `git config` exits non-zero when nothing matches. That is the common case, where no email
  // is set and no branch has a choice.
  const output = await git.tryRun([
    "config",
    "-z",
    "--get-regexp",
    "^(user\\.email|branch\\..*\\.gsm-draft)$",
  ]);
  return parseConfigEntries(output ?? "");
}

/** Store `branch`'s choice, replacing any earlier one. */
export async function writeBranchDraft(
  git: GitRunner,
  branch: string,
  draft: boolean
): Promise<void> {
  await git.run(["config", `branch.${branch}.gsm-draft`, String(draft)]);
}
