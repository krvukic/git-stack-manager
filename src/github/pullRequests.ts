/**
 * Reads each branch's pull request status through the `gh` CLI.
 *
 * This is the one data source that cannot come with the git reads. The round trip costs
 * real network time, while the whole smartlog read costs a handful of local processes.
 * Blocking the render on it would make every refresh feel broken. The file watcher also
 * fires often enough that a network call per refresh would invite rate limiting.
 *
 * So the status is fetched apart from the read, and cached. The model always renders
 * immediately from whatever the cache holds, which may be nothing on first paint. The UI
 * asks for a refreshed copy in a separate request.
 *
 * Each branch is looked up in two ways at once, because neither way alone covers every
 * branch:
 *
 *   - By name, with `Repository.pullRequests(headRefName: …)`. This covers the ordinary
 *     case. It also still works after a local amend or rebase that follows a push: the pull
 *     request's head is no longer the commit that the branch points at, but its name has
 *     not changed.
 *   - By tip commit, with `Commit.associatedPullRequests`. This covers the opposite case,
 *     where Sapling or `gh stack` push under a server-side branch of their own choosing (a
 *     local `dev/playwright_readme` arrives as `pr26403`). The name that a lookup would ask
 *     about was then never the pull request's name.
 *
 * Both are exact, structured GraphQL lookups and not a text match. So their cost is bounded
 * by the branch count, not by how many pull requests mention a similar string anywhere in
 * the repository's history.
 *
 * One alias per lookup per branch batches all of it into one query per batch.
 * `BRANCHES_PER_BATCH` keeps each batch small. A failure, and GitHub still fails at times,
 * then costs one page's branches and not the whole fetch. Progress also has something to
 * report between pages.
 *
 * GitHub can take a moment to associate a just-opened pull request with its commit, as it
 * can take a moment to process a push at all. Submit passes its own answer to `remember`,
 * whose records fill in for branches that a fetch found nothing for. See `cached`.
 *
 * A missing `gh`, a repository with no GitHub remote, and a failed auth check are all
 * normal, because this extension works on a plain git repo. Each of those cases falls back
 * to "no pull request information", reported once and not on every refresh.
 */
import { asArray, asRecord, errorMessage } from "#core/values";
import { classifyGhFailure, ghFailureDetail, spawnGh } from "#github/ghRunner";

export type PullRequestStatus = {
  number: number;
  /** OPEN | CLOSED | MERGED */
  state: string;
  isDraft: boolean;
  title: string;
  url: string;
  /**
   * The commit that the pull request's head pointed at when GitHub last answered. For a
   * merged pull request, that is the commit that merged, which proves that a local branch
   * on the same commit has not moved since. Empty when unknown.
   */
  headSha: string;
  /** APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED, or null when none applies. */
  reviewDecision: string | null;
  /** Rolled-up CI result: success | failure | pending, or null when no checks ran. */
  checks: "success" | "failure" | "pending" | null;
  /** Where the pull request is in a stack on GitHub, or null when it is in none. */
  stack: PullRequestStack | null;
};

/** A pull request's place in a GitHub stack: what `gh stack link` creates and extends. */
export type PullRequestStack = {
  /** The stack's own number, which `gh stack link` and `gh stack unstack` take. */
  number: number;
  /** 1-based, counted from the pull request that targets trunk. */
  position: number;
  /** How many pull requests the stack holds. */
  size: number;
};

/** What the UI needs to explain an empty pull request panel. */
export type PullRequestAvailability = {
  usable: boolean;
  /** Why pull request status is unavailable, for a one-time notice. Null when usable. */
  reason: string | null;
};

/**
 * How the last pull request fetch went, for the header indicator.
 *
 * Outcome and age are tracked separately, because a failed refresh keeps the previous
 * snapshot on screen. The badges are then stale but still correct. Reporting only the
 * failure would not show how stale they are, and reporting only the age would imply that
 * refreshes still succeed.
 */
export type PullRequestRefreshState = {
  /** Whether the most recent attempt succeeded. Null before the first attempt. */
  lastAttemptSucceeded: boolean | null;
  /** Epoch milliseconds of the last successful fetch, or null if none has landed. */
  lastSuccessAt: number | null;
  /** Why the last attempt failed, or null when it succeeded or none has run. */
  lastError: string | null;
};

type CacheEntry = {
  byBranch: Map<string, PullRequestStatus>;
  fetchedAt: number;
};

