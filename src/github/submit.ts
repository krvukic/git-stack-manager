/**
 * Pushes one branch and makes its pull request match the commit message.
 *
 * A force-push of a reworded commit updates the branch on GitHub, but the pull request's
 * title and body stay as they were when it was opened. GitHub fills those two fields from
 * the commit only when it creates the pull request, and never reads the commit again. So an
 * amended message reaches the branch and not the pull request. Verified against a live pull
 * request: after amending the message and pushing, `headRefOid` moved to the new sha while
 * `title` and `body` kept their original text. So Submit has to write the message to the
 * pull request explicitly, because the push alone is not enough.
 *
 * The subject becomes the title, and everything after the blank line becomes the body,
 * which is the same split that `gh pr create --fill` performs. The commit message is then
 * the single source of truth: edit it in the sidebar, submit, and the pull request has the
 * same text.
 */
import { asArray, asRecord, shortSha } from "#core/values";
import { inspectReplacement, ReplacedCommit } from "#git/lostCommits";
import { FIELD_SEPARATOR, GitError, GitRunner } from "#git/runner";
import { RawCommit, RawData } from "#git/snapshot";
import { runGh } from "#github/ghRunner";

export type SubmitOutcome = {
  branch: string;
  /** Whether the pull request was opened now or already existed and was updated. */
  created: boolean;
  /** Pull request number, when `gh` reported one. */
  number: number | null;
  url: string | null;
  /**
   * Title and draft state as the pull request now holds them, so a caller can draw the
   * badge from this outcome. The commit lookup that the badges normally come from can lag
   * behind a pull request opened a moment ago.
   */
  title: string;
  isDraft: boolean;
  /** Base branch the pull request targets. */
  base: string;
  /**
   * Set when the base branch as pushed is not an ancestor of this branch, which adds the
   * changes of the layer below to the pull request's diff. Null when the base is an
   * ancestor, or when it is trunk.
   */
  staleBase: StaleBase | null;
};

/**
 * A base that would make this pull request's diff too wide, and which of the two causes
 * applies. The causes need opposite fixes, so the UI has to tell them apart.
 */
export type StaleBase = {
  branch: string;
  /**
   * `unsubmitted`: the base has local commits that were never pushed, so submitting the base
   * fixes it. `rewritten`: the base was pushed and then rewritten, so this branch no longer
   * builds on it, and this branch needs a rebase onto the base.
   */
  reason: "unsubmitted" | "rewritten";
};

export type SubmitOptions = {
  /**
   * Whether a new pull request opens as a draft when its branch has no stored choice: the
   * Config drawer's *New pull requests*.
   */
  draftByDefault?: boolean;
  /**
   * Whether a branch whose newest pull request is closed gets a new pull request beside it:
   * **Submit as new pull request**. Without it, `ClosedPullRequestError` refuses the branch.
   */
  besideClosed?: boolean;
};

/**
 * A refusal that comes before a branch's push, so the branch on GitHub stays unchanged.
 * Submit stack stops at one, because the branches above target the refused branch.
 */
export class SubmitRefusal extends GitError {
  constructor(
    message: string,
    /** What a Submit stack submitted below the refused branch before it stopped, bottom first. */
    readonly submitted: SubmitOutcome[]
  ) {
    super(message, "submit");
  }
}

/**
 * Submit's refusal of a branch whose newest pull request someone closed on GitHub.
 *
 * Closing a pull request is a decision about its branch. Without this refusal, Submit would find
 * no open pull request, force-push the branch, and open a second pull request beside the closed
 * one, because `gh pr create` checks only for an open one. So the refusal comes before the push,
 * and it names what to do instead: reopen the pull request, or ask for a new one.
 */
export class ClosedPullRequestError extends SubmitRefusal {
  constructor(
    readonly branch: string,
    readonly number: number,
    submitted: SubmitOutcome[],
    consequence: string
  ) {
    super(
      `Pull request #${number} for ${branch} is closed, so ${consequence}. Reopen it on GitHub, or right-click ${branch}'s commit and choose Submit as new pull request.`,
      submitted
    );
  }
}

/** How many commits a refusal names before it counts the rest. */
const NAMED_COMMITS = 3;

