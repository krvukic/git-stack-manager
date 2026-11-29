/**
 * Reads the whole smartlog snapshot in a fixed number of git invocations, however many
 * branches or fork bases exist.
 *
 * The naive form of this read runs one `git show`, one `merge-base`, and one
 * `rev-list --count` per fork base. It also runs separate calls for the repo root, user
 * email, trunk detection, HEAD, and branch tips. On a stack with three bases, that is
 * roughly twenty processes for a single refresh. The following three batching steps reduce
 * it to five:
 *
 *   1. `for-each-ref` reads HEAD, every local branch tip, and the trunk candidates (with
 *      their subject and date) in one pass. So trunk detection runs no extra command.
 *      `%(symref)` resolves `origin/HEAD` without the separate `symbolic-ref` call, and the
 *      candidate fallback becomes a lookup in the result, not a probe per candidate.
 *   2. `log --boundary` emits the fork bases alongside the local commits. So each base's
 *      subject and date arrive with the history walk, not from a `git show` per base.
 *   3. One `rev-list --left-right --count` per base answers "is it on trunk?" and "how far
 *      behind the tip?" together. A zero left-count means that every commit reachable from
 *      the base is also reachable from trunk. That is exactly ancestry, so
 *      `merge-base --is-ancestor` becomes redundant.
 *
 * `status --porcelain=v2 --branch` then supplies the working-copy state, which
 * `#git/statusParser` parses. `rev-parse` supplies the repo root. `config` supplies the user
 * email together with each branch's draft choice (`#git/branchDraft`). The shape of the
 * result lives in `#git/snapshot`.
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { readRepositoryConfig } from "#git/branchDraft";
import { FIELD_SEPARATOR, GitRunner, RECORD_SEPARATOR } from "#git/runner";
import {
  BaseInfo,
  BranchSync,
  CommitRef,
  ConflictState,
  RawCommit,
  RawData,
  RemoteDivergence,
} from "#git/snapshot";
import { parseStatus } from "#git/statusParser";
import { requireSupportedGit } from "#git/version";

/** Trunk candidates, most authoritative first, when `origin/HEAD` is not a symref. */
const TRUNK_CANDIDATES = [
  "refs/remotes/origin/main",
  "refs/remotes/origin/master",
  "refs/heads/main",
  "refs/heads/master",
];

/**
 * The prefix of the temporary branches that rebase creates on fork points. The branches
 * must be under refs/heads for `rebase --update-refs` to track them, so the reader filters
 * them out. Otherwise the graph would draw them as branch pills.
 */
const INTERNAL_BRANCH_PREFIX = "gsm-rebase/";

type RefRow = {
  refName: string;
  sha: string;
  symref: string;
  subject: string;
  authorDate: string;
  upstream: string;
  /** `%(upstream:track,nobracket)`: "ahead 2", "behind 1, ahead 3", "gone", or "". */
  track: string;
  /** Absolute path of the worktree that has this ref checked out, or "" for none. */
  worktreePath: string;
};

/**
 * One `for-each-ref` that covers HEAD, local branches, and trunk candidates.
 *
 * `--include-root-refs` makes the query return HEAD. The flag is also why git 2.45 is the
 * floor. An older git rejects the flag and fails the *whole* query, so the graph would have
 * no branch pills, no sync badges, and no detected trunk. `requireSupportedGit` reports that
 * case as a version error.
 */
async function readRefs(
  git: GitRunner,
  trunkOverride?: string
): Promise<RefRow[]> {
  const patterns = [
    "HEAD",
    "refs/heads",
    "refs/remotes/origin/HEAD",
    ...TRUNK_CANDIDATES,
    ...(trunkOverride ? [toFullRef(trunkOverride)] : []),
  ];
  const format = [
    "%(refname)",
    "%(objectname)",
    "%(symref)",
    "%(contents:subject)",
    "%(authordate:iso-strict)",
    "%(upstream:short)",
    "%(upstream:track,nobracket)",
    "%(worktreepath)",
  ].join(FIELD_SEPARATOR);
  // Git silently skips a pattern that matches nothing, so listing candidates that do not
  // exist costs nothing. No probe per candidate is needed.
  const output = await git.tryRun([
    "for-each-ref",
    "--include-root-refs",
    `--format=${format}`,
    ...patterns,
  ]);
  if (output === null) {
    return [];
  }
  return output
    .split("\n")
    .filter(Boolean)
    .map(line => {
      // Defaults, not assertions. A row that was cut off partway yields empty strings, and
      // an empty `refName` fails every `refs/heads/` test below. So a malformed row drops
      // out, and no `undefined` arrives typed as `string`.
      const [
        refName = "",
        sha = "",
        symref = "",
        subject = "",
        authorDate = "",
        upstream = "",
        track = "",
        worktreePath = "",
      ] = line.split(FIELD_SEPARATOR);
      return {
        refName,
        sha,
        symref,
        subject,
        authorDate,
        upstream,
        track,
        worktreePath,
      };
    });
}

