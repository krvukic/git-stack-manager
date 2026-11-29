/**
 * The operations that the UI can perform on one working copy.
 *
 * `Repository` is pure Node with no `vscode` imports, so the extension and the web server
 * share it.
 */
import {
  imageMediaType,
  ImagePreview,
  PREVIEW_BYTE_LIMIT,
  toDataUri,
} from "#core/media";
import { errorMessage } from "#core/values";
import { writeBranchDraft } from "#git/branchDraft";
import { CommitDiff, readCommitDiff, readWorkingCopyDiff } from "#git/diff";
import { fullShas, LineCount, readLineCounts } from "#git/lineCounts";
import { inspectReplacement } from "#git/lostCommits";
import { readRawData } from "#git/reader";
import { GitError, GitRunner } from "#git/runner";
import { FileChange, RawData, RemoteDivergence } from "#git/snapshot";
import {
  BranchTip,
  PullRequestService,
  PullRequestStatus,
} from "#github/pullRequests";
import {
  planStackLink,
  runStackLink,
  StackLinkPlan,
  unstack,
} from "#github/stackLink";
import {
  stackChain,
  submitBranch,
  SubmitOptions,
  SubmitOutcome,
  SubmitRefusal,
  submitStack,
  syncPullRequestMessage,
  trunkRefsOf,
} from "#github/submit";
import {
  AbsorbPlan,
  AbsorbResult,
  applyAbsorb,
  planAbsorb,
} from "#history/absorb";
import { AdoptOutcome, adoptRemoteStack } from "#history/adoptRemote";
import {
  amendPathsInto,
  AmendResult,
  commitPaths,
  CommitResult,
} from "#history/commit";
import { BranchDeletion, deleteBranch } from "#history/deleteBranch";
import { discardPaths, DiscardResult } from "#history/discard";
import { foldIntoParent, FoldResult } from "#history/fold";
import {
  describeWorkingFiles,
  LineSelection,
  WorkingFileDiff,
} from "#history/partialSelection";
import { deleteMergedBranches, MergedDeletion } from "#history/pruneMerged";
import {
  abortRebase,
  continueRebase,
  launchMergeTool,
  planRebase,
  RebaseDestination,
  RebaseOutcome,
  resolveDestination,
  runRebase,
} from "#history/rebase";
import { rewordCommit, RewordResult } from "#history/rewrite";
import {
  previewSplit,
  splitCommit,
  SplitPreview,
  SplitResult,
} from "#history/split";
import { UndoHistory } from "#history/undo";

export type PullOutcome = {
  branch: string;
  upstream: string;
  /** How many commits the fast-forward brought in, or zero when the branch was current. */
  commits: number;
};

export type GotoTrunkOutcome = {
  /** The local branch that was checked out. HEAD is on it afterwards. */
  branch: string;
  trunkRef: string;
  /** How many commits the branch moved forward to reach the ref, or zero when it was there. */
  advanced: number;
};

/**
 * Name the files that a refusal is about, up to two, then count the rest.
 *
 * A refusal that names no file sends the reader to `git status` to find it, and a refusal
 * that names all forty fills the message box. Two names and a count fit in both cases.
 */
function describeFiles(files: FileChange[]): string {
  const named = files.slice(0, 2).map(file => file.path);
  const rest = files.length - named.length;
  return rest ? `${named.join(", ")} and ${rest} more` : named.join(", ");
}

/**
 * Two sides of one image as `data:` URIs, from whichever bytes the caller found.
 *
 * Refuses instead of returning an empty preview, because the reader needs the reason: either
 * no code here draws the format, or the bytes are too large to send inline. The overlay prints
 * the refusal in place of the picture. A missing side is not a refusal, and travels as null.
 * An addition has no before, and a deletion has no after.
 *
 * The commit reader and the working-copy reader share this function. They differ only in
 * where the bytes come from.
 */