/**
 * Submit's refusal of a push that would delete commits that only GitHub has: a teammate's push,
 * a suggestion committed on a review, or a bot's fix. `inspectReplacement` finds them, and the
 * refusal names each one. Git's own hint is to pull, and a pull refuses a branch that moved
 * on both sides.
 */
export class RemoteCommitsError extends SubmitRefusal {
  constructor(
    readonly branch: string,
    readonly remoteRef: string,
    readonly commits: ReplacedCommit[],
    submitted: SubmitOutcome[] = []
  ) {
    const named = commits
      .slice(0, NAMED_COMMITS)
      .map(
        commit =>
          `${shortSha(commit.sha)} “${commit.subject}” by ${commit.authorName}`
      );
    const rest = commits.length - named.length;
    super(
      `GitHub has ${commits.length} ${commits.length === 1 ? "commit" : "commits"} on ${branch} that your branch does not: ${named.join(", ")}${rest ? ` and ${rest} more` : ""}. Take GitHub's version, or rebase ${branch} onto ${remoteRef}, then submit again.${submitted.length ? ` Submit stack submitted only ${joinNames(submitted.map(outcome => outcome.branch))}.` : ""}`,
      submitted
    );
  }
}

/** The commit message, split into the title and body a pull request takes. */
type Message = {
  title: string;
  body: string;
};

/**
 * Push `branch` and reconcile its pull request with the commit message.
 *
 * The push and the message write are one action on purpose. Separate "push code" and
 * "push message" buttons would let the two disagree, which is the state that this function
 * exists to prevent.
 */
export async function submitBranch(
  git: GitRunner,
  snapshot: RawData,
  branch: string,
  options: SubmitOptions = {}
): Promise<SubmitOutcome> {
  const found = await findPullRequests(git, [branch]);
  await fetchMovedBranches(git, snapshot, found);
  return submitAfterLookup(git, snapshot, branch, found.get(branch), options);
}

/**
 * Fetch every branch whose open pull request's head is not the commit that the last fetch left
 * on its remote-tracking ref: GitHub moved those, by a restack or by someone's push.
 *
 * `findPullRequests` already returns each head, so a Submit adds no network round trip when
 * GitHub did not move a branch. `pushBranch` then inspects what the fetch brought in. A branch
 * with no open pull request has no head to compare, and `pushBranch` fetches it when the
 * server rejects the push.
 */
async function fetchMovedBranches(
  git: GitRunner,
  snapshot: RawData,
  found: Map<string, NamedPullRequests>
): Promise<void> {
  const { remote } = trunkParts(snapshot);
  const heads = [...found].flatMap(([branch, named]) =>
    named.open?.headSha ? [{ branch, headSha: named.open.headSha }] : []
  );
  if (!heads.length) {
    return;
  }
  const output = await git.run([
    "for-each-ref",
    `--format=%(refname)${FIELD_SEPARATOR}%(objectname)`,
    ...heads.map(({ branch }) => `refs/remotes/${remote}/${branch}`),
  ]);
  const fetched = new Map(
    output
      .split("\n")
      .filter(Boolean)
      .map(line => {
        const [ref = "", sha = ""] = line.split(FIELD_SEPARATOR);
        return [ref, sha] as const;
      })
  );
  const moved = heads
    .filter(
      ({ branch, headSha }) =>
        fetched.get(`refs/remotes/${remote}/${branch}`) !== headSha
    )
    .map(({ branch }) => branch);
  if (moved.length) {
    await fetchWithTrunk(git, snapshot, moved);
  }
}

/**
 * Fetch `branches` together with trunk, in one round trip.
 *
 * A restack puts each branch on trunk's newest commit. Without trunk's own ref brought up to
 * date, `inspectReplacement` would count that commit as one that only GitHub has on the branch.
 */
async function fetchWithTrunk(
  git: GitRunner,
  snapshot: RawData,
  branches: string[]
): Promise<void> {
  const trunk = trunkParts(snapshot);
  await git.run(["fetch", trunk.remote, trunk.branch, ...branches]);
}

/**
 * `submitBranch` after `findPullRequests` has answered for `branch`. The answer has to come
 * before the push, so that a refusal leaves nothing half-submitted.
 */
