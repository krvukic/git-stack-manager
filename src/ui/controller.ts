/**
 * Controller — one dispatcher for UI actions, shared by the VS Code extension
 * (webview messages) and the web server (HTTP endpoints).
 *
 * Actions live in a table rather than a switch so each one stays small enough to
 * read on its own, and so adding one cannot accidentally fall through into a
 * neighbour. Host-specific actions ("openFile", "openUrl") are handled by each host
 * before it reaches here.
 */
import { AsyncLocalStorage } from "async_hooks";
import { branchTips, Repository } from "#app/repository";
import { errorMessage, shortSha } from "#core/values";
import { GitError } from "#git/runner";
import { RawData } from "#git/snapshot";
import { RebaseDestination } from "#history/rebase";
import {
  ActionPayload,
  optionalString,
  readFlag,
  readLineSelections,
  readStringList,
  requireString,
  toActionPayload,
} from "#ui/actionPayload";
import { ActivityEvent, ActivityKind, ActivityRegistry } from "#ui/activity";
import { buildModel, RenderModel } from "#ui/renderModel";

export type ActionResult =
  | { ok: true; data?: unknown; activity?: number }
  | {
      ok: false;
      error: string;
      /**
       * The `git` or `gh` command whose failure `error` is the output of. Absent for a refusal
       * that the extension worded, where no command failed.
       */
      command?: string;
      activity?: number;
    };

/** One entry in the action table. */
type ActionHandler = (
  controller: Controller,
  payload: ActionPayload
) => Promise<ActionResult>;

/**
 * The reads that the Activity panel does not list, each with the title the top bar's slot
 * shows for one that runs long. Every other action names itself, through `Controller.logged`.
 */
const READ_TITLES: Record<string, string> = {
  model: "Read repository",
  files: "Read files",
  lineCounts: "Count lines",
  absorbPlan: "Plan absorb",
  commitDiff: "Read changes",
  workingCopyDiff: "Read changes",
  workingCopyFingerprints: "Check line choices",
  imagePreview: "Read image",
  splitPreview: "Read changes",
};

export class Controller {
  private readonly activity: ActivityRegistry;
  /**
   * The action being handled, so its reply can name the operation it ran. The webview files
   * the message it shows for the reply under that operation in the Activity panel.
   */
  private readonly handling = new AsyncLocalStorage<{ activity?: number }>();

  constructor(
    readonly repository: Repository,
    /** Hears each operation start, step, and end. `#ui/activity` says what for. */
    onActivity: (event: ActivityEvent) => void = () => {}
  ) {
    this.activity = new ActivityRegistry(repository.git, onActivity);
  }

  /** How many reads have started, which numbers each one. */
  private lastRead = 0;

  /**
   * Read the repository, with the read's place in the order they started.
   *
   * Numbered at the start, not at the end: a read that began before a write can finish after
   * it, and its number is what lets the webview drop the older picture. See
   * `RenderModel.sequence`.
   */
  async read(): Promise<{ snapshot: RawData; sequence: number }> {
    const sequence = ++this.lastRead;
    return { snapshot: await this.repository.read(), sequence };
  }

  /**
   * The render model. Pull request badges come from the cache only — fetching is
   * a separate action, so a ~1s `gh` round trip never delays a paint.
   */
  async model(): Promise<RenderModel> {
    const { snapshot, sequence } = await this.read();
    return this.buildFrom(snapshot, sequence);
  }

  buildFrom(snapshot: RawData, sequence: number): RenderModel {
    return {
      ...buildModel(
        snapshot,
        this.repository.pullRequests.cached(),
        this.repository.pullRequests.availabilityReason(),
        this.repository.undoHistory.nextLabel(),
        this.repository.pullRequests.refreshState()
      ),
      sequence,
    };
  }

  /**
   * Run `run` as an operation named `title`, which the Activity panel lists with the commands
   * it executes. A `write` unless the caller says that it only reads.
   *
   * Only the mutation's own commands are recorded, not the model rebuild that follows it, so
   * the entry reads like what a user would type by hand.
   */
  async logged<T>(
    title: string,
    run: () => Promise<T>,
    kind: ActivityKind = "write"
  ): Promise<{ value: T }> {
    return this.operate(title, kind, run, true);
  }

