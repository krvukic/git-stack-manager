/**
 * `GitRunner` spawns git processes, and collects what the running action reports: its
 * commands and its steps. The module is pure Node with no `vscode` imports, so both the
 * VS Code extension and the standalone web server use it.
 */
import { AsyncLocalStorage } from "async_hooks";
import { execFile } from "child_process";
import { lstat, readFile } from "fs/promises";
import { join } from "path";

export const FIELD_SEPARATOR = "\x1f";
export const RECORD_SEPARATOR = "\x1e";

export class GitError extends Error {
  constructor(
    message: string,
    public readonly command: string
  ) {
    super(message);
  }
}

/** The step that a running action has reached: `push b`, and optionally 3 of 8. */
export type ActionStep = {
  label: string;
  done: number | null;
  total: number | null;
};

/** What `withLog` collects for the action that runs inside it. */
type ActionReport = {
  commands: string[];
  onStep: ((step: ActionStep) => void) | undefined;
};

export type GitOptions = {
  /** Bytes for stdin. A Buffer carries content that need not be UTF-8, such as a rebuilt blob. */
  input?: string | Buffer;
  env?: NodeJS.ProcessEnv;
  /**
   * Keep the command out of the action log. Meant for probes about git itself, not about the
   * repository. `git version` runs once per session, so it would be logged under whichever
   * action read first. That action's log would then differ between the first refresh and
   * every later one.
   */
  silent?: boolean;
};

/**
 * Stops `git status` and `git diff` from taking the index lock to refresh it as they read.
 *
 * A read runs whenever a file is saved, beside whatever the reader is doing. With the lock
 * taken, a checkout that overlapped such a read failed with "Unable to create index.lock",
 * three times in twenty when the two were started together. The lock is optional for a read,
 * and git documents this variable for a program that runs status in the background. A write
 * takes the locks it needs either way.
 */
const NO_OPTIONAL_LOCKS = { GIT_OPTIONAL_LOCKS: "0" };

export class GitRunner {
  constructor(readonly cwd: string) {}

  /**
   * The buffer that collects commands for the action currently running, so the controller
   * can report exactly what that action executed.
   *
   * The buffer is async-local, not a field or a set of active buffers. The UI polls on a
   * timer while the user acts, so a read and a mutation often run at the same time.
   * Recording into every open buffer put the poll's `git log` and `rev-list` calls into the
   * mutation's log, in whatever order the two interleaved. An entry then claimed that a
   * rebase ran a history walk that it never ran. `AsyncLocalStorage` follows the await chain
   * instead, so each command is logged only under the action that issued it.
   */
  private readonly activeLog = new AsyncLocalStorage<ActionReport>();

  /**
   * Run `action`, collecting the git commands it issues.
   *
   * `report.onStep` receives each step that the action reports. `report.commands` is the array
   * to collect into, for a caller that wants the commands of an action that throws.
   */
  async withLog<T>(
    run: () => Promise<T>,
    report: {
      commands?: string[];
      onStep?: (step: ActionStep) => void;
    } = {}
  ): Promise<{ value: T; commands: string[] }> {
    const commands = report.commands ?? [];
    const value = await this.activeLog.run(
      { commands, onStep: report.onStep },
      run
    );
    return { value, commands };
  }

  /**
   * Report the step that the running action has reached. Does nothing outside `withLog`.
   *
   * `step` lives on the runner, as `record` does, because every operation already holds a
   * runner. The report follows the await chain to the action that issued it, so no function
   * in between has to pass a callback along.
   */
  step(label: string, progress?: { done: number; total: number }): void {
    this.activeLog.getStore()?.onStep?.({
      label,
      done: progress?.done ?? null,
      total: progress?.total ?? null,
    });
  }

  /**
   * Add a command to the running action's log.
   *
   * Public because not every command that an action runs is a git command. Submit also runs
   * `gh`, and the panel should show the whole action, not only its git commands.
   */
  record(command: string): void {
    this.activeLog.getStore()?.commands.push(command);
  }

  run(args: string[], options: GitOptions = {}): Promise<string> {
    // Record the command line only, and never `options.input`. A reword's piped message
    // then stays out of the log: the `git commit-tree …` line shows, and its stdin does not.
    // The command is recorded before it runs, so a failed command appears too.
    const command = `git ${args.join(" ")}`;
    if (!options.silent) {
      this.record(command);
    }

    return new Promise((resolve, reject) => {
      const child = execFile(
        "git",
        args,
        {
          cwd: this.cwd,
          maxBuffer: 256 * 1024 * 1024,
          env: { ...process.env, ...NO_OPTIONAL_LOCKS, ...options.env },
        },
        (error, stdout, stderr) => {
          if (error) {
            reject(new GitError((stderr || error.message).trim(), command));
          } else {
            resolve(stdout.replace(/\n$/, ""));
          }
        }
      );
      if (options.input !== undefined) {
        child.stdin?.write(options.input);
      }
      child.stdin?.end();
    });
  }

  /**
   * Run a command whose output is not text. `cat-file --batch` interleaves headers with raw
   * blob bytes, so decoding the output as UTF-8 first would corrupt it.
   */
  runBinary(args: string[], input?: string): Promise<Buffer> {
    const command = `git ${args.join(" ")}`;
    this.record(command);
    return new Promise((resolve, reject) => {
      const child = execFile(
        "git",
        args,
        {
          cwd: this.cwd,
          maxBuffer: 256 * 1024 * 1024,
          encoding: "buffer",
          env: { ...process.env, ...NO_OPTIONAL_LOCKS },
        },
        (error, stdout, stderr) => {
          if (error) {
            reject(
              new GitError(String(stderr || error.message).trim(), command)
            );
          } else {
            resolve(stdout);
          }
        }
      );
      if (input !== undefined) {
        child.stdin?.write(input);
      }
      child.stdin?.end();
    });
  }

  async tryRunBinary(args: string[], input?: string): Promise<Buffer | null> {
    try {
      return await this.runBinary(args, input);
    } catch {
      return null;
    }
  }

  /** Read a working-tree file, or null when it is absent. */
  async readWorktreeFile(relativePath: string): Promise<Buffer | null> {
    try {
      return await readFile(join(this.cwd, relativePath));
    } catch {
      return null;
    }
  }

  /**
   * The mode `git add` would record for a working-tree path, or null when it is absent.
   *
   * Uses `lstat` and not `stat`, because git records a symbolic link as the link, not as the
   * file that it points at.
   */
  async worktreeMode(relativePath: string): Promise<string | null> {
    try {
      const stats = await lstat(join(this.cwd, relativePath));
      if (stats.isSymbolicLink()) {
        return "120000";
      }
      return stats.mode & 0o111 ? "100755" : "100644";
    } catch {
      return null;
    }
  }

  /** Run for the exit status only, and discard the output. */
  async succeeds(args: string[]): Promise<boolean> {
    try {
      await this.run(args);
      return true;
    } catch {
      return false;
    }
  }

  /** Run, and return null instead of throwing. For reads where a missing result is normal. */
  async tryRun(
    args: string[],
    options: GitOptions = {}
  ): Promise<string | null> {
    try {
      return await this.run(args, options);
    } catch {
      return null;
    }
  }
}
