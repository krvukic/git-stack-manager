/**
 * One dispatcher for UI actions, shared by the VS Code extension (webview messages) and the
 * web server (HTTP endpoints).
 *
 * The actions are in a table and not in a `switch`. So each action stays small enough to read
 * on its own, and a new action cannot fall through into its neighbour. Each host handles its
 * own actions ("openFile", "openUrl") before a message reaches this dispatcher.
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
       * The `git` or `gh` command that failed, with `error` as its output. Absent for a
       * refusal that the extension worded, because no command failed.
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
 * The reads that the Activity panel does not list. Each has the title that the top bar's slot
 * shows when the read runs long. Every other action passes its own title to
 * `Controller.logged`.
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
   * The action being handled, so that its reply can name the operation that it ran. The
   * webview puts the message that it shows for the reply under that operation in the Activity
   * panel.
   */
  private readonly handling = new AsyncLocalStorage<{ activity?: number }>();

  constructor(
    readonly repository: Repository,
    /** Called when an operation starts, steps, and ends. `#ui/activity` says what for. */
    onActivity: (event: ActivityEvent) => void = () => {}
  ) {
    this.activity = new ActivityRegistry(repository.git, onActivity);
  }

  /** How many reads have started. Each read takes the next number. */
  private lastRead = 0;

  /**
   * Read the repository, and return the read's place in the order in which the reads started.
   *
   * The read is numbered at its start, not at its end. A read that began before a write can
   * finish after the write, and the number lets the webview drop the older model.
   * `RenderModel.sequence` describes the rule.
   */
  async read(): Promise<{ snapshot: RawData; sequence: number }> {
    const sequence = ++this.lastRead;
    return { snapshot: await this.repository.read(), sequence };
  }

  /**
   * The render model. Pull request badges come from the cache only. The fetch is a separate
   * action, so a ~1s `gh` round trip never delays a paint.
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
   * it executes. The operation is a `write` unless the caller says that it only reads.
   *
   * Records only the commands of the mutation itself, and not the model rebuild that follows.
   * So the entry lists what a user would type by hand.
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
    // The reply takes the operation's id before the operation ends, so a failure carries it too.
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
        // An explicit Refresh passes its own title, as a write does.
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
 * The command that failed, when one ran. A `GitError` can also carry a plain label, such as
 * `pull`, for a refusal that this extension worded before any command ran.
 */
function failedCommand(error: unknown): { command?: string } {
  return error instanceof GitError && /^(git|gh) /.test(error.command)
    ? { command: error.command }
    : {};
}

/**
 * The action table. Reads come first, then history edits, then the `gh` delegations, which
 * is the order in which the UI presents them.
 */