  private async operate<T>(
    title: string,
    kind: ActivityKind,
    run: () => Promise<T>,
    listed: boolean
  ): Promise<{ value: T }> {
    const handled = this.handling.getStore();
    const running = this.activity.run(title, kind, run, listed);
    // Named before it ends, so a reply to a failure carries the operation too.
    if (handled) {
      handled.activity ??= this.activity.newestId;
    }
    return running;
  }

  /**
   * Run a history edit as a listed operation with an undo checkpoint, then
   * return the fresh model alongside whatever the edit produced. Every mutating
   * action shares this shape.
   */
  async edit<T>(
    title: string,
    run: () => Promise<T>
  ): Promise<{ value: T; model: RenderModel }> {
    const { value } = await this.logged(title, () =>
      this.repository.undoable(title, run)
    );
    return { value, model: await this.model() };
  }

  async handle(action: string, rawPayload: unknown): Promise<ActionResult> {
    const handler = ACTIONS[action];
    if (!handler) {
      return { ok: false, error: `Unknown action: ${action}` };
    }
    const handled: { activity?: number } = {};
    try {
      const payload = toActionPayload(rawPayload);
      const title = READ_TITLES[action];
      const result = await this.handling.run(handled, () =>
        // An explicit Refresh names itself, as a write does.
        title === undefined ||
        (action === "model" && readFlag(payload, "refresh"))
          ? handler(this, payload)
          : this.operate(
              title,
              "background",
              () => handler(this, payload),
              false
            ).then(({ value }) => value)
      );
      return { ...result, ...handled };
    } catch (error: unknown) {
      return {
        ok: false,
        error: errorMessage(error),
        ...failedCommand(error),
        ...handled,
      };
    }
  }
}

/**
 * The command behind a failure, when one ran. A `GitError` also carries a plain label, such as
 * `pull`, for a refusal that this extension worded before any command ran.
 */
function failedCommand(error: unknown): { command?: string } {
  return error instanceof GitError && /^(git|gh) /.test(error.command)
    ? { command: error.command }
    : {};
}

/**
 * The action table. Reads come first, then history edits, then the `gh`
 * delegations — the same order the UI presents them.
 */
