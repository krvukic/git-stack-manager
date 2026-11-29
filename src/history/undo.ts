/**
 * `undo` restores the refs that a mutation moved.
 *
 * Every history edit in this extension ends the same way: branches (and possibly a detached
 * HEAD) move in one atomic `update-ref --stdin` batch. So the ref state just before that batch
 * holds everything needed to put the repository back. The rewritten commits stay reachable
 * from the reflog until git prunes them, so nothing has to be recreated.
 *
 * That makes undo a *ref* operation, not an inverse of each command. Reword, rebase, absorb,
 * and fold all restore the same way, and a command added later gets undo by recording a
 * checkpoint, with no code of its own.
 *
 * Undo has two deliberate limits:
 *
 *   - Undo never touches the working copy. A rebase that changed files leaves them changed.
 *     Restoring the refs is enough to recover the history, and silently reverting someone's
 *     edits to get there would be worse than the problem. The one exception is HEAD's
 *     *attachment*, which `symbolic-ref` restores by rewriting `.git/HEAD` without reading
 *     the index. The index does need one correction, which `unstageMutatedPaths` explains.
 *   - Checkpoints are held in memory, so they last for the session. Persisted checkpoints
 *     would allow an undo across an external `git rebase` that the extension never saw, where
 *     the recorded "before" no longer describes the repository.
 */
import { errorMessage } from "#core/values";
import { FIELD_SEPARATOR, GitError, GitRunner } from "#git/runner";
import { isRebaseInProgress } from "#history/rebase";

/** One ref's value at checkpoint time. A null sha means the ref did not exist. */
export type RefSnapshot = {
  refName: string;
  sha: string | null;
};

export type Checkpoint = {
  /** Action label, shown on the undo button: "Amend message", "Absorb"… */
  label: string;
  /** Ref values before the mutation, which undo restores. */
  refs: RefSnapshot[];
  /**
   * Ref values immediately after the mutation. Undo checks them first, so an edit made
   * outside the extension in the meantime aborts the restore and is not silently discarded.
   */
  expected: RefSnapshot[];
  /** Branch that HEAD pointed at, or null when HEAD was detached. */
  headBranch: string | null;
  /** HEAD's commit, used to restore a detached HEAD. */
  headSha: string;
};

/** How many checkpoints to keep, which is enough to undo a bad session. */
const HISTORY_LIMIT = 20;

export class UndoHistory {
  private readonly checkpoints: Checkpoint[] = [];

  constructor(private readonly git: GitRunner) {}

  /** The action that a call to `undo` would reverse, or null when no checkpoint exists. */
  nextLabel(): string | null {
    return this.checkpoints.at(-1)?.label ?? null;
  }

  /**
   * Record the current ref state before a mutation runs.
   *
   * Captures every local branch, not only the branches that a command expects to move. A
   * rebase moves refs that the caller did not list, and a checkpoint that misses one would
   * restore an inconsistent stack.
   */
  async capture(label: string): Promise<Checkpoint> {
    const refs = await this.readRefSnapshots();
    const headBranch = await this.git.tryRun([
      "symbolic-ref",
      "--short",
      "-q",
      "HEAD",
    ]);
    const headSha = (await this.git.tryRun(["rev-parse", "HEAD"])) ?? "";
    // `seal` fills in `expected` once the mutation has run.
    return {
      label,
      refs,
      expected: [],
      headBranch: headBranch || null,
      headSha,
    };
  }

  /**
   * Record where the mutation left the refs, and add the checkpoint to the undo stack.
   *
   * `seal` is separate from `capture` so that the staleness check works. Undo checks the
   * values from after the mutation, so it detects an external edit made in the meantime and
   * does not silently discard it.
   */
  async seal(checkpoint: Checkpoint): Promise<void> {
    checkpoint.expected = await this.readRefSnapshots();
    // A mutation that moved nothing leaves nothing to undo.
    if (sameRefs(checkpoint.refs, checkpoint.expected)) {
      return;
    }
    this.checkpoints.push(checkpoint);
    if (this.checkpoints.length > HISTORY_LIMIT) {
      this.checkpoints.shift();
    }
  }

  /** Restore the newest checkpoint. Returns the label of the undone action. */
  async undo(): Promise<string> {
    const checkpoint = this.checkpoints.pop();
    if (!checkpoint) {
      throw new GitError("Nothing to undo.", "undo");
    }

    // Refuse if any ref has moved since the mutation. A restore over an outside edit would
    // destroy work that this extension never saw.
    const current = await this.readBranches();
    const expectedBySha = new Map(
      checkpoint.expected.map(ref => [ref.refName, ref.sha])
    );
    const drifted = [...expectedBySha]
      .filter(([refName, sha]) => (current.get(refName) ?? null) !== sha)
      .map(([refName]) => refName.replace("refs/heads/", ""));
    if (drifted.length) {
      this.checkpoints.push(checkpoint);
      throw new GitError(
        `Cannot undo ${checkpoint.label}: ${drifted.join(", ")} changed outside this extension. ` +
          "Nothing was restored.",
        "undo"
      );
    }

    // The commit that the mutation produced, read while HEAD still points at it.
    // `unstageMutatedPaths` needs it to tell the mutation's own staging apart from staging
    // that the user did by hand.
    const mutatedHead = await this.git.tryRun(["rev-parse", "HEAD"]);

    const updates: string[] = [];
    const recorded = new Set<string>();

    for (const ref of checkpoint.refs) {
      recorded.add(ref.refName);
      const now = current.get(ref.refName);
      if (!ref.sha || now === ref.sha) {
        continue;
      }
      if (now === undefined) {
        // The mutation deleted this branch, so recreate it at its old value.
        updates.push(`create ${ref.refName}\0${ref.sha}\0`);
      } else {
        updates.push(`update ${ref.refName}\0${ref.sha}\0${now}\0`);
      }
    }
    // A branch that the mutation created did not exist at checkpoint time, so delete it.
    for (const [refName, sha] of current) {
      if (!recorded.has(refName)) {
        updates.push(`delete ${refName}\0${sha}\0`);
      }
    }

    if (updates.length) {
      try {
        await this.git.run(["update-ref", "--stdin", "-z"], {
          input: updates.join(""),
        });
      } catch (error: unknown) {
        // The batch is atomic, so nothing moved. Put the checkpoint back, so the user can
        // retry after they fix whatever changed in the repository.
        this.checkpoints.push(checkpoint);
        throw new GitError(
          `Could not undo ${checkpoint.label}: ${errorMessage(error)}. Nothing was restored.`,
          "undo"
        );
      }
    }
    await this.restoreHead(checkpoint);
    await this.unstageMutatedPaths(mutatedHead);
    return checkpoint.label;
  }