function buildImagePreview(
  path: string,
  before: Buffer | null,
  after: Buffer | null
): ImagePreview {
  const mediaType = imageMediaType(path);
  if (!mediaType) {
    throw new GitError(
      `No preview for ${path} — open it in an editor instead.`,
      "preview"
    );
  }
  const oversized = [before, after].find(
    blob => blob !== null && blob.length > PREVIEW_BYTE_LIMIT
  );
  if (oversized) {
    throw new GitError(
      `${path} is ${Math.round(oversized.length / 1024)} KB — too large to preview. Open it in an editor instead.`,
      "preview"
    );
  }
  return {
    mediaType,
    before: before && {
      dataUri: toDataUri(mediaType, before),
      bytes: before.length,
    },
    after: after && {
      dataUri: toDataUri(mediaType, after),
      bytes: after.length,
    },
  };
}

/** What a link did, for the message that reports it. */
export type StackLinkOutcome = Pick<
  StackLinkPlan,
  "kind" | "pullRequests" | "stack"
>;

/**
 * Every local branch in the snapshot, with the commit it is on.
 *
 * Includes a branch with no upstream on purpose. Sapling and `gh stack` push under a
 * server-side name that differs from the local one. So a branch that was never pushed under
 * its local name can still have a pull request, and the sha finds it.
 */
export function branchTips(snapshot: RawData): BranchTip[] {
  return snapshot.commits.flatMap(commit =>
    commit.branches.map(name => ({ name, sha: commit.sha }))
  );
}

/**
 * The step of the pull request fetch. It uses the same words as the title of the operation
 * that only fetches. So the slot prints the words once for that operation, and as the step
 * inside any other operation.
 */
const PULL_REQUEST_STEP = "Pull requests";

export class Repository {
  readonly git: GitRunner;
  readonly pullRequests: PullRequestService;
  readonly undoHistory: UndoHistory;
  /**
   * Every commit counted so far. Never invalidated, because a sha names its content: a rewrite
   * makes a new commit under a new sha and leaves the old entry correct.
   */
  private readonly lineCountsBySha = new Map<string, LineCount>();
  /**
   * The result of `readDivergences` for each pair of local and remote commit, keyed with the
   * trunk commit that it was read against. Never invalidated, for the reason that
   * `lineCountsBySha` gives: the three shas name everything that the result depends on.
   */
  private readonly divergenceByCommits = new Map<string, RemoteDivergence>();

  constructor(
    cwd: string,
    private readonly trunkOverride?: string
  ) {
    this.git = new GitRunner(cwd);
    this.pullRequests = new PullRequestService(
      cwd,
      // Records each attempt's command, duration, and outcome among the commands of the
      // operation that asked for the fetch. The Activity panel lists them there.
      line => this.git.record(line),
      // Reports how many branches have answered so far, as a step of that operation.
      (done, total) => this.git.step(PULL_REQUEST_STEP, { done, total })
    );
    this.undoHistory = new UndoHistory(this.git);
  }

  /**
   * Run a history edit with an undo checkpoint around it. The checkpoint is
   * dropped when the edit throws, so the undo stack only ever offers to reverse
   * changes that actually landed.
   */
  async undoable<T>(label: string, run: () => Promise<T>): Promise<T> {
    const checkpoint = await this.undoHistory.capture(label);
    const value = await run();
    // Sealed only on success, and only when refs actually moved, so Undo never
    // offers to reverse a failed or no-op action.
    await this.undoHistory.seal(checkpoint);
    return value;
  }

  async read(): Promise<RawData> {
    const snapshot = await readRawData(this.git, this.trunkOverride);
    return { ...snapshot, divergences: await this.readDivergences(snapshot) };
  }

  /**
   * What each branch that is both ahead of and behind its remote would replace on that remote.
   *
   * The counts cannot tell a rebase from GitHub's restack or from a teammate's push, but
   * `inspectReplacement` can. An inspection costs a few git processes per branch, so each
   * result is cached: a restack is inspected once, not once per file save.
   */
  private async readDivergences(
    snapshot: RawData
  ): Promise<Map<string, RemoteDivergence>> {
    const divergences = new Map<string, RemoteDivergence>();
    const trunkRefs = trunkRefsOf(snapshot);
    const inspect = async (branch: string, sha: string, remoteSha: string) => {
      const key = `${sha} ${remoteSha} ${snapshot.trunkTip?.sha ?? ""}`;
      let divergence = this.divergenceByCommits.get(key);
      if (!divergence) {
        const { lost, copies } = await inspectReplacement(this.git, {
          kept: `refs/heads/${branch}`,
          dropped: remoteSha,
          trunkRefs,
        });
        divergence = lost.length
          ? "foreign"
          : copies.length
            ? "copies"
            : "held";
        this.divergenceByCommits.set(key, divergence);
      }
      divergences.set(branch, divergence);
    };
    // A branch whose inspection fails gets no entry. Its status then reads as a local change,
    // which is what the counts alone report.
    await Promise.allSettled(
      snapshot.commits.flatMap(commit =>
        commit.branchSyncs.flatMap(sync => {
          const remoteSha =
            sync.upstream && snapshot.upstreamTips.get(sync.upstream);
          return sync.ahead && sync.behind && remoteSha
            ? [inspect(sync.name, commit.sha, remoteSha)]
            : [];
        })
      )
    );
    return divergences;
  }