const ACTIONS: Record<string, ActionHandler> = {
  /**
   * Polling and the refresh signals also call this; only an explicit *Refresh* sets `refresh`,
   * so the Activity panel is not flooded by background reads. The entry's title repeats the
   * button's own label, so a reader can trace an entry back to what they pressed.
   */
  async model(controller, payload) {
    if (!readFlag(payload, "refresh")) {
      return { ok: true, data: await controller.model() };
    }
    const { value } = await controller.logged(
      "Refresh",
      () => controller.read(),
      "background"
    );
    return {
      ok: true,
      data: controller.buildFrom(value.snapshot, value.sequence),
    };
  },

  /**
   * Requested by the UI after first paint, and on demand from the toolbar.
   * `force` bypasses the cache age for a manual refresh.
   *
   * The snapshot is read first so the query can name the branches on screen. Those
   * are the only ones that can carry a badge, and scoping the query to them is what
   * keeps it inside GitHub's time budget.
   */
  async pullRequests(controller, payload) {
    const { snapshot, sequence } = await controller.read();
    // Listed without the read above, so the entry holds the `gh` calls and nothing else.
    await controller.logged(
      "Pull requests",
      () =>
        controller.repository.pullRequests.refresh(
          branchTips(snapshot),
          readFlag(payload, "force")
        ),
      "background"
    );
    return { ok: true, data: controller.buildFrom(snapshot, sequence) };
  },

  async files(controller, payload) {
    const files = await controller.repository.filesForCommit(
      requireString(payload, "sha")
    );
    return { ok: true, data: files };
  },

  /**
   * Asked for only while the Config drawer's *Lines changed* is on, and only for commits the
   * webview has no count for yet.
   */
  async lineCounts(controller, payload) {
    return {
      ok: true,
      data: await controller.repository.lineCounts(
        readStringList(payload, "shas")
      ),
    };
  },

  /** A dry run, so the placement can be inspected before anything is rewritten. */
  async absorbPlan(controller, payload) {
    const snapshot = await controller.repository.read();
    const plan = await controller.repository.planAbsorb(
      snapshot,
      optionalString(payload, "sha")
    );
    return {
      ok: true,
      data: { affected: plan.affected, outcomes: plan.outcomes },
    };
  },

  /**
   * Every change in a commit, for the changes overlay and the per-file diff. A read, so
   * no log entry and no undo checkpoint.
   */
  async commitDiff(controller, payload) {
    const diff = await controller.repository.diffForCommit(
      requireString(payload, "sha")
    );
    return { ok: true, data: diff };
  },

  /**
   * The same read for changes no commit holds: the working copy against HEAD, staged changes
   * included. `path` narrows it to one row of the working-copy list, since reading every
   * untracked file to show one of them is waste the commit reader never has to consider.
   */
  async workingCopyDiff(controller, payload) {
    const diff = await controller.repository.diffForWorkingCopy(
      optionalString(payload, "path")
    );
    return { ok: true, data: diff };
  },

  /**
   * The current fingerprint of each partly chosen file, which the webview compares with the one
   * its lines were chosen from after every refresh. A read, like the diff it is taken from.
   */
  async workingCopyFingerprints(controller, payload) {
    const fingerprints = await controller.repository.workingCopyFingerprints(
      readStringList(payload, "paths")
    );
    return { ok: true, data: fingerprints };
  },

  /**
   * Both versions of one image, which neither diff can carry. `sha` names the commit; without
   * one the subject is the working copy, where the right-hand side is the file on disk.
   *
   * Separate from the diff readers and asked for per file, because a commit that adds forty
   * icons would otherwise put forty base64 blobs into one reply the overlay needs before it
   * can draw a single line of text. The overlay asks only for the file a reader has scrolled
   * to, so a preview costs its own read and nothing else does.
   */
  async imagePreview(controller, payload) {
    const path = requireString(payload, "path");
    const oldPath = optionalString(payload, "oldPath");
    const sha = optionalString(payload, "sha");
    const preview = sha
      ? await controller.repository.imagePreview(sha, path, oldPath)
      : await controller.repository.workingCopyImagePreview(path, oldPath);
    return { ok: true, data: preview };
  },

  async splitPreview(controller, payload) {
    const preview = await controller.repository.previewSplit(
      requireString(payload, "sha")
    );
    return { ok: true, data: preview };
  },

  /**
   * Fast-forward the checked-out branch. Not wrapped in `edit`: an undo checkpoint
   * restores refs, and reversing a pull would put the branch back behind its remote —
   * which is a `git reset`, not an undo of anything the user did here.
   */
  async pull(controller) {
    const { value } = await controller.logged("Pull", () =>
      controller.repository.pull()
    );
    return {
      ok: true,
      data: { ...value, model: await controller.model() },
    };
  },

  async checkout(controller, payload) {
    const ref = requireString(payload, "ref");
    await controller.logged(`Goto ${ref}`, () =>
      controller.repository.checkout(ref, readFlag(payload, "detach"))
    );
    return { ok: true, data: await controller.model() };
  },

  /**
   * The trunk row's own Goto, which takes no payload: the row draws one ref, and the branch
   * that reaches it is the reader's answer rather than the click's. Not wrapped in `edit`,
   * for the reason Pull is not — the fast-forward only collects commits that already exist
   * upstream, and reversing it is a `git reset`.
   */
  async gotoTrunk(controller) {
    const { value } = await controller.logged("Goto trunk", () =>
      controller.repository.gotoTrunk()
    );
    return {
      ok: true,
      data: { ...value, model: await controller.model() },
    };
  },

  async amendMessage(controller, payload) {
    const sha = requireString(payload, "sha");
    const message = requireString(payload, "message");
    // Read once and hand the snapshot to the reword, so the rewrite does not walk
    // the history the render already covered.
    const snapshot = await controller.repository.read();
    const { value, model } = await controller.edit("Amend message", () =>
      controller.repository.reword(snapshot, sha, message)
    );
    return { ok: true, data: { newSha: value.newSha, model } };
  },

  async amendChanges(controller) {
    const { model } = await controller.edit("Amend working changes", () =>
      controller.repository.amendChangesIntoHead()
    );
    return { ok: true, data: model };
  },

  /**
   * `lines` names what was left out of each partly chosen file; absent, every path goes whole.
   * `branch` starts a branch for the commit, which trunk and a detached HEAD require.
   */
  async commit(controller, payload) {
    const paths = readStringList(payload, "paths");
    const message = requireString(payload, "message");
    const lines = readLineSelections(payload, "lines");
    const branch = optionalString(payload, "branch");
    const { value, model } = await controller.edit("Commit", () =>
      controller.repository.commit(paths, message, lines, branch)
    );
    return {
      ok: true,
      data: {
        newSha: value.newSha,
        committed: value.committed,
        branch: value.branch,
        model,
      },
    };
  },

  /**
   * Fold the selected changes into a commit that already exists. `sha` is optional
   * and defaults to HEAD, so the common case needs no argument; passing one deeper
   * in the stack rewrites its descendants.
   */
  async amendIntoCommit(controller, payload) {
    const paths = readStringList(payload, "paths");
    const target = optionalString(payload, "sha");
    const lines = readLineSelections(payload, "lines");
    const { value, model } = await controller.edit("Amend into commit", () =>
      controller.repository.amendInto(paths, target, lines)
    );
    return {
      ok: true,
      data: { newSha: value.newSha, committed: value.committed, model },
    };
  },

  /**
   * Throw working-copy changes away. Not wrapped in `edit`, and not because it is harmless:
   * undo restores refs, a discard moves none, and no checkpoint can bring back content that
   * only ever existed in the working tree. The UI confirms instead.
   */
  async discard(controller, payload) {
    const paths = readStringList(payload, "paths");
    const { value } = await controller.logged(discardTitle(paths), () =>
      controller.repository.discard(paths)
    );
    return {
      ok: true,
      data: { ...value, model: await controller.model() },
    };
  },

  async absorb(controller, payload) {
    const target = optionalString(payload, "sha");
    const { value, model } = await controller.edit("Absorb", () =>
      controller.repository.absorb(target)
    );
    return {
      ok: true,
      data: {
        outcomes: value.outcomes,
        appliedHunks: value.appliedHunks,
        skippedHunks: value.skippedHunks,
        model,
      },
    };
  },

  async fold(controller, payload) {
    const sha = requireString(payload, "sha");
    const { value, model } = await controller.edit(
      "Fold into commit below",
      () => controller.repository.fold(sha)
    );
    return { ok: true, data: { ...value, model } };
  },

  async split(controller, payload) {
    const sha = requireString(payload, "sha");
    const selected = readStringList(payload, "selected");
    const firstMessage = optionalString(payload, "firstMessage");
    const secondMessage = optionalString(payload, "secondMessage");
    const { value, model } = await controller.edit("Split commit", () =>
      controller.repository.split(sha, selected, firstMessage, secondMessage)
    );
    return { ok: true, data: { ...value, model } };
  },

  async rebase(controller, payload) {
    const sha = requireString(payload, "sha");
    const destination = parseDestination(payload);
    const title = rebaseTitle(destination);
    const { value, model } = await controller.edit(title, () =>
      controller.repository.rebase(sha, destination)
    );
    return { ok: true, data: { ...value, model } };
  },

  async deleteBranch(controller, payload) {
    const branch = requireString(payload, "branch");
    const { value, model } = await controller.edit(`Delete ${branch}`, () =>
      controller.repository.deleteBranch(branch)
    );
    return { ok: true, data: { ...value, model } };
  },

  async adoptRemoteStack(controller, payload) {
    const branch = requireString(payload, "branch");
    const { value, model } = await controller.edit(
      "Take GitHub's version",
      () => controller.repository.adoptRemoteStack(branch)
    );
    return { ok: true, data: { ...value, model } };
  },

  /**
   * Continue and abort are not undoable: git owns the in-progress rebase state,
   * and a checkpoint taken mid-rebase would describe a half-applied stack.
   */
  async rebaseContinue(controller) {
    const { value } = await controller.logged("Continue rebase", () =>
      controller.repository.continueRebase()
    );
    return {
      ok: true,
      data: { ...value, model: await controller.model() },
    };
  },

  async rebaseAbort(controller) {
    await controller.logged("Abort rebase", () =>
      controller.repository.abortRebase()
    );
    return { ok: true, data: await controller.model() };
  },

  async mergetool(controller, payload) {
    await controller.logged("Launch merge tool", () =>
      controller.repository.launchMergeTool(optionalString(payload, "path"))
    );
    return { ok: true, data: await controller.model() };
  },

  /**
   * Sent by the webview while the setting is on and the model lists a deletable merged branch.
   * Undoable, like any edit that moves refs: the deleted branch comes back at the commit it
   * held.
   */
  async deleteMergedBranches(controller, payload) {
    const branches = readStringList(payload, "branches");
    const { value, model } = await controller.edit(
      "Delete merged branches",
      () => controller.repository.deleteMergedBranches(branches)
    );
    return { ok: true, data: { ...value, model } };
  },

  async undo(controller) {
    const { value } = await controller.logged("Undo", () =>
      controller.repository.undo()
    );
    return {
      ok: true,
      data: { undone: value, model: await controller.model() },
    };
  },

  /**
   * Push a branch and reconcile its pull request with the commit message.
   *
   * Not undoable, like the `gh stack` actions below: the refs it moves are on the
   * server, and an undo that reversed the local side only would leave the two
   * disagreeing.
   */
  async submit(controller, payload) {
    const branch = requireString(payload, "branch");
    const { value } = await controller.logged(`Submit ${branch}`, () =>
      controller.repository.submit(branch, {
        draftByDefault: readFlag(payload, "draftByDefault"),
        besideClosed: readFlag(payload, "besideClosed"),
      })
    );
    // The push changes what the branch's sync badge should say, so the caller gets
    // a model read after it rather than the one from before.
    return {
      ok: true,
      data: { ...value, model: await controller.model() },
    };
  },

  /**
   * The commit panel's Draft toggle. It touches only the repository's git config, so nothing
   * reaches GitHub until Submit opens the pull request, and no history moves for Undo to
   * restore.
   */
  async setDraft(controller, payload) {
    const branch = requireString(payload, "branch");
    const draft = readFlag(payload, "draft");
    await controller.logged(
      `${draft ? "Draft" : "Ready for review"}: ${branch}`,
      () => controller.repository.setBranchDraft(branch, draft)
    );
    return { ok: true, data: await controller.model() };
  },

  /**
   * Submit every branch from the bottom of the stack up to `branch`, like `submit` per layer,
   * then link the stack's pull requests on GitHub.
   */
  async submitStack(controller, payload) {
    const branch = requireString(payload, "branch");
    const { value } = await controller.logged("Submit stack", async () => {
      const outcomes = await controller.repository.submitStack(branch, {
        draftByDefault: readFlag(payload, "draftByDefault"),
      });
      return {
        outcomes,
        link: await controller.repository.linkSubmittedStack(branch, outcomes),
      };
    });
    return {
      ok: true,
      data: { ...value, model: await controller.model() },
    };
  },

  /**
   * The two `gh stack` entries. Neither is undoable: both change GitHub alone, and no local ref
   * moves for Undo to restore.
   */
  async linkStack(controller, payload) {
    const branch = requireString(payload, "branch");
    const { value } = await controller.logged(`Link stack at ${branch}`, () =>
      controller.repository.linkStack(branch)
    );
    return {
      ok: true,
      data: { link: value, model: await controller.model() },
    };
  },

  async unstack(controller, payload) {
    const branch = requireString(payload, "branch");
    const { value } = await controller.logged(`Unstack ${branch}`, () =>
      controller.repository.unstack(branch)
    );
    return {
      ok: true,
      data: { stack: value, model: await controller.model() },
    };
  },
};

/**
 * Name the discarded path in the Activity panel when there is one, since that is what the reader
 * will want to recognise afterwards; a count carries a bulk discard, which no single path can.
 */
function discardTitle(paths: string[]): string {
  return paths.length === 1
    ? `Discard ${paths[0]}`
    : `Discard ${paths.length} changes`;
}

/**
 * The destinations the menu offers: trunk, the stack base, and a named commit, which is how a
 * rebase onto or from the checked-out commit arrives.
 */
function parseDestination(payload: ActionPayload): RebaseDestination {
  const destination = payload.destination;
  switch (destination) {
    case "trunk":
      return { kind: "trunk" };
    case "base":
      return { kind: "base" };
    case "commit":
      return { kind: "commit", sha: requireString(payload, "destinationSha") };
    default:
      throw new Error(`Unknown rebase destination: ${String(destination)}`);
  }
}

function rebaseTitle(destination: RebaseDestination): string {
  switch (destination.kind) {
    case "trunk":
      return "Rebase onto trunk";
    case "base":
      return "Rebase onto stack base";
    case "commit":
      return `Rebase onto ${shortSha(destination.sha)}`;
  }
}