async function submitAfterLookup(
  git: GitRunner,
  snapshot: RawData,
  branch: string,
  found: NamedPullRequests | undefined,
  options: SubmitOptions,
  /** Receives each phase as it starts: `push`, then `open` or `update`. */
  report: (phase: string) => void = () => {}
): Promise<SubmitOutcome> {
  const { remote } = trunkParts(snapshot);
  const base = baseBranchFor(snapshot, branch);
  const message = await readMessage(git, branch);
  const existing = found?.open ?? null;
  const closed = found?.closed ?? null;
  if (closed !== null && !options.besideClosed) {
    throw new ClosedPullRequestError(
      branch,
      closed,
      [],
      "Submit pushed nothing"
    );
  }
  if (!existing) {
    await requirePublishedBase(git, snapshot, remote, branch, base);
  }

  report("push");
  await pushBranch(git, snapshot, remote, branch);

  if (existing) {
    report("update");
    await editPullRequest(git, branch, message);
    // Check the base that the pull request targets on GitHub, not the one derived from the
    // local graph. An edit does not move the base. After a rewrite, a lower layer is no
    // longer this branch's parent locally, while GitHub still diffs against it.
    const effectiveBase = existing.baseRefName ?? base;
    return {
      branch,
      created: false,
      number: existing.number,
      url: existing.url,
      title: message.title,
      // The draft choice applies to a pull request that submit opens. One that is already open
      // keeps the state it has, as Sapling's submit leaves it.
      isDraft: existing.isDraft,
      base: effectiveBase,
      staleBase: await findStaleBase(
        git,
        snapshot,
        remote,
        branch,
        effectiveBase
      ),
    };
  }
  const draft =
    snapshot.branchDrafts.get(branch) ?? options.draftByDefault === true;
  report("open");
  const opened = await createPullRequest(git, branch, base, message, draft);
  return {
    branch,
    created: true,
    number: opened.number,
    url: opened.url,
    title: message.title,
    isDraft: draft,
    base,
    staleBase: await findStaleBase(git, snapshot, remote, branch, base),
  };
}

/**
 * Push every branch from the bottom of the stack up to `branch`, and open or update each
 * one's pull request, bottom first.
 *
 * The order matters. A pull request can only target a branch that GitHub already has. So
 * submitting only the top of an unsubmitted stack failed with GitHub's "Base ref must be a
 * branch", and the stack had to be submitted one layer at a time from the bottom. A failure
 * stops the walk, because the layers above would target the layer that just failed. A
 * `SubmitRefusal` stops it too, because the layers above it target that branch.
 *
 * `besideClosed` never reaches a layer. It is a choice about one branch, which
 * **Submit as new pull request** makes.
 *
 * `findPullRequests` looks up every layer in one query before the first push. Each answer holds
 * when its layer's turn comes: what the walk pushes and opens below a layer changes nothing that
 * GitHub holds under that layer's name.
 */
export async function submitStack(
  git: GitRunner,
  snapshot: RawData,
  branch: string,
  options: SubmitOptions = {}
): Promise<SubmitOutcome[]> {
  const layerOptions = { ...options, besideClosed: false };
  const layers = stackBranchesUpTo(snapshot, branch);
  git.step("look up");
  const found = await findPullRequests(git, layers);
  await fetchMovedBranches(git, snapshot, found);
  const outcomes: SubmitOutcome[] = [];
  for (const [index, layer] of layers.entries()) {
    try {
      outcomes.push(
        await submitAfterLookup(
          git,
          snapshot,
          layer,
          found.get(layer),
          layerOptions,
          phase =>
            git.step(`${phase} ${layer}`, {
              done: index + 1,
              total: layers.length,
            })
        )
      );
    } catch (error: unknown) {
      if (error instanceof ClosedPullRequestError) {
        throw new ClosedPullRequestError(
          layer,
          error.number,
          outcomes,
          outcomes.length
            ? `Submit stack submitted only ${joinNames(outcomes.map(outcome => outcome.branch))}`
            : "Submit stack pushed nothing"
        );
      }
      if (error instanceof RemoteCommitsError) {
        throw new RemoteCommitsError(
          layer,
          error.remoteRef,
          error.commits,
          outcomes
        );
      }
      throw error;
    }
  }
  return outcomes;
}