  /**
   * Lines added and removed by each of `shas`, counting only the commits not counted before.
   *
   * So a tree that is drawn again with the same commits runs no git command, and one new
   * commit costs a diff of that commit alone.
   */
  async lineCounts(shas: string[]): Promise<Record<string, LineCount>> {
    const wanted = fullShas(shas);
    const uncounted = wanted.filter(sha => !this.lineCountsBySha.has(sha));
    for (const [sha, count] of await readLineCounts(this.git, uncounted)) {
      this.lineCountsBySha.set(sha, count);
    }
    const counts: Record<string, LineCount> = {};
    for (const sha of wanted) {
      const count = this.lineCountsBySha.get(sha);
      if (count) {
        counts[sha] = count;
      }
    }
    return counts;
  }

  async filesForCommit(sha: string): Promise<FileChange[]> {
    const output = await this.git.run([
      "show",
      "--name-status",
      "--format=",
      "-z",
      sha,
    ]);
    const parts = output.split("\0").filter(Boolean);
    const files: FileChange[] = [];
    for (let index = 0; index < parts.length; index++) {
      const status = parts[index] ?? "";
      const letter = status[0] ?? "";
      // A rename or copy carries a similarity score and two paths.
      if (/^[RC]\d*$/.test(status)) {
        const oldPath = parts[++index] ?? "";
        files.push({ status: letter, oldPath, path: parts[++index] ?? "" });
      } else {
        files.push({ status: letter, path: parts[++index] ?? "" });
      }
    }
    return files;
  }

  async showFile(sha: string, path: string): Promise<string> {
    return this.git.run(["show", `${sha}:${path}`]);
  }

  /**
   * A file's bytes at a ref, or null when that ref has no such file.
   *
   * Returns bytes and not the decoded string that `showFile` returns, because UTF-8 decoding
   * corrupts an image: it puts a replacement character wherever the bytes are not valid text.
   * A missing file is a normal result. The caller can ask for both sides of a diff without
   * first working out which side an addition or a deletion lacks.
   */
  showFileBytes(ref: string, path: string): Promise<Buffer | null> {
    return this.git.tryRunBinary(["show", `${ref}:${path}`]);
  }

  /**
   * Both versions of an image in a commit, as `data:` URIs the viewer can draw.
   *
   * Reads the `before` of a rename under the old path. The file did not exist under the new
   * path yet, so a read there would find nothing and the preview would show a moved image as
   * an addition. `buildImagePreview` owns the two refusals.
   */
  async imagePreview(
    sha: string,
    path: string,
    oldPath?: string
  ): Promise<ImagePreview> {
    const [before, after] = await Promise.all([
      this.showFileBytes(`${sha}^`, oldPath ?? path),
      this.showFileBytes(sha, path),
    ]);
    return buildImagePreview(path, before, after);
  }

  /**
   * Both versions of an image whose change is not committed: the version in HEAD on the left,
   * and the bytes on disk on the right.
   *
   * Differs from `imagePreview` only in reading the right-hand side from the working tree,
   * because an uncommitted change has no blob that `git show` can name. Either side can be
   * absent: an untracked image has no version in HEAD, and a deleted image has no file.
   */
  async workingCopyImagePreview(
    path: string,
    oldPath?: string
  ): Promise<ImagePreview> {
    const [before, after] = await Promise.all([
      this.showFileBytes("HEAD", oldPath ?? path),
      this.git.readWorktreeFile(path),
    ]);
    return buildImagePreview(path, before, after);
  }

