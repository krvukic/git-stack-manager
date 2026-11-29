/**
 * The one place that spawns the `gh` CLI.
 *
 * Three kinds of caller share the spawn, and each needs something different from it:
 *
 *   - Submit writes to GitHub and must show its own failure.
 *   - `gh stack` commands rewrite branches and run for as long as they need.
 *   - The pull request read in `#github/pullRequests` runs on a timer behind a cache. So it
 *     needs a short timeout, and it reports that GitHub is unavailable and does not throw.
 *
 * The callers differ only in the timeout and in how they word a failure. So `spawnGh` owns
 * the process and `classifyGhFailure` owns the detection. That leaves one copy of the ENOENT
 * check and the stderr patterns, where three copies had already started to drift.
 *
 * Wording stays with the caller on purpose. "pull request status is unavailable" and "this
 * action cannot reach GitHub" answer different questions, and a shared sentence would have
 * to be vague enough to fit both.
 */
import { execFile } from "child_process";
import { errorMessage } from "#core/values";
import { GitError, GitRunner } from "#git/runner";

/** Long enough for a push plus a round trip, short enough to not hang the UI. */
const WRITE_TIMEOUT_MILLISECONDS = 180_000;

/** A failed `gh` invocation, keeping what the caller needs to tell failures apart. */
export class GhError extends Error {
  constructor(
    message: string,
    /** `ENOENT` when `gh` is not installed, otherwise the exit status. */
    readonly code: string | number | undefined,
    /** What `gh` printed, trimmed. Empty when it was killed before printing. */
    readonly stderr: string
  ) {
    super(message);
  }
}

/** The kinds of `gh` failure that can be told apart, so a caller can word its own message. */
export type GhFailureKind =
  "missing" | "unauthenticated" | "no-github-remote" | "unreachable" | "other";

/**
 * Spawn `gh` in `cwd` and resolve its stdout.
 *
 * `input` goes to stdin, and stdin is closed either way. `gh` prompts on a terminal, which a
 * spawned process does not have, so an open stdin turns a missing argument into a hang.
 */
export function spawnGh(
  args: string[],
  options: { cwd: string; timeoutMilliseconds: number; input?: string }
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "gh",
      args,
      {
        cwd: options.cwd,
        // A `pr list --json` that covers a whole stack returns megabytes, and the default
        // 1 MB cap would fail it with a truncation error.
        maxBuffer: 32 * 1024 * 1024,
        timeout: options.timeoutMilliseconds,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(String(stdout));
          return;
        }
        const printed = String(stderr).trim();
        reject(
          new GhError(printed || errorMessage(error), error.code, printed)
        );
      }
    );
    if (options.input !== undefined) {
      child.stdin?.write(options.input);
    }
    child.stdin?.end();
  });
}

/**
 * Sort a `gh` failure into the cases worth handling separately.
 *
 * Every case here is a normal state, not a defect. This extension works on a plain git repo,
 * so a missing CLI, a repository with no GitHub remote, and an unfinished login each need a
 * sentence that tells the user what to do, not a stack trace.
 */
export function classifyGhFailure(error: unknown): GhFailureKind {
  const failure = error instanceof GhError ? error : null;
  if (failure?.code === "ENOENT") {
    return "missing";
  }
  const printed = failure?.stderr ?? errorMessage(error);
  if (/none of the git remotes.*point to a known GitHub host/i.test(printed)) {
    return "no-github-remote";
  }
  if (/gh auth login|authentication|not logged/i.test(printed)) {
    return "unauthenticated";
  }
  // GitHub answers a query that it cannot finish in time with a 504, not with an error that
  // names a cause. So this pattern covers both the server's timeout and the local one.
  if (/HTTP 50\d|took too long|timed out/i.test(printed)) {
    return "unreachable";
  }
  return "other";
}

/**
 * What `gh` printed, for a caller with nothing more specific to report. Empty when `gh`
 * printed nothing at all, as when the timeout killed it. So a caller that words a sentence
 * around the detail has to check for the empty string first.
 */
export function ghFailureDetail(error: unknown): string {
  return error instanceof GhError ? error.stderr : "";
}

/**
 * Run `gh` for a command that writes to GitHub, recording it in the active command log.
 *
 * The log shows what a submit did. A submit pushes and edits a pull request, and the panel
 * should show both, not the git commands alone. `input` is written to stdin and left out of
 * the log, as a reword's piped message is. The log shows `gh pr edit … --body-file -` and
 * not the whole body.
 */
export async function runGh(
  git: GitRunner,
  args: string[],
  input?: string
): Promise<string> {
  const command = `gh ${args.join(" ")}`;
  git.record(command);
  try {
    return await spawnGh(args, {
      cwd: git.cwd,
      timeoutMilliseconds: WRITE_TIMEOUT_MILLISECONDS,
      ...(input === undefined ? {} : { input }),
    });
  } catch (error: unknown) {
    throw new GitError(describeWriteFailure(error, args), command);
  }
}

function describeWriteFailure(error: unknown, args: string[]): string {
  switch (classifyGhFailure(error)) {
    case "missing":
      return "The gh CLI is not installed, so this action cannot reach GitHub.";
    case "unauthenticated":
      return "The gh CLI is not authenticated. Run `gh auth login` first.";
    default:
      return (
        ghFailureDetail(error) ||
        `gh ${args.join(" ")} failed: ${errorMessage(error)}`
      );
  }
}
