/**
 * activity — what is running, reported to the UI as it happens.
 *
 * The host tracks it because only the host sees all of it: the pull request fetch inside a
 * Submit stack, the read after a file save, and each step of a rebase are work that no button in
 * the webview started or can time. Each operation reports its start, its steps, and its end,
 * and the webview draws the top bar's slot from those three.
 */
import { ActionStep, GitRunner } from "#git/runner";

/**
 * A `write` changes the repository or GitHub, and the slot names it while it runs. `background`
 * is a read: it moves the thin bar, and the slot names it only once it has run for a while.
 */
export type ActivityKind = "write" | "background";

export type ActivityEvent =
  | { type: "start"; id: number; title: string; kind: ActivityKind }
  | ({ type: "step"; id: number } & ActionStep)
  | { type: "end"; id: number; ok: boolean };

export class ActivityRegistry {
  private lastId = 0;

  constructor(
    private readonly git: GitRunner,
    private readonly emit: (event: ActivityEvent) => void
  ) {}

  /**
   * Run `work` as one operation, and return its value with the commands it ran.
   *
   * The end is reported whether `work` returns or throws, so no failure leaves an operation
   * running on screen.
   */
  async run<T>(
    title: string,
    kind: ActivityKind,
    work: () => Promise<T>
  ): Promise<{ value: T; commands: string[] }> {
    const id = ++this.lastId;
    this.emit({ type: "start", id, title, kind });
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
