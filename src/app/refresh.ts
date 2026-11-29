/**
 * When the panel reads the repository again, and how often at most.
 *
 * The smartlog draws the working copy, but saving a file changes nothing under `.git`. So the
 * ref watcher that catches a commit, a checkout, or a rebase never fires for an edit. A file
 * changed while the panel was behind another tab stayed off the uncommitted list until some
 * action rebuilt the model, and the panel looked as if it had missed the edit.
 *
 * This module makes two decisions, because both are worth testing without a VS Code window:
 *
 * - Whether a changed path can affect the working copy at all.
 * - How a burst of signals becomes a bounded number of reads.
 *
 * `hosts/extension.ts` owns the rest: which VS Code events count as signals.
 */
import { existsSync, readFileSync, statSync } from "fs";
import { isAbsolute, join, relative, resolve } from "path";

/** Run `task` after `delayMs`, returning the function that cancels it. */
export type Scheduler = (task: () => void, delayMs: number) => () => void;

/** Milliseconds since an arbitrary origin. Only differences matter. */
export type Clock = () => number;

/**
 * Shortest gap between two reads of the repository.
 *
 * A read spawns several git processes, and the signals arrive in bursts: one `git commit`
 * writes `HEAD`, the index, and a ref, and a formatter run saves forty files. A quarter of a
 * second is too short for a reader to notice as a delay, and it turns each of those bursts
 * into two reads instead of forty.
 */
export const REFRESH_WINDOW_MS = 250;

export const systemScheduler: Scheduler = (task, delayMs) => {
  const timer = setTimeout(task, delayMs);
  return () => clearTimeout(timer);
};

/**
 * Whether a change to `filePath` can alter what the smartlog draws.
 *
 * Ignores a path outside the repository. A workspace holds settings files and scratch notes
 * elsewhere, and saving one changes nothing in the repository.
 *
 * Ignores everything under `.git` too. The ref watcher covers the writes that matter there,
 * and the panel must not read again for the rest. `.git/COMMIT_EDITMSG` made this rule
 * necessary: Source Control saves that file while a commit message is being typed, which
 * would have read the repository again on each save.
 */
export function affectsWorkingCopy(
  repositoryPath: string,
  filePath: string
): boolean {
  const inside = relative(repositoryPath, filePath);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) {
    return false;
  }
  // Splits on both separators. `relative` returns the host's own separator, and a URI's path
  // arrives with forward slashes even on Windows.
  return inside.split(/[\\/]/)[0] !== ".git";
}

/**
 * The git directories that the panel watches for writes, found without spawning git.
 *
 * In a linked worktree, `.git` is a file that names `.git/worktrees/<name>`. A watcher on
 * `<checkout>/.git/refs/**` matched nothing there, so a commit made in the worktree never
 * refreshed the tree. `gitDirectory` holds this checkout's `HEAD` and index, and
 * `commonDirectory` holds the refs. The two are the same directory in the main checkout.
 */
export function gitDirectoriesOf(repositoryPath: string): {
  gitDirectory: string;
  commonDirectory: string;
} {
  const dotGit = join(repositoryPath, ".git");
  try {
    if (statSync(dotGit).isDirectory()) {
      return { gitDirectory: dotGit, commonDirectory: dotGit };
    }
    const pointer = readFileSync(dotGit, "utf8").match(
      /^gitdir:\s*(.+)$/m
    )?.[1];
    if (!pointer) {
      return { gitDirectory: dotGit, commonDirectory: dotGit };
    }
    const gitDirectory = resolve(repositoryPath, pointer.trim());
    const commonPath = join(gitDirectory, "commondir");
    const commonDirectory = existsSync(commonPath)
      ? resolve(gitDirectory, readFileSync(commonPath, "utf8").trim())
      : gitDirectory;
    return { gitDirectory, commonDirectory };
  } catch {
    // No repository yet, so the watcher waits on the conventional location.
    return { gitDirectory: dotGit, commonDirectory: dotGit };
  }
}

export type CoalescerOptions = {
  windowMs?: number;
  schedule?: Scheduler;
  now?: Clock;
};

/**
 * Turns "something changed" into "read again, at most this often, and only while on screen".
 *
 * The first signal of a burst pokes immediately, so an edit shows without waiting for a
 * window to end. The signals during the window that follows get one read, at the window's
 * end. That trailing read shows the final state of a burst, and not the state after the
 * burst's first process.
 *
 * A hidden panel triggers no read. The reader cannot see a stale tree, and reading a
 * repository for a tab that nobody looks at makes an editor feel slow during a rebase. A
 * panel that comes back on screen is a signal, so the tree is current by the time the reader
 * sees it.
 */
export class RefreshCoalescer {
  private readonly windowMs: number;
  private readonly schedule: Scheduler;
  private readonly now: Clock;
  private visible = true;
  private active = true;
  private lastPokeAt: number | null = null;
  private cancelPending: (() => void) | null = null;

  constructor(
    private readonly poke: () => void,
    options: CoalescerOptions = {}
  ) {
    this.windowMs = options.windowMs ?? REFRESH_WINDOW_MS;
    this.schedule = options.schedule ?? systemScheduler;
    this.now = options.now ?? Date.now;
  }

  /** Something changed. Pokes now, later, or not at all, by the rules on `RefreshCoalescer`. */
  signal(): void {
    if (!this.visible || this.cancelPending) {
      return;
    }
    const elapsed =
      this.lastPokeAt === null ? Infinity : this.now() - this.lastPokeAt;
    if (elapsed >= this.windowMs) {
      this.fire();
      return;
    }
    this.cancelPending = this.schedule(() => {
      this.cancelPending = null;
      this.fire();
    }, this.windowMs - elapsed);
  }

  /**
   * Adopt the panel's view state, and treat arriving on screen as a signal.
   *
   * Each flag covers a different absence. `visible` covers the reported case: an edit made
   * while the smartlog was behind another editor tab. `active` covers a case that VS Code
   * reports in no other way. The panel stays visible while the integrated terminal has focus,
   * so a script that rewrote files there leaves a tree that looks current and is not. A click
   * back into the webview is the first chance to read again.
   *
   * One event can change both flags, so `arrived` is computed before either flag is stored. A
   * panel that became visible and focused must signal once, not twice.
   */
  observe(state: { visible: boolean; active: boolean }): void {
    const arrived =
      (state.visible && !this.visible) || (state.active && !this.active);
    this.visible = state.visible;
    this.active = state.active;
    if (!state.visible) {
      // A scheduled read would reach a hidden panel, and the panel signals again on return.
      this.cancel();
      return;
    }
    if (arrived) {
      this.signal();
    }
  }

  dispose(): void {
    this.cancel();
  }

  private fire(): void {
    this.lastPokeAt = this.now();
    this.poke();
  }

  private cancel(): void {
    this.cancelPending?.();
    this.cancelPending = null;
  }
}