  /**
   * Every change in a commit, as parsed hunks.
   *
   * One read serves both the changes overlay for a whole commit and the diff of one file, so
   * the read takes no path. The overlay needs all files, and a call per file would spawn a
   * process each.
   */
  diffForCommit(sha: string): Promise<CommitDiff> {
    return readCommitDiff(this.git, sha);
  }

  /**
   * Every uncommitted change, as parsed hunks, or the changes of one file when `path` names it.
   *
   * Takes a path where `diffForCommit` takes none, because the costs differ. A commit costs one
   * `git show` however many files it holds, but each untracked file here costs a read of its
   * own.
   */
  async diffForWorkingCopy(
    path?: string
  ): Promise<{ files: WorkingFileDiff[] }> {
    const diff = await readWorkingCopyDiff(this.git, path ? [path] : []);
    return { files: describeWorkingFiles(diff.files) };
  }

  /**
   * The current fingerprint of each path whose lines can be chosen, so the webview can drop a
   * line selection once its file changes on disk. A path that is missing from the result no
   * longer has a diff whose lines can be chosen.
   *
   * Reads only the paths asked about, which are the few with lines left out. So the poll that
   * asks costs a diff of those files and not of the whole working copy.
   */
  async workingCopyFingerprints(
    paths: string[]
  ): Promise<Record<string, string>> {
    if (!paths.length) {
      return {};
    }
    const diff = await readWorkingCopyDiff(this.git, paths);
    const fingerprints: Record<string, string> = {};
    for (const file of describeWorkingFiles(diff.files)) {
      if (!file.wholeFileReason) {
        fingerprints[file.path] = file.fingerprint;
      }
    }
    return fingerprints;
  }

  async checkout(ref: string, detach = false): Promise<void> {
    await this.git.run(detach ? ["switch", "--detach", ref] : ["switch", ref]);
  }

  /**
   * Check out the commit that the trunk row draws, which takes two commands and not one
   * checkout.
   *
   * The row draws a remote ref, and `git switch origin/main` detaches HEAD, so only the local
   * branch that tracks the ref can be checked out. A checkout of that branch alone can miss
   * the row's commit. A repository that was fetched but never pulled has `main` a few commits
   * below `origin/main`, so Goto on the `origin/main` row landed three rows down and put "You
   * are here" on a commit that the row never named. The fast-forward moves the branch to the
   * commit that the row draws.
   *
   * Only a branch that is behind and not ahead moves. A branch with commits of its own already
   * has a row of its own to Goto, and `--ff-only` would refuse there anyway. A branch whose
   * upstream is gone has no ref to fast-forward to. Neither case needs a message, because the
   * row offered only the checkout.
   *
   * This method reads the snapshot again and does not take it from the click. The ref to
   * fast-forward onto determines where HEAD ends up, and the webview's copy can be one poll
   * old.
   */
  async gotoTrunk(): Promise<GotoTrunkOutcome> {
    const snapshot = await this.read();
    const branch = snapshot.trunkBranch;
    if (!branch || !snapshot.trunkRef) {
      throw new GitError(
        "No local branch reaches trunk, so Goto has no branch to check out. Create one from the remote ref first.",
        "goto trunk"
      );
    }
    await this.git.run(["switch", branch]);
    const sync = snapshot.trunkBranchSync;
    const behind = sync && !sync.gone && !sync.ahead ? sync.behind : 0;
    if (behind) {
      await this.git.run(["merge", "--ff-only", snapshot.trunkRef]);
    }
    return { branch, trunkRef: snapshot.trunkRef, advanced: behind };
  }