/** A pull request read outside the search index, and when that read happened. */
type RememberedEntry = {
  status: PullRequestStatus;
  at: number;
};

/** A local branch and the commit that it points at: the two ways to find its pull request. */
export type BranchTip = {
  name: string;
  sha: string;
};

/** How long a fetched snapshot is served before a refresh is worthwhile. */
const CACHE_TIME_TO_LIVE_MILLISECONDS = 60_000;
const FETCH_TIMEOUT_MILLISECONDS = 20_000;
/**
 * Branches per GraphQL call. Each branch costs two exact, structured lookups and not a
 * free-text search, so the number does not exist to stay under a resource limit. It keeps
 * one slow or failed round trip from costing more than one page of the stack's branches,
 * and it gives progress something to report between pages.
 */
const BRANCHES_PER_BATCH = 20;
/**
 * Batches that run at once. GitHub's secondary rate limits penalise a burst of concurrent
 * requests from one token more than the same requests spread out. So a stack that is large
 * enough to need several batches still sends them a couple at a time, not all at once.
 */
const BATCH_CONCURRENCY = 2;
/** Pull requests read per lookup, per branch. A branch can have more than one over its
 * life, when one is reopened, or closed and then replaced. `preferPullRequest` picks the one
 * that matters, but the query has to ask for more than the one that most callers want. */
const PULL_REQUESTS_PER_BRANCH = 3;

/**
 * How long a directly-read pull request is kept after a fetch failed to find it.
 *
 * The time covers GitHub associating a just-opened pull request with its branch and commit.
 * That takes seconds, three against a quiet repository and longer under load, so a few
 * minutes is already generous. The time is bounded and not permanent, because nothing
 * refreshes such a record. A branch that no fetch ever matches would otherwise keep
 * reporting `OPEN` long after a merge.
 */
const REMEMBERED_TIME_TO_LIVE_MILLISECONDS = 300_000;

