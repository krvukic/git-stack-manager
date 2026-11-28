/**
 * activity — what is running, reported to the UI as it happens.
 *
 * The host tracks it because only the host sees all of it: the pull request fetch inside a
 * Submit stack, the read after a file save, and each step of a rebase are work that no button in
 * the webview started or can time. Each operation reports its start, its steps, and its end,
 * and the webview draws the top bar's slot from those three.
 */
import { AsyncLocalStorage } from "async_hooks";
import { ActionStep, GitRunner } from "#git/runner";

/**
 * A `write` changes the repository or GitHub, and the slot names it while it runs. `background`
 * is a read: it moves the thin bar, and the slot names it only once it has run for a while.
 */
export type ActivityKind = "write" | "background";

export type ActivityEvent =
  /** `queued` is true for a write that waits behind another, until its `run` arrives. */
  | {
      type: "start";
      id: number;
      title: string;
      kind: ActivityKind;
      queued: boolean;
    }
  | { type: "run"; id: number }
  | ({ type: "step"; id: number } & ActionStep)
  | { type: "end"; id: number; ok: boolean };

/**
 * Runs each operation and reports it, one write at a time.
 *
 * Writes queue because nothing else serialises them. The host handles each message as it
 * arrives, and the right-click menu and the keyboard ignore the buttons' busy flags, so two
 * rewrites could interleave: two undo checkpoints around each other, or two operations sharing
 * one scratch index. A read changes nothing, so it runs beside whatever write is in flight.
 */
export class ActivityRegistry {
  private lastId = 0;
  /** Settles when the newest write in the queue ends, whichever way it ends. */
  private lastWrite: Promise<void> = Promise.resolve();
  /** Writes running or queued. */
  private writes = 0;
  /**
   * Set inside a running write, so a write that starts another runs it at once. Queued behind
   * its own caller, it would wait for a turn that cannot come.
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
    work: () => Promise<T>
  ): Promise<{ value: T; commands: string[] }> {
    const id = ++this.lastId;
    if (kind === "background" || this.insideWrite.getStore()) {
      this.emit({ type: "start", id, title, kind, queued: false });
      return this.execute(id, work);
    }
    const queued = this.writes > 0;
    this.writes++;
    this.emit({ type: "start", id, title, kind, queued });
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
  ): Promise<{ value: T; commands: string[] }> {
    let ok = false;
    // Two callers can name one step, as Submit stack and the link it runs both do.
    let lastStep = "";
    try {
      const result = await this.git.withLog(work, {
        onStep: step => {
          const described = JSON.stringify(step);
          if (described !== lastStep) {
            lastStep = described;
            this.emit({ type: "step", id, ...step });
          }
        },
      });
      ok = true;
      return result;
    } finally {
      this.emit({ type: "end", id, ok });
    }
  }
}