  /**
   * Fast-forward the checked-out branch to its upstream.
   *
   * Runs `--ff-only`, never a merge or a rebase. The button collects work that already
   * happened elsewhere, and a merge commit or a silent rebase of local commits is a history
   * change that the user did not ask for. Pull refuses a branch that has diverged, and changes
   * nothing. The message says to rebase, which the tree already does for every branch in the
   * stack.
   *
   * This method checks the refusals itself, so that they read as sentences about the
   * repository and not as porcelain hints. Git also reports the dirty-tree case late, after
   * it has worked out that it would need to overwrite a file.
   *
   * Pull refuses only for *tracked* changes. A single untracked file used to block the button.
   * One scratch note in the working copy kept a branch 42 commits behind, with a message about
   * overwriting changes that git would never have touched. An untracked file blocks a
   * fast-forward only when an incoming commit adds that same path, and `merge --ff-only`
   * reports that case itself and names the file.
   */
  async pull(): Promise<PullOutcome> {
    const snapshot = await this.read();
    if (!snapshot.headBranch) {
      throw new GitError(
        "HEAD is detached, so Pull has no branch to fast-forward. Goto a branch first.",
        "pull"
      );
    }
    const sync = snapshot.commits
      .flatMap(commit => commit.branchSyncs)
      .find(candidate => candidate.name === snapshot.headBranch);
    // A branch whose tip is trunk has no local commits, so `snapshot.commits` never lists it.
    // Its upstream still has to be checked, so this reads the ref.
    const upstream =
      sync?.upstream ??
      (await this.git.tryRun([
        "rev-parse",
        "--abbrev-ref",
        `${snapshot.headBranch}@{upstream}`,
      ]));
    if (!upstream) {
      throw new GitError(
        `"${snapshot.headBranch}" tracks no remote branch, so Pull has nothing to fetch. Submit it first.`,
        "pull"
      );
    }
    const dirty = snapshot.uncommitted.filter(file => file.status !== "?");
    if (dirty.length) {
      throw new GitError(
        `Commit, amend, or absorb your changes before pulling — a fast-forward would overwrite them (${describeFiles(dirty)}).`,
        "pull"
      );
    }

    // `split` on a non-empty string always returns a first field, so the fallback is
    // unreachable. It replaces a check that the compiler cannot derive.
    const remote = upstream.split("/")[0] ?? upstream;
    await this.git.run(["fetch", remote]);
    // Reads the counts after the fetch. Before the fetch, "behind" is what the last fetch
    // left, and an up-to-date branch would look as if it had commits to pull.
    const counts = await this.git.tryRun([
      "rev-list",
      "--left-right",
      "--count",
      `${snapshot.headBranch}...${upstream}`,
    ]);
    const [ahead, behind] = (counts ?? "0\t0")
      .split(/\s+/)
      .map(value => parseInt(value, 10) || 0);
    if (ahead && behind) {
      throw new GitError(
        `"${snapshot.headBranch}" and ${upstream} have both moved (${ahead} local, ${behind} remote), so it cannot fast-forward. Rebase it onto trunk from its commit's right-click menu instead, which moves the whole stack.`,
        "pull"
      );
    }
    if (!behind) {
      return { branch: snapshot.headBranch, upstream, commits: 0 };
    }
    await this.git.run(["merge", "--ff-only", upstream]);
    return { branch: snapshot.headBranch, upstream, commits: behind };
  }

  /**
   * Rewrite a commit's message without touching the working tree. Reuses the snapshot that
   * the caller already read instead of walking history again.
   */
  reword(
    snapshot: RawData,
    sha: string,
    message: string
  ): Promise<RewordResult> {
    return rewordCommit(this.git, snapshot, sha, message);
  }

  /** Fold every working-copy change into HEAD, keeping its message. */
  async amendChangesIntoHead(): Promise<void> {
    await this.git.run(["add", "-A"]);
    await this.git.run(["commit", "--amend", "--no-edit"]);
  }

  /**
   * Commit the selected working-copy paths as a new commit on top of HEAD. `lines` names the
   * lines left out of the partly chosen files, which stay uncommitted.
   *
   * `branch` starts a branch at HEAD to carry the commit. `createBranch.commitBranchRefusal`
   * owns the rule for when one is required.
   */
  async commit(
    paths: string[],
    message: string,
    lines: LineSelection[] = [],
    branch?: string
  ): Promise<CommitResult> {
    return commitPaths(this.git, await this.read(), {
      paths,
      lines,
      message,
      ...(branch === undefined ? {} : { branch }),
    });
  }

  /**
   * Fold the selected paths into an existing commit, keeping its message.
   *
   * `targetSha` defaults to HEAD. A commit deeper in the stack is rewritten, and its
   * descendants get new parents. So this method reads a fresh snapshot: the rewrite needs the
   * current sha of every commit above the target.
   */
  async amendInto(
    paths: string[],
    targetSha?: string,
    lines: LineSelection[] = []
  ): Promise<AmendResult> {
    return amendPathsInto(this.git, await this.read(), {
      paths,
      lines,
      ...(targetSha === undefined ? {} : { targetSha }),
    });
  }