export class PullRequestService {
  private cache: CacheEntry | null = null;
  /** In-flight fetch, so concurrent callers share one `gh` invocation. */
  private inFlight: Promise<Map<string, PullRequestStatus>> | null = null;
  /** The single follow-up fetch that a forced caller waits for while a fetch is running. */
  private queuedForce: Promise<Map<string, PullRequestStatus>> | null = null;
  /**
   * Pull requests read outside a fetch, by branch.
   *
   * For a commit that GitHub has not finished processing, its GraphQL API answers
   * `associatedPullRequests` with an empty list and not with an error. So the refresh that
   * follows a submit asks about a pull request that the API does not know yet, finds
   * nothing, and caches that empty result for a minute. The button then offers to open the
   * pull request that it just opened. Submit learns the number from `pr create` directly,
   * which does not depend on GitHub's processing. So `cached` fills the gaps in the fetched
   * map with what Submit learned, until a fetch reports the branch too.
   */
  private remembered = new Map<string, RememberedEntry>();
  private availability: PullRequestAvailability | null = null;
  private lastAttemptSucceeded: boolean | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly cwd: string,
    /**
     * Receives each fetch attempt's duration and outcome. Defaults to a no-op, which saves
     * a check at each call site, because every caller except the diagnostic log wants no
     * output.
     *
     * The fetch runs behind a cache, often with no button that started it, and its failure
     * is caught so that the previous badges stay. A timeout that only reports
     * "GitHub did not answer in time" cannot be told apart from a slow query, a dropped
     * connection, or GitHub rate-limiting this token, and the difference matters for what
     * to do next.
     */
    private readonly log: (line: string) => void = () => {},
    /**
     * Receives how many of a fetch's branches have been answered, and the total. Called
     * once per batch and not once per branch, because a batch is the unit that returns.
     * Batches run concurrently, so the calls come as each batch returns, not in a fixed
     * order. A fetch of one branch in one batch still makes one call, when it completes.
     */
    private readonly onProgress: (
      done: number,
      total: number
    ) => void = () => {}
  ) {}

  /** How the last fetch went, for the header's freshness indicator. */
  refreshState(): PullRequestRefreshState {
    return {
      lastAttemptSucceeded: this.lastAttemptSucceeded,
      lastSuccessAt: this.cache?.fetchedAt ?? null,
      lastError: this.lastError,
    };
  }

  /**
   * Cached statuses, or an empty map when nothing has been fetched yet. A directly-read
   * pull request fills in for a branch that the last fetch had nothing for. Where the fetch
   * does have the branch, the fetched status is used, because it also carries the checks
   * and the review decision.
   */
  cached(): Map<string, PullRequestStatus> {
    const byBranch = new Map(this.cache?.byBranch);
    for (const [branch, entry] of this.liveRemembered()) {
      if (!byBranch.has(branch)) {
        byBranch.set(branch, entry.status);
      }
    }
    return byBranch;
  }

  /**
   * Record a pull request read outside the search index, so its badge appears now and not
   * whenever GitHub finishes indexing it. The record is dropped as soon as a fetch reports
   * the same branch.
   */
  remember(branch: string, status: PullRequestStatus): void {
    this.remembered.set(branch, { status, at: Date.now() });
  }

  /** The records that are still young enough to trust. Deletes the rest. */
  private liveRemembered(): Map<string, RememberedEntry> {
    const cutoff = Date.now() - REMEMBERED_TIME_TO_LIVE_MILLISECONDS;
    for (const [branch, entry] of this.remembered) {
      if (entry.at < cutoff) {
        this.remembered.delete(branch);
      }
    }
    return this.remembered;
  }

  isFresh(): boolean {
    return Boolean(
      this.cache &&
      Date.now() - this.cache.fetchedAt < CACHE_TIME_TO_LIVE_MILLISECONDS
    );
  }

  /** Why pull request status is missing, if it is. Null until a fetch has been tried. */
  availabilityReason(): string | null {
    return this.availability?.usable === false
      ? this.availability.reason
      : null;
  }

  /**
   * Fetch unless the cache is still fresh. Concurrent calls share the request that is
   * already running, and do not start a second `gh` process.
   *
   * `branches` scopes the query. An empty list skips the fetch outright, and does not ask
   * GitHub for every pull request in the repository.
   */
  async refresh(
    branches: BranchTip[],
    force = false
  ): Promise<Map<string, PullRequestStatus>> {
    if (!force && this.isFresh()) {
      return this.cached();
    }
    if (this.inFlight && !force) {
      return this.inFlight;
    }
    if (this.inFlight) {
      // A forced refresh must not adopt an answer that predates what the caller just did on
      // GitHub, because `force` exists to replace that answer. So it waits for the running
      // fetch and then runs its own. Every forced caller that arrives meanwhile shares that
      // one follow-up, so the callers do not spawn a `gh` process each.
      this.queuedForce ??= this.inFlight
        .catch(() => undefined)
        .then(() => {
          this.queuedForce = null;
          return this.refresh(branches, true);
        });
      return this.queuedForce;
    }
    const byName = new Map(
      branches
        .filter(branch => branch.name)
        .map(branch => [branch.name, branch])
    );
    const wanted = [...byName.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    if (!wanted.length) {
      this.cache = { byBranch: new Map(), fetchedAt: Date.now() };
      this.availability = { usable: true, reason: null };
      this.lastAttemptSucceeded = true;
      this.lastError = null;
      return this.cached();
    }

    this.inFlight = this.fetch(wanted)
      .then(({ byBranch, failedBranches, partialFailure }) => {
        this.cache = { byBranch, fetchedAt: Date.now() };
        // The GraphQL lookup now has an answer for these branches, so a direct record adds
        // nothing. The fetched copy also carries the checks and the review decision, which
        // a record taken at submit time cannot. A branch whose batch failed this time keeps
        // whatever record it had, as `byBranch` keeps its previous status.
        for (const branch of byBranch.keys()) {
          if (!failedBranches.has(branch)) {
            this.remembered.delete(branch);
          }
        }
        this.lastAttemptSucceeded = partialFailure === null;
        this.lastError = partialFailure;
        return this.cached();
      })
      .catch((error: unknown) => {
        this.lastAttemptSucceeded = false;
        this.lastError = this.availabilityReason() ?? errorMessage(error);
        // Keep serving the previous snapshot. A transient network failure should not
        // remove badges that were correct a moment ago.
        return this.cached();
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  private async fetch(branches: BranchTip[]): Promise<{
    byBranch: Map<string, PullRequestStatus>;
    failedBranches: Set<string>;
    partialFailure: string | null;
  }> {
    // A branch with no tip commit has nothing to look up.
    const findable = branches.filter(branch => branch.sha);
    const byBranch = new Map<string, PullRequestStatus>();
    let done = 0;
    const batches = chunk(findable, BRANCHES_PER_BATCH);
    // `BATCH_CONCURRENCY` batches run at a time. A failed round trip still costs only its
    // own page's branches, and the batches' requests are not all sent at once.
    const outcomes = await mapWithConcurrency(
      batches,
      BATCH_CONCURRENCY,
      async batch => {
        const output = await this.lookUp(batch);
        try {
          applyBatch(batch, output, byBranch);
        } catch (error: unknown) {
          this.log(`  → batch did not parse: ${errorMessage(error)}`);
          throw error;
        }
        done += batch.length;
        this.onProgress(done, findable.length);
      }
    );
    const failedBatches = batches.filter(
      (_, index) => outcomes[index]?.status === "rejected"
    );
    if (failedBatches.length && failedBatches.length === batches.length) {
      // A failure of every batch cannot be told apart from GitHub, or the network, being
      // down. The caller then keeps the previous snapshot, and does not report an empty
      // answer as the whole fetch.
      const rejected = outcomes.find(
        (outcome): outcome is PromiseRejectedResult =>
          outcome.status === "rejected"
      ) as PromiseRejectedResult;
      throw rejected.reason;
    }
    const failedBranches = new Set(
      failedBatches.flatMap(batch => batch.map(branch => branch.name))
    );
    const partialFailure = failedBranches.size
      ? (this.availabilityReason() ?? "A batch of branches failed to fetch.")
      : null;
    this.availability = { usable: true, reason: null };
    // A branch whose batch failed keeps the status that the previous snapshot had for it.
    // It does not lose its badge because this attempt's answer is only partial.
    const previous = this.cache?.byBranch;
    for (const batch of failedBatches) {
      for (const branch of batch) {
        const stale = previous?.get(branch.name);
        if (stale) {
          byBranch.set(branch.name, stale);
        }
      }
    }
    return { byBranch, failedBranches, partialFailure };
  }

  /**
   * Whether this GitHub supports stacked pull requests. A GitHub Enterprise Server without
   * the feature rejects the whole query over the one unknown field, which would lose every
   * badge. So the first such rejection turns the field off for the rest of the session.
   */
  private stacksSupported = true;

  /**
   * Run `lookupQuery` for one batch, without the stack fields where GitHub rejects them.
   *
   * `gh` fills in `{owner}` and `{repo}`, as `findPullRequests` in `#github/submit` explains.
   */
  private async lookUp(batch: BranchTip[]): Promise<string> {
    const ask = (withStacks: boolean) =>
      this.runGh(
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
        lookupQuery(batch, withStacks)
      );
    if (!this.stacksSupported) {
      return ask(false);
    }
    try {
      return await ask(true);
    } catch (error: unknown) {
      const detail = ghFailureDetail(error) || errorMessage(error);
      if (!detail.includes("stackEntry")) {
        throw error;
      }
      this.stacksSupported = false;
      this.log(
        "  → no stacked pull requests on this GitHub; asking without them"
      );
      return ask(false);
    }
  }

  /**
   * Read through `gh`, and record why the badges are missing when the read fails.
   *
   * `runGh` describes the failure and rethrows it. The caller keeps the previous snapshot on
   * screen, so the panel needs a sentence that explains the gap, although the user sees no
   * error. Every attempt also goes to `this.log`. The badge's own sentence, "GitHub did not
   * answer in time", cannot tell a slow query apart from a killed one, or from a short one
   * that still returned a 504. The log line below can.
   */
  private async runGh(args: string[], input?: string): Promise<string> {
    // The query itself is sent as `input`, never among these arguments, so every argument
    // here is short enough to log in full.
    const summary = args.join(" ");
    const startedAt = Date.now();
    this.log(`gh ${summary}`);
    try {
      const output = await spawnGh(args, {
        cwd: this.cwd,
        timeoutMilliseconds: FETCH_TIMEOUT_MILLISECONDS,
        ...(input === undefined ? {} : { input }),
      });
      this.log(`  → ok in ${Date.now() - startedAt}ms`);
      return output;
    } catch (error: unknown) {
      const kind = classifyGhFailure(error);
      const detail = ghFailureDetail(error) || errorMessage(error);
      this.log(
        `  → failed after ${Date.now() - startedAt}ms (${kind}): ${detail}`
      );
      this.availability = { usable: false, reason: describeFailure(error) };
      throw error;
    }
  }
}

/** `items`, `size` at a time, in order. A fetch reports its progress between these pages. */
function chunk<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    batches.push(items.slice(start, start + size));
  }
  return batches;
}

/**
 * `items.map(run)`, settled like `Promise.allSettled`, but with no more than `limit` calls
 * to `run` at once. A worker takes the next item as soon as its current item finishes, and
 * does not wait for every item in a fixed group to finish together.
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const outcomes = new Array<PromiseSettledResult<R>>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      try {
        outcomes[index] = {
          status: "fulfilled",
          value: await run(items[index]!),
        };
      } catch (reason: unknown) {
        outcomes[index] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  );
  return outcomes;
}

/** The fields that both lookups below read from every pull request node, except its rollup. */
const PULL_REQUEST_SUMMARY_FIELDS = `number state isDraft title url headRefName headRefOid reviewDecision`;

/**
 * The pull request's place in a stack. The fields go in the same query, so stack membership
 * needs no request of its own. Left out for a GitHub that has no such field. See
 * `PullRequestService.stacksSupported`.
 */
const STACK_FIELDS = `stackEntry { position stack { number size } }`;

/**
 * The rollup of the pull request's own head commit, which the by-name lookup reads beside
 * the summary fields.
 *
 * `commits(last: 1)` is the pull request's own head, and the rollup has to come from that
 * commit. GitHub has not necessarily run checks against the branch's local tip: an amend or
 * a rebase since the last push moves the local tip away from that head and does not move
 * the pull request. The by-commit lookup below already names that head directly. So its
 * nodes use `PULL_REQUEST_SUMMARY_FIELDS` and read the rollup once from the commit object,
 * and do not ask for it again per pull request.
 */
const PULL_REQUEST_HEAD_ROLLUP = `commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;

/**
 * One GraphQL query that looks up every branch in `batch` at once, in two ways: `n{index}`
 * by name, and `c{index}` by tip commit. Both are exact, structured lookups, so a branch
 * with no match on either resolves to an empty list or `null` and not to an error.
 * `applyBatch` reads the answer defensively and does not assume that a match is present.
 *
 * `orderBy` is required on both lookups. Without it, GitHub lists a branch name's pull
 * requests, and a commit's associated pull requests, oldest first. So `first: 3` on a name
 * reused by four closed pull requests and one open one returns the three oldest closed
 * ones and drops the open one. On a commit that a later-created pull request also
 * contains, newest first keeps that pull request's own entry inside the page. Oldest first
 * would fill the page with older pull requests that only contain the same commit.
 */
function lookupQuery(batch: BranchTip[], withStacks: boolean): string {
  const summary = withStacks
    ? `${PULL_REQUEST_SUMMARY_FIELDS} ${STACK_FIELDS}`
    : PULL_REQUEST_SUMMARY_FIELDS;
  const aliases = batch
    .map(
      (branch, index) => `
  n${index}: pullRequests(headRefName: ${JSON.stringify(branch.name)}, states: [OPEN, CLOSED, MERGED], orderBy: { field: CREATED_AT, direction: DESC }, first: ${PULL_REQUESTS_PER_BRANCH}) {
    nodes { ${summary}
    ${PULL_REQUEST_HEAD_ROLLUP} }
  }
  c${index}: object(oid: ${JSON.stringify(branch.sha)}) {
    ... on Commit {
      statusCheckRollup { state }
      associatedPullRequests(first: ${PULL_REQUESTS_PER_BRANCH}, orderBy: { field: CREATED_AT, direction: DESC }) {
        nodes { ${summary} }
      }
    }
  }`
    )
    .join("");
  return `query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) {${aliases}\n} }`;
}

/** A node's `stackEntry`, or null when the pull request is in no stack or the field is absent. */
function readStack(value: unknown): PullRequestStack | null {
  const entry = asRecord(value);
  const stack = asRecord(entry?.stack);
  if (
    typeof entry?.position !== "number" ||
    typeof stack?.number !== "number" ||
    typeof stack.size !== "number"
  ) {
    return null;
  }
  return { number: stack.number, position: entry.position, size: stack.size };
}

/** A pull request node's own head rollup, from its `commits(last: 1)` field. */
function nodeChecks(
  entry: Record<string, unknown>
): PullRequestStatus["checks"] {
  const commits = asArray(asRecord(entry.commits)?.nodes);
  const commit = asRecord(asRecord(commits[0])?.commit);
  return rollupState(commit?.statusCheckRollup);
}

/** Read `lookupQuery(batch)`'s answer into `byBranch`, keyed by `batch`'s own branches. */
function applyBatch(
  batch: BranchTip[],
  output: string,
  byBranch: Map<string, PullRequestStatus>
): void {
  const repository = asRecord(
    asRecord(asRecord(JSON.parse(output))?.data)?.repository
  );
  batch.forEach((branch, index) => {
    const commit = asRecord(repository?.[`c${index}`]);
    const byName = asArray(asRecord(repository?.[`n${index}`])?.nodes).map(
      value => {
        const entry = asRecord(value);
        return { entry, checks: entry ? nodeChecks(entry) : null };
      }
    );
    // `associatedPullRequests` returns every pull request that contains the commit anywhere
    // in its history, not only the one that the commit heads. A lower branch's tip is also
    // inside every pull request stacked on top of it. The filter keeps only the node whose
    // own head is this exact commit. That node's rollup is the commit object's own rollup,
    // which was read once above and not per pull request.
    const commitChecks = rollupState(commit?.statusCheckRollup);
    const byCommit = asArray(asRecord(commit?.associatedPullRequests)?.nodes)
      .filter(value => asRecord(value)?.headRefOid === branch.sha)
      .map(value => ({ entry: asRecord(value), checks: commitChecks }));
    for (const { entry, checks } of [...byName, ...byCommit]) {
      if (!entry) {
        continue;
      }
      const status: PullRequestStatus = {
        number: typeof entry.number === "number" ? entry.number : 0,
        state: typeof entry.state === "string" ? entry.state : "",
        isDraft: entry.isDraft === true,
        title: typeof entry.title === "string" ? entry.title : "",
        url: typeof entry.url === "string" ? entry.url : "",
        headSha: typeof entry.headRefOid === "string" ? entry.headRefOid : "",
        reviewDecision:
          typeof entry.reviewDecision === "string"
            ? entry.reviewDecision
            : null,
        checks,
        stack: readStack(entry.stackEntry),
      };
      // A branch can have several pull requests over time (reopened, or closed and then
      // replaced). Prefer an open one, or else the highest number, which is the newest.
      const existing = byBranch.get(branch.name);
      if (!existing || preferPullRequest(status, existing)) {
        byBranch.set(branch.name, status);
      }
    }
  });
}

/** Turn a `gh` failure into a sentence that says what to do about it. */
function describeFailure(error: unknown): string {
  switch (classifyGhFailure(error)) {
    case "missing":
      return "The gh CLI is not installed, so pull request status is unavailable.";
    case "no-github-remote":
      return "This repository has no GitHub remote, so pull request status does not apply.";
    case "unauthenticated":
      return "The gh CLI is not authenticated. Run `gh auth login` to see pull request status.";
    case "unreachable":
      return "GitHub did not answer the pull request query in time. Try again in a moment.";
    default: {
      const detail = ghFailureDetail(error).split("\n")[0];
      return detail
        ? `Could not read pull request status: ${detail}`
        : "Could not read pull request status.";
    }
  }
}

/**
 * One enum field of a rollup entry, upper-cased for comparison.
 *
 * A value that is not a string becomes the empty string, which is what an absent field
 * already yields, and does not go through `String()`. Every comparison below is against a
 * GitHub enum name, so a value that is not a string names no outcome. `String()` here
 * turned an object into `"[object Object]"`, a truthy value that matched no case. A check
 * with an unreadable conclusion then counted as decided and not as running.
 */
function upperCaseField(value: unknown): string {
  return typeof value === "string" ? value.toUpperCase() : "";
}

/**
 * Maps `Commit.statusCheckRollup.state` to the badge's own three-way result.
 *
 * The state is GitHub's own rollup of every check and status on the commit, already reduced
 * to one enum. So reading it takes one enum comparison, and no result has to be built from
 * every check run and status context on the commit.
 *
 * Exported for the tests. `EXPECTED` is a check that has not started, which counts the same
 * as one that is still running.
 */
export function rollupState(rollup: unknown): PullRequestStatus["checks"] {
  const state = upperCaseField(asRecord(rollup)?.state);
  if (state === "SUCCESS") {
    return "success";
  }
  if (state === "FAILURE" || state === "ERROR") {
    return "failure";
  }
  if (state === "PENDING" || state === "EXPECTED") {
    return "pending";
  }
  return null;
}

/** Prefer an open pull request, then the highest number, which is the newest. */
function preferPullRequest(
  candidate: PullRequestStatus,
  existing: PullRequestStatus
): boolean {
  const openness = (status: PullRequestStatus) =>
    status.state === "OPEN" ? 1 : 0;
  if (openness(candidate) !== openness(existing)) {
    return openness(candidate) > openness(existing);
  }
  return candidate.number > existing.number;
}