/**
 * The commit that each local branch's remote-tracking ref is on, in one `for-each-ref`.
 *
 * `%(upstream:track)` in `readRefs` counts commits on either side and names neither tip. The
 * tip is what tells a rebase apart from a push made elsewhere. The upstream names are known
 * only once `readRefs` returns, so this is a second read and not more patterns on the first.
 * It runs beside the history walk, and does not run when no branch tracks a remote branch of
 * its own.
 */
async function readUpstreamTips(
  git: GitRunner,
  refs: RefRow[],
  trunkRef: string | null
): Promise<Map<string, string>> {
  const upstreams = new Set(
    refs
      .filter(
        ref =>
          ref.refName.startsWith("refs/heads/") &&
          ref.upstream.includes("/") &&
          ref.upstream !== trunkRef &&
          ref.track !== "gone"
      )
      .map(ref => `refs/remotes/${ref.upstream}`)
  );
  const tips = new Map<string, string>();
  if (!upstreams.size) {
    return tips;
  }
  const output = await git.tryRun([
    "for-each-ref",
    `--format=%(refname:short)${FIELD_SEPARATOR}%(objectname)`,
    ...upstreams,
  ]);
  for (const line of (output ?? "").split("\n")) {
    const [name, sha] = line.split(FIELD_SEPARATOR);
    if (name && sha) {
      tips.set(name, sha);
    }
  }
  return tips;
}

/** Expand a user-supplied ref (`origin/main`, `main`) into a full ref name. */
function toFullRef(ref: string): string {
  if (ref.startsWith("refs/")) {
    return ref;
  }
  return ref.includes("/") ? `refs/remotes/${ref}` : `refs/heads/${ref}`;
}

/**
 * Read the ahead/behind counts out of `%(upstream:track,nobracket)`, whose forms
 * are "", "gone", "ahead 3", "behind 1", or "ahead 3, behind 1".
 */
function parseTrack(name: string, upstream: string, track: string): BranchSync {
  const gone = track === "gone";
  const ahead = /ahead (\d+)/.exec(track)?.[1];
  const behind = /behind (\d+)/.exec(track)?.[1];
  return {
    name,
    upstream: upstream || null,
    ahead: ahead ? parseInt(ahead, 10) : 0,
    behind: behind ? parseInt(behind, 10) : 0,
    gone,
  };
}