  /**
   * Throw the selected paths' changes away, keeping every other change.
   *
   * Reads a fresh snapshot, because the refusals are checked against it and the panel's copy
   * can be five seconds old on the browser host. A rename needs the fresh one most: the pair of
   * paths comes from the snapshot, and a stale snapshot would restore the wrong path of the
   * pair.
   */
  async discard(paths: string[]): Promise<DiscardResult> {
    return discardPaths(this.git, await this.read(), paths);
  }

  /**
   * Fetch the remote holding trunk and return a snapshot taken afterwards, so
   * a rebase lands on current upstream work. A local trunk needs no fetch, and
   * then the snapshot passed in is already current.
   */
  private async fetchTrunk(snapshot: RawData): Promise<RawData> {
    if (!snapshot.trunkRef?.includes("/")) {
      return snapshot;
    }
    const remote = snapshot.trunkRef.split("/")[0] ?? snapshot.trunkRef;
    this.git.step("fetch");
    await this.git.run(["fetch", remote]);
    return this.read();
  }

  /**
   * Move `sha` and its descendants onto `destination`.
   *
   * Returns `conflict: true` with git's rebase state intact when a step stops,
   * so the caller can offer resolve / continue / abort.
   */
  async rebase(
    sha: string,
    destination: RebaseDestination
  ): Promise<RebaseOutcome> {
    let snapshot = await this.read();
    // Only a rebase onto trunk needs a fetch first. The other destinations are commits that
    // this snapshot already holds.
    if (destination.kind === "trunk") {
      snapshot = await this.fetchTrunk(snapshot);
    }
    const destinationSha = resolveDestination(snapshot, sha, destination);
    const plan = planRebase(snapshot, sha, destinationSha);
    return runRebase(this.git, snapshot, plan);
  }

  /**
   * Move every branch of the stack that holds `branch` onto the commit that its remote has.
   *
   * The branches come from the graph, through `stackChain`: the stack is whatever the tree draws
   * as one line through `branch`.
   */
  async adoptRemoteStack(branch: string): Promise<AdoptOutcome> {
    const snapshot = await this.read();
    const branches = stackChain(snapshot, branch);
    // Only the files of the checked-out layer change on disk, so only that layer can collide
    // with an uncommitted edit. An untracked file never blocks the move, because nothing here
    // writes a path that git does not track.
    const dirty = snapshot.uncommitted.filter(file => file.status !== "?");
    if (
      dirty.length &&
      snapshot.headBranch &&
      branches.includes(snapshot.headBranch)
    ) {
      throw new GitError(
        `Commit, amend, or stash your changes before moving the stack, because ${snapshot.headBranch} is checked out and its files move with it (${describeFiles(dirty)}).`,
        "adopt remote"
      );
    }
    return adoptRemoteStack(
      this.git,
      branches,
      trunkRefsOf(snapshot),
      snapshot.headBranch
    );
  }

  /**
   * Push one branch and make its pull request match the commit message.
   *
   * Reads a fresh snapshot and takes none from the caller. The base branch comes from the
   * current shape of the stack, and a submit straight after an amend or a rebase would
   * otherwise compute the base from the shas before the rewrite.
   */
  async submit(
    branch: string,
    options: SubmitOptions = {}
  ): Promise<SubmitOutcome> {
    const outcome = await submitBranch(
      this.git,
      await this.read(),
      branch,
      options
    );
    this.rememberSubmitted(outcome);
    return outcome;
  }

  /** Submit every branch from the bottom of the stack up to `branch`, bottom first. */
  async submitStack(
    branch: string,
    options: SubmitOptions = {}
  ): Promise<SubmitOutcome[]> {
    try {
      const outcomes = await submitStack(
        this.git,
        await this.read(),
        branch,
        options
      );
      outcomes.forEach(outcome => this.rememberSubmitted(outcome));
      return outcomes;
    } catch (error: unknown) {
      // Submit stack has already opened the pull requests below the branch it stopped at.
      if (error instanceof SubmitRefusal) {
        error.submitted.forEach(outcome => this.rememberSubmitted(outcome));
      }
      throw error;
    }
  }