/** "a", "a and b", or "a, b and c". */
function joinNames(names: string[]): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The branches `submitStack` submits, bottom first, ending with `branch`. */
export function stackBranchesUpTo(snapshot: RawData, branch: string): string[] {
  const trunk = trunkParts(snapshot).branch;
  const layers = [branch];
  for (
    let below = baseBranchFor(snapshot, branch);
    below !== trunk && !layers.includes(below);
    below = baseBranchFor(snapshot, below)
  ) {
    layers.unshift(below);
  }
  return layers;
}

/**
 * Every branch of the stack that holds `branch`, bottom first: the branches below it, then
 * the ones above it for as long as the stack does not fork.
 *
 * Read from the graph, because nothing else records a stack: a branch belongs with the
 * branch that its commits are on. A stack that forks above `branch` ends at the fork. The
 * two lines above the fork are two stacks that share a bottom, and no rule tells which one
 * a click meant.
 */
export function stackChain(snapshot: RawData, branch: string): string[] {
  const layers = stackBranchesUpTo(snapshot, branch);
  const childrenOf = new Map<string, RawCommit[]>();
  for (const commit of snapshot.commits) {
    const parent = commit.parents[0];
    if (parent !== undefined) {
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), commit]);
    }
  }
  let current = snapshot.commits.find(commit =>
    commit.branches.includes(branch)
  );
  while (current) {
    const children: RawCommit[] = childrenOf.get(current.sha) ?? [];
    current = children.length === 1 ? children[0] : undefined;
    const above = current?.branches.find(name => !layers.includes(name));
    if (above) {
      layers.push(above);
    }
  }
  return layers;
}

/**
 * Refuse to open a pull request onto a base that GitHub does not have yet, and name the fix.
 * GitHub's own answer is "Base ref must be a branch", which looks like a bug.
 */
async function requirePublishedBase(
  git: GitRunner,
  snapshot: RawData,
  remote: string,
  branch: string,
  base: string
): Promise<void> {
  if (base === trunkParts(snapshot).branch) {
    return;
  }
  if (
    await git.succeeds([
      "rev-parse",
      "--verify",
      "--quiet",
      `${remote}/${base}`,
    ])
  ) {
    return;
  }
  throw new GitError(
    `${branch} is stacked on ${base}, which has not been submitted, so its pull request has no base on GitHub yet. Submit the stack instead, which pushes every layer from the bottom up.`,
    "submit"
  );
}

/**
 * Report a base branch whose pushed tip is not an ancestor of this branch.
 *
 * GitHub computes a pull request's diff from the merge base of the two *pushed* refs. So
 * whenever the base tip on the server is not an ancestor of the commit just pushed, the
 * diff also carries the changes of the layer below. Two different states produce that, and
 * the ancestry check catches both: a base that was never submitted, and a base that was
 * submitted and then rewritten, so that this branch no longer builds on it. A check of only
 * whether the base was behind its own remote missed the second state. It was observed with
 * a stacked pull request whose base was fully in sync while its diff still showed the
 * parent branch's file, because this branch still pointed at the base's commit from before
 * the rewrite.
 *
 * The stale base is only reported, never repaired. The fix is either to submit the base or
 * to rebase onto it. Both are the user's decision, and not something to do as a side effect
 * of a button that they pressed for one branch.
 */
async function findStaleBase(
  git: GitRunner,
  snapshot: RawData,
  remote: string,
  branch: string,
  base: string
): Promise<StaleBase | null> {
  // Everyone maintains trunk, so a branch that is behind trunk needs a rebase and not a
  // submit, and the rebase actions already cover it.
  if (base === trunkParts(snapshot).branch) {
    return null;
  }
  const remoteBase = `${remote}/${base}`;
  // No remote-tracking ref means the base has never been pushed, so its own pull
  // request does not exist yet either.
  if (!(await git.succeeds(["rev-parse", "--verify", "--quiet", remoteBase]))) {
    return { branch: base, reason: "unsubmitted" };
  }
  if (await git.succeeds(["merge-base", "--is-ancestor", remoteBase, branch])) {
    return null;
  }
  // The fix depends on whether the base still has unpushed work. If it does, submitting
  // the base fixes the diff. If the base is already fully pushed, the base moved, and this
  // branch is the one that has to be rebased.
  const counts = await git.tryRun([
    "rev-list",
    "--left-right",
    "--count",
    `${base}...${remoteBase}`,
  ]);
  const baseAhead = Number(counts?.split(/\s+/)[0] ?? 0);
  return { branch: base, reason: baseAhead > 0 ? "unsubmitted" : "rewritten" };
}