/** Strip the ref namespace for display: refs/remotes/origin/main -> origin/main. */
function toShortRef(refName: string): string {
  return refName.replace(/^refs\/remotes\//, "").replace(/^refs\/heads\//, "");
}

function resolveTrunk(refs: RefRow[], trunkOverride?: string): RefRow | null {
  const byRefName = new Map(refs.map(ref => [ref.refName, ref]));
  if (trunkOverride) {
    return byRefName.get(toFullRef(trunkOverride)) ?? null;
  }

  // origin/HEAD is a symref to the default branch. Follow it when it exists.
  const originHead = byRefName.get("refs/remotes/origin/HEAD");
  if (originHead?.symref) {
    const target = byRefName.get(originHead.symref);
    if (target) {
      return target;
    }
    // The symref points at a ref that the query did not request (a default branch that is
    // not main or master). Report trunk under the symref's name, with the tip metadata that
    // the origin/HEAD row carries.
    return { ...originHead, refName: originHead.symref };
  }
  for (const candidate of TRUNK_CANDIDATES) {
    const ref = byRefName.get(candidate);
    if (ref) {
      return ref;
    }
  }
  return null;
}

type TrunkBranch = {
  name: string;
  /** How the branch compares to the ref that it tracks. For trunk, that is how far behind it is. */
  sync: BranchSync;
  /** The commit that the branch points at, with the subject and date from the ref read. */
  tip: CommitRef;
};

/**
 * The local branch that reaches trunk, for the trunk row's Goto.
 *
 * Trunk is normally a remote ref, and `git switch origin/main` detaches HEAD and does not
 * put you on main. So the row needs the local branch. When trunk is already a local ref,
 * that ref is the branch.
 *
 * Tracking identifies trunk only while exactly one branch tracks it. A branch made with
 * `git switch -c` from a remote ref inherits that ref as its upstream, so every feature
 * branch cut from `origin/main` also tracks `origin/main`. Once a second tracker exists,
 * tracking cannot tell which branch is trunk. Taking the first tracker then picked
 * whichever branch sorted first, `dev/feature` ahead of `main`, so Goto on the
 * `origin/main` row checked out an unrelated feature branch. The name match handles that
 * case, and it is also what a fresh clone looks like before its first push.
 *
 * The result carries the branch's own sync and tip, because the history walk never reaches
 * them: a trunk branch that is behind its remote has no local commits.
 *
 * `resolveTrunkBranch` does not check whether another worktree holds the branch.
 * `heldBranches` holds that answer for every branch, so the trunk row and the commit rows
 * read the same map.
 *
 * Runs no extra git command, because every ref row already carries `%(upstream:short)` and
 * `%(upstream:track)`.
 */
function resolveTrunkBranch(
  refs: RefRow[],
  trunk: RefRow | null
): TrunkBranch | null {
  if (!trunk) {
    return null;
  }
  const resolved = (ref: RefRow): TrunkBranch => ({
    name: toShortRef(ref.refName),
    sync: parseTrack(toShortRef(ref.refName), ref.upstream, ref.track),
    tip: { sha: ref.sha, subject: ref.subject, authorDate: ref.authorDate },
  });
  if (trunk.refName.startsWith("refs/heads/")) {
    return resolved(trunk);
  }
  const trunkShort = toShortRef(trunk.refName);
  const locals = refs.filter(ref => ref.refName.startsWith("refs/heads/"));
  const tracking = locals.filter(ref => ref.upstream === trunkShort);
  if (tracking.length === 1) {
    return resolved(tracking[0]!);
  }
  const tail = trunkShort.split("/").slice(1).join("/");
  const named = locals.find(ref => toShortRef(ref.refName) === tail);
  return named ? resolved(named) : null;
}

/**
 * Place the local trunk branch on trunk, as `describeBases` places a fork base.
 *
 * Usually runs no git command. A branch on the tip needs no count, and a branch that tracks
 * the trunk ref already carries its counts in `%(upstream:track)`. Only a branch that tracks
 * another ref costs one `rev-list`, such as under a trunk override that names another remote.
 */
async function locateTrunkBranch(
  git: GitRunner,
  trunkBranch: TrunkBranch | null,
  trunkRef: string | null,
  trunkTip: CommitRef | null
): Promise<BaseInfo | null> {
  if (!trunkBranch || !trunkRef || !trunkTip) {
    return null;
  }
  const { sync, tip } = trunkBranch;
  if (tip.sha === trunkTip.sha) {
    return { ...tip, onTrunk: true, distanceToTrunkTip: 0 };
  }
  if (sync.upstream === trunkRef && !sync.gone) {
    return sync.ahead
      ? { ...tip, onTrunk: false, distanceToTrunkTip: -1 }
      : { ...tip, onTrunk: true, distanceToTrunkTip: sync.behind };
  }
  const counts = await git.tryRun([
    "rev-list",
    "--left-right",
    "--count",
    `${tip.sha}...${trunkRef}`,
  ]);
  const [ahead = -1, behind = -1] = (counts ?? "")
    .split(/\s+/)
    .map(value => parseInt(value, 10));
  return ahead === 0
    ? { ...tip, onTrunk: true, distanceToTrunkTip: behind }
    : { ...tip, onTrunk: false, distanceToTrunkTip: -1 };
}

/**
 * Place HEAD on trunk when no other row draws its commit.
 *
 * The walk covers HEAD, so a HEAD that the walk did not return is reachable from trunk. When
 * that commit is not the tip, a fork base, or the trunk branch's commit, no row drew it. A
 * `git checkout` of an old trunk sha, or a branch cut there with no commits yet, left
 * "You are here" off the graph. Costs one `rev-list --count`, and only in that state.
 */
async function locateHead(
  git: GitRunner,
  head: HeadState,
  refs: RefRow[],
  walk: BoundaryWalk,
  trunkRef: string | null,
  trunkTip: CommitRef | null,
  trunkBranch: TrunkBranch | null
): Promise<BaseInfo | null> {
  if (
    !trunkRef ||
    head.sha === trunkTip?.sha ||
    head.sha === trunkBranch?.tip.sha ||
    walk.boundaries.has(head.sha) ||
    walk.commits.some(commit => commit.sha === head.sha)
  ) {
    return null;
  }
  const headRow = refs.find(ref => ref.refName === "HEAD");
  const [meta, count] = await Promise.all([
    headRow
      ? {
          sha: head.sha,
          subject: headRow.subject,
          authorDate: headRow.authorDate,
        }
      : readCommitRef(git, head.sha),
    git.tryRun(["rev-list", "--count", `${head.sha}..${trunkRef}`]),
  ]);
  const distance = parseInt(count ?? "", 10);
  return Number.isNaN(distance)
    ? null
    : { ...meta, onTrunk: true, distanceToTrunkTip: distance };
}

type HeadState = {
  sha: string;
  branch: string | null;
};

async function readHead(git: GitRunner, refs: RefRow[]): Promise<HeadState> {
  const headRow = refs.find(ref => ref.refName === "HEAD");
  if (headRow) {
    return {
      sha: headRow.sha,
      branch: headRow.symref ? toShortRef(headRow.symref) : null,
    };
  }
  // An unborn HEAD points at a branch with no commit, so no ref row exists for it.
  const sha = (await git.tryRun(["rev-parse", "HEAD"])) ?? "";
  if (!sha) {
    return { sha: "", branch: null };
  }
  const branch = await git.tryRun(["symbolic-ref", "--short", "-q", "HEAD"]);
  return { sha, branch: branch || null };
}

const COMMIT_FORMAT =
  ["%H", "%P", "%an", "%ae", "%aI", "%s", "%B"].join(FIELD_SEPARATOR) +
  RECORD_SEPARATOR;

type BoundaryWalk = {
  commits: RawCommit[];
  /** Fork bases, keyed by sha. They are the boundary rows of the same walk. */
  boundaries: Map<string, CommitRef>;
};

/**
 * Walk local-only history. `--boundary` appends the excluded parents (the fork
 * bases) to the same output, so their subject and date need no follow-up call.
 * `%m` marks each row: ">" for a commit in the range, "-" for a boundary.
 */
async function walkLocalCommits(
  git: GitRunner,
  trunkRef: string | null,
  branchesAtSha: Map<string, string[]>,
  syncsAtSha: Map<string, BranchSync[]>
): Promise<BoundaryWalk> {
  // --author-date-order, not --topo-order. Both keep parents after children, but topo
  // order breaks ties between siblings by committer date. A reword rebuilds the commit
  // with commit-tree, which keeps the author date and sets the committer date to "now".
  // Under topo order, the new committer date moves the edited branch above the siblings
  // that it forked beside. The author date holds across the rewrite, so siblings keep
  // their relative order.
  const output = await git.tryRun([
    "log",
    "--author-date-order",
    "--boundary",
    `--format=%m${FIELD_SEPARATOR}${COMMIT_FORMAT}`,
    "--branches",
    "HEAD",
    ...(trunkRef ? ["--not", trunkRef] : []),
  ]);

  const commits: RawCommit[] = [];
  const boundaries = new Map<string, CommitRef>();
  if (output === null) {
    return { commits, boundaries };
  }

  for (const record of output.split(RECORD_SEPARATOR)) {
    const trimmed = record.replace(/^\n/, "");
    if (!trimmed.trim()) {
      continue;
    }
    const [
      marker,
      sha = "",
      parents = "",
      authorName = "",
      authorEmail = "",
      authorDate = "",
      subject = "",
      body,
    ] = trimmed.split(FIELD_SEPARATOR);
    // Every map downstream keys on the sha, so a record that lost it is unusable.
    if (!sha) {
      continue;
    }
    if (marker === "-") {
      boundaries.set(sha, { sha, subject, authorDate });
      continue;
    }
    commits.push({
      sha,
      parents: parents ? parents.split(" ") : [],
      authorName,
      authorEmail,
      authorDate,
      subject,
      body: (body ?? "").replace(/\n+$/, ""),
      branches: branchesAtSha.get(sha) ?? [],
      branchSyncs: syncsAtSha.get(sha) ?? [],
    });
  }
  return { commits, boundaries };
}

/**
 * Locate each fork base relative to trunk with one command per base.
 * `rev-list --left-right --count base...trunk` prints "ahead<TAB>behind". A zero ahead-count
 * means that the base is an ancestor of trunk, and the behind-count is the distance to the
 * tip. That one pair of numbers replaces a `merge-base --is-ancestor` and a
 * `rev-list --count` per base.
 */
async function describeBases(
  git: GitRunner,
  commits: RawCommit[],
  boundaries: Map<string, CommitRef>,
  trunkRef: string | null
): Promise<BaseInfo[]> {
  const localShas = new Set(commits.map(commit => commit.sha));
  const baseShas = new Set<string>();
  for (const commit of commits) {
    for (const parent of commit.parents) {
      if (!localShas.has(parent)) {
        baseShas.add(parent);
      }
    }
  }

  return Promise.all(
    [...baseShas].map(async sha => {
      const known = boundaries.get(sha);
      // A boundary row covers every base of a normal walk. Fall back only when
      // the walk was skipped (no trunk) and the base never appeared.
      const meta = known ?? (await readCommitRef(git, sha));
      if (!trunkRef) {
        return { ...meta, onTrunk: false, distanceToTrunkTip: -1 };
      }
      const counts = await git.tryRun([
        "rev-list",
        "--left-right",
        "--count",
        `${sha}...${trunkRef}`,
      ]);
      if (counts === null) {
        return { ...meta, onTrunk: false, distanceToTrunkTip: -1 };
      }
      // `-1` is this function's own "unknown", the same value that the two failure paths
      // above return. So a truncated count means a base that cannot be located, not a base
      // at distance zero.
      const [ahead = -1, behind = -1] = counts
        .split(/\s+/)
        .map(value => parseInt(value, 10));
      const onTrunk = ahead === 0;
      return { ...meta, onTrunk, distanceToTrunkTip: onTrunk ? behind : -1 };
    })
  );
}

async function readCommitRef(git: GitRunner, sha: string): Promise<CommitRef> {
  const output = await git.tryRun([
    "show",
    "-s",
    `--format=%s${FIELD_SEPARATOR}%aI`,
    sha,
  ]);
  const [subject, authorDate] = (output ?? "").split(FIELD_SEPARATOR);
  return { sha, subject: subject ?? "", authorDate: authorDate ?? "" };
}

/**
 * Describe an interrupted rebase. Only called when `status` reported unmerged
 * entries, so the clean case costs nothing.
 *
 * Git keeps the rebase state in files under the `rebase-merge` directory, not in a ref that
 * a command can query, so this function reads the files directly.
 * `git rev-parse --git-path` resolves the directory correctly inside a linked worktree,
 * where it is not `.git/rebase-merge`.
 */
async function readConflictState(
  git: GitRunner,
  unmergedFiles: string[]
): Promise<ConflictState | null> {
  const stateDirectory = await git.tryRun([
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "rebase-merge",
  ]);
  // Unmerged files with no rebase in progress mean a plain `git merge` conflict, which
  // this extension does not handle.
  if (!stateDirectory || !existsSync(stateDirectory)) {
    return null;
  }

  const readState = (name: string): string | null => {
    try {
      return readFileSync(join(stateDirectory, name), "utf8").trim();
    } catch {
      return null;
    }
  };
  const headName = readState("head-name");
  return {
    branch:
      headName && headName !== "detached HEAD" ? toShortRef(headName) : null,
    unmergedFiles,
    step: parseInt(readState("msgnum") ?? "0", 10) || 0,
    totalSteps: parseInt(readState("end") ?? "0", 10) || 0,
  };
}

export async function readRawData(
  git: GitRunner,
  trunkOverride?: string
): Promise<RawData> {
  // Independent reads run concurrently, and each is one process either way. The version
  // check runs beside them and not before them, so it adds no wait. When the check rejects,
  // its message replaces the empty ref read that an old git would produce.
  const [, repoRoot, config, refs, statusOutput] = await Promise.all([
    requireSupportedGit(git),
    git.run(["rev-parse", "--show-toplevel"]),
    readRepositoryConfig(git),
    readRefs(git, trunkOverride),
    git
      .tryRun(["status", "--porcelain=v2", "--branch", "-z"])
      .then(output => output ?? ""),
  ]);

  const status = parseStatus(statusOutput);
  const trunk = resolveTrunk(refs, trunkOverride);
  const trunkRef = trunk ? toShortRef(trunk.refName) : null;
  const trunkTip = trunk
    ? { sha: trunk.sha, subject: trunk.subject, authorDate: trunk.authorDate }
    : null;
  const trunkBranch = resolveTrunkBranch(refs, trunk);

  const head = status.headSha
    ? { sha: status.headSha, branch: status.headBranch }
    : await readHead(git, refs);

  const branchesAtSha = new Map<string, string[]>();
  const syncsAtSha = new Map<string, BranchSync[]>();
  const heldBranches = new Map<string, string>();
  for (const ref of refs) {
    if (!ref.refName.startsWith("refs/heads/")) {
      continue;
    }
    const branch = toShortRef(ref.refName);
    if (branch.startsWith(INTERNAL_BRANCH_PREFIX)) {
      continue;
    }
    // A branch checked out in this worktree can always be reached. Only another worktree
    // blocks it.
    if (ref.worktreePath && ref.worktreePath !== repoRoot) {
      heldBranches.set(branch, ref.worktreePath);
    }
    const names = branchesAtSha.get(ref.sha);
    if (names) {
      names.push(branch);
    } else {
      branchesAtSha.set(ref.sha, [branch]);
    }
    const sync = parseTrack(branch, ref.upstream, ref.track);
    const syncs = syncsAtSha.get(ref.sha);
    if (syncs) {
      syncs.push(sync);
    } else {
      syncsAtSha.set(ref.sha, [sync]);
    }
  }

  // Everything that the repository-wide reads return. An empty repository has all of it,
  // as any other repository does. Only the history walk below differs between the two.
  const common = {
    repoRoot,
    repoName: repoRoot.split("/").filter(Boolean).pop() ?? repoRoot,
    userEmail: config.userEmail,
    branchDrafts: config.branchDrafts,
    trunkRef,
    trunkTip,
    trunkBranch: trunkBranch?.name ?? null,
    heldBranches,
    trunkBranchSync: trunkBranch?.sync ?? null,
    headBranch: head.branch,
    uncommitted: status.uncommitted,
    divergences: new Map<string, RemoteDivergence>(),
  };
  if (!head.sha) {
    return {
      ...common,
      upstreamTips: new Map(),
      trunkBranchCommit: null,
      headCommit: null,
      headSha: "",
      commits: [],
      bases: [],
      conflict: null,
    };
  }

  // Started before the walk is awaited, so the two run concurrently.
  const upstreamTipsRead = readUpstreamTips(git, refs, trunkRef);
  const walk = await walkLocalCommits(git, trunkRef, branchesAtSha, syncsAtSha);
  const { commits, boundaries } = walk;
  const [bases, trunkBranchCommit, headCommit, conflict, upstreamTips] =
    await Promise.all([
      describeBases(git, commits, boundaries, trunkRef),
      locateTrunkBranch(git, trunkBranch, trunkRef, trunkTip),
      locateHead(git, head, refs, walk, trunkRef, trunkTip, trunkBranch),
      status.hasUnmerged
        ? readConflictState(
            git,
            status.uncommitted
              .filter(file => file.status === "U")
              .map(file => file.path)
          )
        : Promise.resolve(null),
      upstreamTipsRead,
    ]);

  return {
    ...common,
    upstreamTips,
    trunkBranchCommit,
    headCommit,
    headSha: head.sha,
    commits,
    bases,
    conflict,
  };
}