  /**
   * Make GitHub link the pull requests of the stack that holds `branch`, in the tree's order,
   * then bring each one's title and body up to date. Pushes no code.
   *
   * Reads pull request status afresh first. The plan depends on which stack each pull request
   * is in now, and a status that is a minute old can name a stack that someone has since
   * dissolved.
   */
  async linkStack(branch: string): Promise<StackLinkOutcome> {
    const snapshot = await this.read();
    const plan = this.planLink(
      snapshot,
      branch,
      await this.pullRequests.refresh(branchTips(snapshot), true)
    );
    if (typeof plan === "string") {
      throw new GitError(plan, "link stack");
    }
    await runStackLink(this.git, plan);
    let updated = 0;
    const written = await Promise.allSettled(
      plan.branches.map(async layer => {
        await syncPullRequestMessage(this.git, layer);
        this.git.step("update titles", {
          done: ++updated,
          total: plan.branches.length,
        });
      })
    );
    // Reads again, so the model that this action returns draws the stack as GitHub now has it.
    await this.pullRequests.refresh(branchTips(snapshot), true);
    const failed = written.find(
      (result): result is PromiseRejectedResult => result.status === "rejected"
    );
    if (failed) {
      throw new GitError(
        `The stack is linked, but a pull request's title and body did not update: ${errorMessage(failed.reason)}`,
        "link stack"
      );
    }
    return {
      kind: plan.kind,
      pullRequests: plan.pullRequests,
      stack: plan.stack,
    };
  }

  /**
   * Link the stack that a Submit stack just pushed, when it holds something to link.
   *
   * Reports a failure and does not throw it. Every branch has already reached GitHub, so an
   * error here would tell the reader that the submit failed. Returns null when the stack has
   * fewer than two open pull requests, because such a stack has nothing to link.
   */
  async linkSubmittedStack(
    branch: string,
    outcomes: SubmitOutcome[]
  ): Promise<StackLinkOutcome | { error: string } | null> {
    try {
      this.git.step("link");
      const snapshot = await this.read();
      await this.pullRequests.refresh(branchTips(snapshot), true);
      // That read can miss a pull request that was opened a moment ago, but the submit's own
      // outcome names it.
      for (const outcome of outcomes) {
        if (this.pullRequests.cached().get(outcome.branch)?.state !== "OPEN") {
          this.rememberSubmitted(outcome);
        }
      }
      const plan = this.planLink(snapshot, branch, this.pullRequests.cached());
      if (typeof plan === "string") {
        return null;
      }
      await runStackLink(this.git, plan);
      return {
        kind: plan.kind,
        pullRequests: plan.pullRequests,
        stack: plan.stack,
      };
    } catch (error: unknown) {
      return { error: errorMessage(error) };
    }
  }

  private planLink(
    snapshot: RawData,
    branch: string,
    pullRequests: Map<string, PullRequestStatus>
  ): StackLinkPlan | string {
    const chain = stackChain(snapshot, branch);
    return planStackLink(
      chain.map(layer => ({
        branch: layer,
        pullRequest: pullRequests.get(layer) ?? null,
      })),
      chain.indexOf(branch) + 1
    );
  }

  /**
   * Dissolve the stack on GitHub that `branch`'s pull request is in, and return its number.
   *
   * The number comes from a fresh read, for the reason that `linkStack` gives.
   */
  async unstack(branch: string): Promise<number> {
    const snapshot = await this.read();
    const statuses = await this.pullRequests.refresh(
      branchTips(snapshot),
      true
    );
    const stack = statuses.get(branch)?.stack?.number;
    if (stack === undefined) {
      throw new GitError(
        `${branch}'s pull request is in no stack on GitHub.`,
        "unstack"
      );
    }
    await unstack(this.git, stack);
    await this.pullRequests.refresh(branchTips(snapshot), true);
    return stack;
  }

  /**
   * Store whether `branch`'s pull request should open as a draft, which Submit reads when it
   * opens one.
   *
   * Refuses a branch that does not exist here. `git config` would write the section anyway,
   * and no `git branch -D` would ever remove a choice stored for a branch that does not exist.
   */
  async setBranchDraft(branch: string, draft: boolean): Promise<void> {
    if (
      !(await this.git.succeeds([
        "show-ref",
        "--verify",
        "--quiet",
        `refs/heads/${branch}`,
      ]))
    ) {
      throw new GitError(`${branch} is not a local branch.`, "config");
    }
    await writeBranchDraft(this.git, branch, draft);
  }

