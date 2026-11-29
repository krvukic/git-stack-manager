/**
 * Reports what is running to the UI, as it happens.
 *
 * The host tracks the operations, because only the host sees all of them. No button in the
 * webview started the pull request fetch inside a Submit stack, the read after a file save, or
 * a step of a rebase, and no button can time them. Each operation reports its start, its
 * steps, and its end. The webview draws the top bar's slot from those three, and keeps the end
 * in the Activity panel: what ran, for how long, with which commands, and why it failed.
 */
import { AsyncLocalStorage } from "async_hooks";
import { errorMessage } from "#core/values";
import { ActionStep, GitRunner } from "#git/runner";

/**
 * A `write` changes the repository or GitHub, and the slot names it while it runs. `background`
 * is a read: it moves the thin bar, and the slot names it only once it has run for a while.
 */
export type ActivityKind = "write" | "background";

export type ActivityEvent =
  | {
      type: "start";
      id: number;
      title: string;
      kind: ActivityKind;
      /** True for a write that waits behind another, until its `run` arrives. */
      queued: boolean;
      /**
       * Whether the Activity panel keeps an entry for it. Every write is listed. A read is
       * listed only when a reader asked for it by name. Listing every read would bury the
       * writes, because one read follows every file save.
       */
      listed: boolean;
    }
  | { type: "run"; id: number }
  | ({ type: "step"; id: number } & ActionStep)
  | {
      type: "end";
      id: number;
      ok: boolean;
      /** Why it failed, or null. */
      error: string | null;
      /** Every command it ran, in order, whether it failed or not. */
      commands: string[];
      /** How long it ran, not counting its wait in the queue. */
      elapsedMilliseconds: number;
    };

/**
 * Runs each operation and reports it, one write at a time.
 *
 * Writes queue because nothing else serialises them. The host handles each message as it
 * arrives, and the right-click menu and the keyboard ignore the buttons' busy flags, so two
 * rewrites could interleave: one undo checkpoint taken inside another, or two operations that
 * share one scratch index. A read changes nothing, so it runs beside any write that is running.
 */
export class ActivityRegistry {
  private lastId = 0;

  /** The id of the operation that started last. */
  get newestId(): number {
    return this.lastId;
  }

  /** Settles when the newest write in the queue ends, whichever way it ends. */
  private lastWrite: Promise<void> = Promise.resolve();
  /** Writes running or queued. */
  private writes = 0;
  /**
   * Set inside a running write, so a write that starts another write runs it at once. If the
   * inner write queued behind its own caller, it would wait for a turn that never comes.
   */
  private readonly insideWrite = new AsyncLocalStorage<true>();

  constructor(
    private readonly git: GitRunner,
    private readonly emit: (event: ActivityEvent) => void
  ) {}

  /**
   * Run `work` as one operation, and return its value with the commands it ran.
   *
   * The end is reported whether `work` returns or throws, so no failure leaves an operation
   * running on screen, and the next write in the queue runs either way.
   */
  async run<T>(
    title: string,
    kind: ActivityKind,
    work: () => Promise<T>,
    listed = kind === "write"
  ): Promise<{ value: T; id: number }> {
    const id = ++this.lastId;
    if (kind === "background" || this.insideWrite.getStore()) {
      this.emit({ type: "start", id, title, kind, queued: false, listed });
      return this.execute(id, work);
    }
    const queued = this.writes > 0;
    this.writes++;
    this.emit({ type: "start", id, title, kind, queued, listed });
    const previous = this.lastWrite;
    let release = () => {};
    this.lastWrite = new Promise<void>(resolve => {
      release = resolve;
    });
    await previous;
    if (queued) {
      this.emit({ type: "run", id });
    }
    try {
      return await this.insideWrite.run(true, () => this.execute(id, work));
    } finally {
      this.writes--;
      release();
    }
  }

  private async execute<T>(
    id: number,
    work: () => Promise<T>
  ): Promise<{ value: T; id: number }> {
    const startedAt = Date.now();
    const commands: string[] = [];
    let error: string | null = null;
    // Two callers can report the same step, as Submit stack and the link that it runs both do.
    let lastStep = "";
    try {
      const { value } = await this.git.withLog(work, {
        commands,
        onStep: step => {
          const described = JSON.stringify(step);
          if (described !== lastStep) {
            lastStep = described;
            this.emit({ type: "step", id, ...step });
          }
        },
      });
      return { value, id };
    } catch (thrown: unknown) {
      error = errorMessage(thrown);
      throw thrown;
    } finally {
      this.emit({
        type: "end",
        id,
        ok: error === null,
        error,
        commands,
        elapsedMilliseconds: Date.now() - startedAt,
      });
    }
  }
}