const ACTIONS: Record<string, ActionHandler> = {
  /**
   * Polling and the refresh signals also call this action. Only an explicit *Refresh* sets
   * `refresh`, so background reads do not fill the Activity panel. The entry's title repeats
   * the button's label, so a reader can match an entry to the button that they pressed.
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
   * Reads the snapshot first, so that the query can name the branches on screen. Only those
   * branches can carry a badge, and a query limited to them stays inside GitHub's time budget.
   */
  async pullRequests(controller, payload) {
    const { snapshot, sequence } = await controller.read();
    // The listed operation excludes the read above, so the entry holds only the `gh` calls.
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
   * Asked for only while the Config drawer's *Lines changed* is on, and only for commits that
   * the webview has no count for yet.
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
   * Every change in a commit, for the changes overlay and the per-file diff. A read, so it
   * gets no entry in the Activity panel and no undo checkpoint.
   */
  async commitDiff(controller, payload) {
    const diff = await controller.repository.diffForCommit(
      requireString(payload, "sha")
    );
    return { ok: true, data: diff };
  },

  /**
   * The same read for changes that no commit holds: the working copy against HEAD, with
   * staged changes included. `path` narrows the read to one row of the working-copy list.
   * Reading every untracked file to show one of them would be waste, and the commit reader has
   * no such cost.
   */
  async workingCopyDiff(controller, payload) {
    const diff = await controller.repository.diffForWorkingCopy(
      optionalString(payload, "path")
    );
    return { ok: true, data: diff };
  },

  /**
   * The current fingerprint of each partly chosen file. After every refresh, the webview
   * compares it with the fingerprint that the lines were chosen from. A read, like the diff
   * that the fingerprint comes from.
   */
  async workingCopyFingerprints(controller, payload) {
    const fingerprints = await controller.repository.workingCopyFingerprints(
      readStringList(payload, "paths")
    );
    return { ok: true, data: fingerprints };
  },

  /**
   * Both versions of one image, which neither diff can carry. `sha` names the commit. Without
   * a `sha`, the image comes from the working copy, and the right-hand side is the file on
   * disk.
   *
   * Separate from the diff readers, and asked for per file. Otherwise a commit that adds forty
   * icons would put forty base64 blobs into one reply, and the overlay needs that reply before
   * it can draw a single line of text. The overlay asks only for the file that a reader has
   * scrolled to, so only that preview costs a read.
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
   * Fast-forward the checked-out branch. Not wrapped in `edit`. An undo checkpoint restores
   * refs, so reversing a pull would put the branch back behind its remote. That is a
   * `git reset`, not an undo of something that the user did here.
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
   * The trunk row's own Goto, which takes no payload. The row draws one ref, and the host's
   * read of the repository finds the branch that reaches it, not the click. Not wrapped in
   * `edit`, for the reason that `pull` gives: the fast-forward only collects commits that
   * already exist upstream, and reversing it is a `git reset`.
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
    // Reads once and passes the snapshot to the reword, so the rewrite does not walk the
    // history again.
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
   * `lines` names the lines left out of each partly chosen file. Without `lines`, every path
   * is committed whole. `branch` starts a branch for the commit, which a commit on trunk or on
   * a detached HEAD requires.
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
   * Fold the selected changes into a commit that already exists. `sha` is optional and
   * defaults to HEAD, so the common case needs no argument. A `sha` deeper in the stack also
   * rewrites that commit's descendants.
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
   * Throw working-copy changes away. Not wrapped in `edit`, although a discard is not
   * harmless. Undo restores refs, a discard moves no ref, and no checkpoint can bring back
   * content that existed only in the working tree. The UI asks for confirmation instead.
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
   * Undoable, like any edit that moves refs: the deleted branch comes back at the commit that
   * it pointed to.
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
   * Push a branch and make its pull request match the commit message.
   *
   * Not undoable, like the `gh stack` actions `linkStack` and `unstack`. The refs that it
   * moves are on the server, and an undo that reversed only the local side would leave the
   * local and remote refs different.
   */
  async submit(controller, payload) {
    const branch = requireString(payload, "branch");
    const { value } = await controller.logged(`Submit ${branch}`, () =>
      controller.repository.submit(branch, {
        draftByDefault: readFlag(payload, "draftByDefault"),
        besideClosed: readFlag(payload, "besideClosed"),
      })
    );
    // The push changes what the branch's sync badge shows, so the caller gets a model that
    // was read after the push.
    return {
      ok: true,
      data: { ...value, model: await controller.model() },
    };
  },

  /**
   * The commit panel's Draft toggle. It changes only the repository's git config. So nothing
   * reaches GitHub until Submit opens the pull request, and Undo has no history to restore.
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
   * The two `gh stack` entries. Neither is undoable: both change only GitHub, so no local ref
   * moves and Undo has nothing to restore.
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
 * Name the discarded path in the Activity panel when the discard has one path, because the
 * reader will look for that name afterwards. A discard of several paths gets a count, because
 * no single path describes it.
 */
function discardTitle(paths: string[]): string {
  return paths.length === 1
    ? `Discard ${paths[0]}`
    : `Discard ${paths.length} changes`;
}

/**
 * The destinations that the menu offers: trunk, the stack base, and a named commit. A rebase
 * onto or from the checked-out commit arrives as a named commit.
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