/**
 * Push with both leases. `--force-with-lease` on its own compares against the
 * remote-tracking ref, which any earlier `git fetch` has already advanced, and this
 * extension fetches on every rebase onto trunk. Reproduced against a live remote: a
 * teammate pushed, a local rebase fetched, and the next `--force-with-lease` reported
 * "forced update" and destroyed their commit. `--force-if-includes` also requires that this
 * checkout has seen the commits being replaced, and it rejected the same push.
 *
 * The refspec is explicit and `-u` is set, because the submitted branch is usually not the
 * checked-out one: the user clicks a row in the tree. Without `-u`, an explicit refspec
 * leaves the branch with no upstream, and the tree would keep showing "not submitted"
 * straight after a successful push.
 */
const SEEN_COMMITS_LEASE = ["--force-with-lease", "--force-if-includes"];

/**
 * The rejections of a push whose lease no longer holds. `stale info` is git's own check against
 * the refs that the server advertised. The others are a server's answer for a branch that
 * moved after it advertised them, and the wording depends on the server's git version.
 */
const MOVED_SINCE_FETCH =
  /stale info|incorrect old value|failed to update ref|cannot lock ref/;

/**
 * Push `branch`, once `inspectReplacement` finds that the push deletes nothing.
 *
 * `MOVED_SINCE_FETCH` matches the rejection that means GitHub moved the branch after the last
 * fetch: `fetchMovedBranches` had no pull request head to notice it by, or the move came after
 * it ran. One fetch and a second inspection handle both cases, and a second rejection is final.
 */
async function pushBranch(
  git: GitRunner,
  snapshot: RawData,
  remote: string,
  branch: string
): Promise<void> {
  try {
    await pushInspected(git, snapshot, remote, branch);
  } catch (error: unknown) {
    if (
      !(error instanceof GitError) ||
      error instanceof SubmitRefusal ||
      !MOVED_SINCE_FETCH.test(error.message)
    ) {
      throw error;
    }
    await fetchWithTrunk(git, snapshot, [branch]);
    await pushInspected(git, snapshot, remote, branch);
  }
}

/**
 * One attempt at the push, under the lease that the remote commit requires.
 *
 * A remote commit that the branch's reflog reaches takes `SEEN_COMMITS_LEASE`. A remote
 * commit that the branch never held, and whose commits are all copies, is what GitHub's
 * restack leaves. Git would refuse it under `--force-if-includes`, so the lease names the
 * exact commit that was inspected. The server then accepts the push only while the branch
 * still points at that commit, so this push still fails if another push reaches GitHub
 * after the inspection.
 */