  /**
   * Drop index entries that match only the commit that undo just abandoned.
   *
   * Absorb ends with `git checkout HEAD -- <paths>`, so once the refs move back, the index
   * still holds the blob from the absorbed commit. Git then reports the file as staged, and
   * a `git commit` in a terminal would put the undone change straight back. That is the one
   * way a ref-only undo can lose work.
   *
   * The reset is path-limited, so it rewrites index entries and never the working copy. The
   * file returns to plain modified, which is the state that absorb found it in. A path that
   * the user staged themselves matches neither commit, so it keeps its staging. `commit`
   * deliberately preserves such a path, and undo must not discard it.
   *
   * @param mutatedHead HEAD's commit before the restore, or null when unreadable.
   */
  private async unstageMutatedPaths(mutatedHead: string | null): Promise<void> {
    if (!mutatedHead) {
      return;
    }
    // A reword reuses every tree, so the index already matches the restored commit. The
    // early return keeps the common undo to one extra read, and its command log to one extra
    // line.
    const stale = await this.stagedAgainst("HEAD");
    if (!stale.length) {
      return;
    }
    // A paused rebase stages the user's own conflict resolutions, and unstaging one would
    // throw away work that git cannot redo.
    if (await isRebaseInProgress(this.git)) {
      return;
    }
    const stagedByUser = new Set(await this.stagedAgainst(mutatedHead));
    const paths = stale.filter(path => !stagedByUser.has(path));
    if (paths.length) {
      await this.git.tryRun(["reset", "-q", "HEAD", "--", ...paths]);
    }
  }

  /** Paths whose index entry differs from `ref`. */
  private async stagedAgainst(ref: string): Promise<string[]> {
    const output = await this.git.tryRun([
      "diff-index",
      "--cached",
      "--name-only",
      "-z",
      ref,
    ]);
    return output ? output.split("\0").filter(Boolean) : [];
  }

  private async readRefSnapshots(): Promise<RefSnapshot[]> {
    const branches = await this.readBranches();
    return [...branches].map(([refName, sha]) => ({ refName, sha }));
  }

  private async readBranches(): Promise<Map<string, string>> {
    const output = await this.git.run([
      "for-each-ref",
      `--format=%(refname)${FIELD_SEPARATOR}%(objectname)`,
      "refs/heads",
    ]);
    return new Map(
      output
        .split("\n")
        .filter(Boolean)
        .map(line => {
          const [refName, sha] = line.split(FIELD_SEPARATOR);
          return [refName, sha] as [string, string];
        })
    );
  }

  /**
   * Put HEAD back where it was.
   *
   * `symbolic-ref` re-attaches HEAD to a branch without reading the index, so a dirty working
   * copy stays as it is. A *detached* HEAD needs the commit itself. `switch --detach` would
   * update files, so `restoreHead` uses `update-ref --no-deref`. That command is safe only
   * because HEAD was already detached: on an attached HEAD, `--no-deref` silently detaches
   * it.
   */
  private async restoreHead(checkpoint: Checkpoint): Promise<void> {
    if (checkpoint.headBranch) {
      const currentBranch = await this.git.tryRun([
        "symbolic-ref",
        "--short",
        "-q",
        "HEAD",
      ]);
      if (currentBranch !== checkpoint.headBranch) {
        await this.git.tryRun([
          "symbolic-ref",
          "HEAD",
          `refs/heads/${checkpoint.headBranch}`,
        ]);
      }
      return;
    }
    if (!checkpoint.headSha) {
      return;
    }
    // Re-detach by writing the sha into HEAD directly. `symbolic-ref --detach` does not exist,
    // and `checkout --detach` would update files. So point HEAD at the commit with
    // --no-deref, which is safe here only because the target state is detached.
    await this.git.tryRun([
      "update-ref",
      "--no-deref",
      "HEAD",
      checkpoint.headSha,
    ]);
  }
}

/** Whether two ref snapshots describe the same set of branch values. */
function sameRefs(before: RefSnapshot[], after: RefSnapshot[]): boolean {
  if (before.length !== after.length) {
    return false;
  }
  const beforeBySha = new Map(before.map(ref => [ref.refName, ref.sha]));
  return after.every(ref => beforeBySha.get(ref.refName) === ref.sha);
}