  /**
   * Put the pull request that a submit reported straight into the cache.
   *
   * Badges come from a search query, and GitHub indexes a new pull request asynchronously. So
   * the refresh that the UI runs next can miss a pull request that a submit opened seconds
   * ago, and the button would keep offering to open it. Submit's own reads bypass the index.
   *
   * Checks and review decision stay empty, and are not carried over from the previous read.
   * The push moved the head commit, so the checks and the review of the old commit no longer
   * describe this pull request.
   */
  private rememberSubmitted(outcome: SubmitOutcome): void {
    const { branch } = outcome;
    if (outcome.number) {
      this.pullRequests.remember(branch, {
        number: outcome.number,
        state: "OPEN",
        isDraft: outcome.isDraft,
        title: outcome.title,
        url: outcome.url ?? "",
        // Left empty, not guessed. Only the head of a merged pull request is ever compared,
        // and this record is always open.
        headSha: "",
        reviewDecision: null,
        checks: null,
        // A submit neither links nor unlinks, so the stack that the last read reported holds.
        stack: this.pullRequests.cached().get(branch)?.stack ?? null,
      });
    }
  }

  /**
   * Delete the branches whose pull request merged at their current tip, and report the
   * branches that stayed.
   *
   * Reads a fresh snapshot and does not use the webview's copy. Each deletion is checked
   * against a branch tip, and that tip has to be the one on disk now, not the one from a poll
   * ago. The same read makes the kept branches worth reporting, because they show the
   * repository's state now.
   */
  async deleteMergedBranches(branches: string[]): Promise<MergedDeletion> {
    return deleteMergedBranches(
      this.git,
      await this.read(),
      this.pullRequests.cached(),
      branches
    );
  }

  /**
   * Delete one local branch, merged or not.
   *
   * Reads a fresh snapshot for the reason that `deleteMergedBranches` gives. The refusals
   * depend on where HEAD and the worktrees are now, not on where they were one poll ago.
   */
  async deleteBranch(branch: string): Promise<BranchDeletion> {
    return deleteBranch(this.git, await this.read(), branch);
  }

  /** Work out where the working-copy changes belong, without applying anything. */
  planAbsorb(snapshot: RawData, targetSha?: string): Promise<AbsorbPlan> {
    return planAbsorb(this.git, snapshot, targetSha);
  }

  /**
   * Fold the working-copy changes into the commits that own those lines.
   *
   * Planning and applying are separate steps, so the UI can preview the placement. The point
   * of absorb is that you can see where each hunk goes before you commit to it.
   */
  async absorb(targetSha?: string): Promise<AbsorbResult> {
    const snapshot = await this.read();
    const plan = await planAbsorb(this.git, snapshot, targetSha);
    return applyAbsorb(this.git, snapshot, plan);
  }

  /** Combine a commit with the one below it, keeping both messages. */
  async fold(sha: string): Promise<FoldResult> {
    const snapshot = await this.read();
    return foldIntoParent(this.git, snapshot, sha);
  }

  /** List a commit's changes as selectable hunks, without modifying anything. */
  async previewSplit(sha: string): Promise<SplitPreview> {
    return previewSplit(this.git, await this.read(), sha);
  }

  /** Separate a commit into two, with the selected hunks going to the first. */
  async split(
    sha: string,
    selectedIds: string[],
    firstMessage?: string,
    secondMessage?: string
  ): Promise<SplitResult> {
    const snapshot = await this.read();
    return splitCommit(
      this.git,
      snapshot,
      sha,
      selectedIds,
      firstMessage,
      secondMessage
    );
  }

  /** Reverse the most recent history edit by restoring the refs it moved. */
  undo(): Promise<string> {
    return this.undoHistory.undo();
  }

  /** Finish the rebase the user resolved. */
  continueRebase(): Promise<RebaseOutcome> {
    return continueRebase(this.git);
  }

  abortRebase(): Promise<void> {
    return abortRebase(this.git);
  }

  launchMergeTool(file?: string): Promise<void> {
    return launchMergeTool(this.git, file);
  }
}