async function pushInspected(
  git: GitRunner,
  snapshot: RawData,
  remote: string,
  branch: string
): Promise<void> {
  const remoteRef = `${remote}/${branch}`;
  const remoteTip = await git.tryRun([
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/remotes/${remoteRef}`,
  ]);
  let lease = SEEN_COMMITS_LEASE;
  if (remoteTip) {
    const { lost, copies } = await inspectReplacement(git, {
      kept: `refs/heads/${branch}`,
      dropped: remoteTip,
      trunkRefs: trunkRefsOf(snapshot),
    });
    if (lost.length) {
      throw new RemoteCommitsError(branch, remoteRef, lost);
    }
    if (copies.length) {
      lease = [`--force-with-lease=refs/heads/${branch}:${remoteTip}`];
    }
  }
  // `LC_ALL=C` keeps the rejection untranslated, because `pushBranch` matches git's reason
  // in it.
  await git.run(["push", ...lease, "-u", remote, `${branch}:${branch}`], {
    env: { LC_ALL: "C" },
  });
}

/** Read the message from the branch tip, whether or not it is checked out. */
async function readMessage(git: GitRunner, branch: string): Promise<Message> {
  // %s and %b, not one read of the whole message. Git already knows where the subject
  // ends, and a split on the first blank line here would disagree with git on a message
  // whose subject wraps.
  const title = (await git.run(["log", "-1", "--format=%s", branch])).trim();
  const body = await git.run(["log", "-1", "--format=%b", branch]);
  return { title, body: body.trim() ? body : "" };
}

type ExistingPullRequest = {
  number: number;
  url: string | null;
  isDraft: boolean;
  /** The base recorded on GitHub, which an edit leaves alone. */
  baseRefName: string | null;
  /** The commit that GitHub has the branch on, which `fetchMovedBranches` compares. */
  headSha: string | null;
};

/** What GitHub holds under one branch's name, as the two facts that Submit acts on. */
type NamedPullRequests = {
  /** The pull request that Submit updates. */
  open: ExistingPullRequest | null;
  /**
   * The newest pull request's number, when no open one exists and the newest was closed
   * without merging. Submit refuses to replace such a pull request on its own. A merged
   * newest one leaves this null: a submit of a branch whose pull request merged is a new
   * round of work, which belongs in a new pull request.
   */
  closed: number | null;
};

/**
 * Pull requests read per branch name, newest first: as many as `gh pr list` reads by default.
 * An open pull request older than that many others under the same name is not found.
 */
const PULL_REQUESTS_PER_NAME = 30;

/**
 * The pull requests named after each of `branches`, in one GraphQL query however many there are.
 *
 * `gh pr list --head` sends GitHub the same `pullRequests(headRefName:)` query, but for one
 * branch per process. That way, Submit stack takes a round trip of about half a second per
 * layer, one after another, measured against a live repository. One query takes a single
 * round trip. `{owner}` and `{repo}` are `gh api` placeholders that `gh` fills in from the
 * remote, so the query needs no `gh repo view` first.
 */
async function findPullRequests(
  git: GitRunner,
  branches: string[]
): Promise<Map<string, NamedPullRequests>> {
  const output = await runGh(
    git,
    [
      "api",
      "graphql",
      "-F",
      "owner={owner}",
      "-F",
      "repo={repo}",
      "-F",
      "query=@-",
    ],
    lookupQuery(branches)
  );
  const repository = asRecord(
    asRecord(asRecord(JSON.parse(output || "{}"))?.data)?.repository
  );
  // A missing answer, read as "no pull request", would make Submit open a second one.
  if (!repository) {
    throw new GitError(
      "GitHub answered the pull request lookup without a repository, so Submit pushed nothing. Check that `gh repo view` shows this repository, then submit again.",
      "submit"
    );
  }
  return new Map(
    branches.map((branch, index) => [
      branch,
      namedPullRequests(asArray(asRecord(repository[`l${index}`])?.nodes)),
    ])
  );
}

/** One alias per branch, `l{index}`, in the order that `branches` lists them. */
function lookupQuery(branches: string[]): string {
  const aliases = branches
    .map(
      (branch, index) =>
        `  l${index}: pullRequests(headRefName: ${JSON.stringify(branch)}, states: [OPEN, CLOSED, MERGED], orderBy: { field: CREATED_AT, direction: DESC }, first: ${PULL_REQUESTS_PER_NAME}) { nodes { number url isDraft baseRefName headRefOid state } }`
    )
    .join("\n");
  return `query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) {\n${aliases}\n} }`;
}

/** Read one alias's nodes into the two facts that Submit acts on. */
function namedPullRequests(nodes: unknown[]): NamedPullRequests {
  const entries = nodes.flatMap(node => {
    const record = asRecord(node);
    return record ? [record] : [];
  });
  const numberOf = (entry: Record<string, unknown>) =>
    typeof entry.number === "number" ? entry.number : 0;
  const open = entries.find(entry => entry.state === "OPEN");
  if (open) {
    return {
      open: {
        number: numberOf(open),
        url: typeof open.url === "string" ? open.url : null,
        isDraft: open.isDraft === true,
        baseRefName:
          typeof open.baseRefName === "string" ? open.baseRefName : null,
        headSha: typeof open.headRefOid === "string" ? open.headRefOid : null,
      },
      closed: null,
    };
  }
  // The highest number is the newest, whatever order the answer lists them in.
  const newest = entries.reduce<Record<string, unknown> | null>(
    (best, entry) => (best && numberOf(best) >= numberOf(entry) ? best : entry),
    null
  );
  return {
    open: null,
    closed: newest?.state === "CLOSED" ? numberOf(newest) : null,
  };
}

/**
 * Rewrite an existing pull request's title and body.
 *
 * `gh pr edit` leaves alone every field that it is not given, so the base branch and the
 * reviewers stay. Confirmed against a stacked pull request, whose base still pointed at the
 * layer below afterwards. The body goes in over stdin, because a temp file and an argument
 * would both cap the length. Backticks and quotes in a message are safe either way, because
 * `gh` runs without a shell here.
 */
async function editPullRequest(
  git: GitRunner,
  branch: string,
  message: Message
): Promise<void> {
  await runGh(
    git,
    ["pr", "edit", branch, "--title", message.title, "--body-file", "-"],
    message.body
  );
}

/**
 * Set `branch`'s pull request title and body from its commit message, pushing nothing.
 *
 * Link stack runs this for each pull request that it links. The code on GitHub is whatever
 * was last pushed, and the text is the part that a link can bring up to date without a push.
 */
export async function syncPullRequestMessage(
  git: GitRunner,
  branch: string
): Promise<void> {
  await editPullRequest(git, branch, await readMessage(git, branch));
}

/**
 * Open a pull request for a branch that does not have one yet. The result does not repeat
 * the base. The caller passed it in, and for a new pull request that base is authoritative,
 * which it is not for a pull request that already existed.
 */
async function createPullRequest(
  git: GitRunner,
  branch: string,
  base: string,
  message: Message,
  draft: boolean
): Promise<{ number: number; url: string | null }> {
  // --head names the branch, so this works from any checkout, not only when the submitted
  // branch is the current one.
  const args = [
    "pr",
    "create",
    "--head",
    branch,
    "--base",
    base,
    "--title",
    message.title,
    "--body-file",
    "-",
  ];
  if (draft) {
    args.push("--draft");
  }
  const output = await runGh(git, args, message.body);
  const url =
    output
      .trim()
      .split("\n")
      .find(line => line.startsWith("http")) ?? null;
  const matched = url?.match(/\/pull\/(\d+)/)?.[1];
  return { number: matched ? Number(matched) : 0, url };
}

/**
 * Every ref that holds trunk's commits: the one that the snapshot names, and the remote's copy,
 * which a fetch moves while a local trunk branch stays behind.
 */
export function trunkRefsOf(snapshot: RawData): string[] {
  const { remote, branch } = trunkParts(snapshot);
  return [
    ...new Set([
      ...(snapshot.trunkRef ? [snapshot.trunkRef] : []),
      `${remote}/${branch}`,
    ]),
  ];
}

/**
 * Trunk, split into the remote that holds it and its branch name on the server. That remote
 * is the one that a branch is submitted to. Only a ref with a slash names a remote, so a
 * bare trunk name falls back to the conventional remote, `origin`.
 */
function trunkParts(snapshot: RawData): { remote: string; branch: string } {
  const trunkRef = snapshot.trunkRef ?? "main";
  const slash = trunkRef.indexOf("/");
  return slash > 0
    ? { remote: trunkRef.slice(0, slash), branch: trunkRef.slice(slash + 1) }
    : { remote: "origin", branch: trunkRef };
}

/**
 * The branch a pull request for `branch` should target.
 *
 * In the one-commit-one-branch model that this extension draws, a stacked branch must
 * target the branch below it and not trunk, or its pull request would show every commit
 * below it as part of the change. So `baseBranchFor` walks first parents down from the
 * branch tip and takes the first local commit that has a branch. When the walk reaches
 * trunk without finding one, this branch is at the bottom of the stack.
 */
export function baseBranchFor(snapshot: RawData, branch: string): string {
  const bySha = new Map(snapshot.commits.map(commit => [commit.sha, commit]));
  const tip = snapshot.commits.find(commit => commit.branches.includes(branch));
  if (!tip) {
    return trunkParts(snapshot).branch;
  }
  // A root commit and a parent outside the walk both end it, so both cases come out of the
  // same lookup as undefined.
  const firstParentOf = (commit: RawCommit): RawCommit | undefined => {
    const parentSha = commit.parents[0];
    return parentSha === undefined ? undefined : bySha.get(parentSha);
  };
  let parent = firstParentOf(tip);
  while (parent) {
    // A branch other than the one being submitted marks the layer below. The tip
    // can share its commit with several branches, so skip `branch` itself.
    const below = parent.branches.find(name => name !== branch);
    if (below) {
      return below;
    }
    parent = firstParentOf(parent);
  }
  return trunkParts(snapshot).branch;
}
