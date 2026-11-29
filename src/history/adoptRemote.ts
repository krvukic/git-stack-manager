/**
 * `adoptRemote` moves each layer of a stack onto the commit that its remote already holds.
 *
 * GitHub restacks a stack whenever one of its pull requests merges: GitHub retargets the new bottom
 * pull request at the trunk, then force-pushes every remaining branch onto the squash commit. A
 * checkout that has only fetched since that restack still points at the pre-rebase commits, so
 * `stackStatus` reports that GitHub is newer, and the remote holds the commits that the pull
 * requests name. A local rebase reaches those same trees under new shas, and a submit then
 * force-pushes all of them, which restarts each check and marks the review comments outdated.
 * `adoptRemoteStack` takes the remote's commits instead, and pushes nothing.
 *
 * Two refusals make the action safe to run. `inspectReplacement` finds each local commit that
 * the remote neither held nor has a copy of, so each commit that it reports exists nowhere
 * else. It leaves trunk's own commits out. A layer that a local rebase moved onto a newer trunk
 * carries those commits, and they belong to trunk rather than to the layer. Without that
 * exclusion, the check refuses the half-finished restack that this module repairs. The second
 * refusal compares the commit messages, because a reword leaves the change identical, and a
 * copy is judged by its change alone.
 *
 * One `update-ref --stdin` batch moves every layer, and each update names the sha that the
 * preceding ref read returned, so `update-ref` refuses the whole batch when a branch has moved
 * since then. The checked-out layer stays out of that batch. Its working copy has to move with
 * the branch, so `git reset` moves that layer on its own. The undo checkpoint that the caller
 * takes covers both writes.
 */
import { shortSha } from "#core/values";
import { inspectReplacement } from "#git/lostCommits";
import {
  FIELD_SEPARATOR,
  GitError,
  GitRunner,
  RECORD_SEPARATOR,
} from "#git/runner";

const COMMAND = "adopt remote";

export type AdoptLayer = {
  branch: string;
  localSha: string;
  /** Remote-tracking ref that the branch moves onto, in short form: `origin/feature`. */
  remoteRef: string;
  remoteSha: string;
};

export type SkippedLayer = {
  branch: string;
  /** Why the layer stays where it is, phrased for the message that reports it. */
  reason: string;
};

export type AdoptOutcome = {
  /** Branches moved onto their remote's commit, bottom to top. */
  moved: string[];
  /** Branches whose remote already held the commit that the branch was on. */
  current: string[];
  /** Layers with no remote commit to adopt, each carrying the reason. */
  skipped: SkippedLayer[];
  /** The layer HEAD was on, whose working copy moved with it. Null when HEAD was elsewhere. */
  checkedOut: string | null;
};

type LayerRef = {
  branch: string;
  localSha: string;
  /** Empty when the branch tracks nothing. */
  remoteRef: string;
  /** Null when the branch tracks a ref that this checkout does not have. */
  remoteSha: string | null;
  /** The upstream is configured, and the remote-tracking ref for it is gone. */
  gone: boolean;
};

/** The commit that each remote-tracking ref points at, keyed by short ref name. */
async function readRemoteShas(
  git: GitRunner,
  refs: string[]
): Promise<Map<string, string>> {
  if (!refs.length) {
    return new Map();
  }
  const output = await git.run([
    "for-each-ref",
    `--format=%(refname:short)${FIELD_SEPARATOR}%(objectname)`,
    ...refs.map(ref => `refs/remotes/${ref}`),
  ]);
  const shas = new Map<string, string>();
  for (const line of output.split("\n").filter(Boolean)) {
    const [ref, sha] = line.split(FIELD_SEPARATOR);
    if (ref && sha) {
      shas.set(ref, sha);
    }
  }
  return shas;
}

/**
 * The commit that every layer is on, and the commit that its remote is on, bottom to top.
 *
 * Runs two ref reads, not a `rev-parse` per layer. The last step re-orders the rows into the
 * stack's own order, because `for-each-ref` sorts by ref name, and a ref name does not give a
 * layer's place in the stack.
 */
async function readLayerRefs(
  git: GitRunner,
  branches: string[]
): Promise<LayerRef[]> {
  const format = [
    "%(refname:short)",
    "%(objectname)",
    "%(upstream:short)",
    "%(upstream:track,nobracket)",
  ].join(FIELD_SEPARATOR);
  const output = await git.run([
    "for-each-ref",
    `--format=${format}`,
    ...branches.map(branch => `refs/heads/${branch}`),
  ]);
  const rows = new Map<string, Omit<LayerRef, "branch" | "remoteSha">>();
  for (const line of output.split("\n").filter(Boolean)) {
    const [branch = "", localSha = "", remoteRef = "", track = ""] =
      line.split(FIELD_SEPARATOR);
    rows.set(branch, { localSha, remoteRef, gone: track === "gone" });
  }
  const remoteShas = await readRemoteShas(
    git,
    [...rows.values()].map(row => row.remoteRef).filter(Boolean)
  );
  return branches.flatMap(branch => {
    const row = rows.get(branch);
    if (!row) {
      return [];
    }
    return [
      { branch, ...row, remoteSha: remoteShas.get(row.remoteRef) ?? null },
    ];
  });
}

/** Every commit message on the remote's side of a layer, without trunk's own. */
async function remoteMessages(
  git: GitRunner,
  layer: AdoptLayer,
  trunkRefs: string[]
): Promise<Set<string>> {
  const output = await git.run(
    ["log", `--format=%B${RECORD_SEPARATOR}`, "--ignore-missing", "--stdin"],
    {
      input: `${[layer.remoteSha, ...trunkRefs.map(ref => `^${ref}`)].join("\n")}\n`,
    }
  );
  return new Set(output.split(RECORD_SEPARATOR).map(message => message.trim()));
}

/**
 * Refuse the whole action when any layer would lose something, naming the layer and what to do.
 *
 * Called before the first ref moves. Checks every layer and does not stop at the first, so one
 * refusal names every layer that blocks the move, not one layer per attempt.
 */
async function requireNothingToLose(
  git: GitRunner,
  movers: AdoptLayer[],
  trunkRefs: string[]
): Promise<void> {
  const refusals: string[] = [];
  for (const layer of movers) {
    const { lost, copies } = await inspectReplacement(git, {
      kept: `refs/remotes/${layer.remoteRef}`,
      dropped: layer.localSha,
      trunkRefs,
    });
    if (lost.length) {
      const named = lost
        .map(commit => `${shortSha(commit.sha)} “${commit.subject}”`)
        .join(", ");
      refusals.push(
        `${layer.branch} holds ${lost.length} commit(s) that ${layer.remoteRef} does not: ${named} — submit or move them first`
      );
      continue;
    }
    if (!copies.length) {
      continue;
    }
    const messages = await remoteMessages(git, layer, trunkRefs);
    if (copies.some(commit => !messages.has(commit.message))) {
      refusals.push(
        `${layer.branch} and ${layer.remoteRef} carry the same changes under different commit messages, so the move would replace the local wording — submit ${layer.branch} first`
      );
    }
  }
  if (refusals.length) {
    throw new GitError(`${refusals.join(". ")}. Nothing was changed.`, COMMAND);
  }
}

/** Distinct remotes that the layers track, so one fetch covers each remote. */
function remotesOf(layers: LayerRef[]): string[] {
  const remotes = new Set<string>();
  for (const layer of layers) {
    const remote = layer.remoteRef.split("/")[0];
    if (remote) {
      remotes.add(remote);
    }
  }
  return [...remotes];
}

/**
 * Point every layer of a stack at the commit that its remote holds.
 *
 * The fetch comes first, and the second ref read comes after it. Before a fetch, a remote-tracking
 * ref still holds whatever the previous fetch left, so a move onto those commits would put the
 * stack on commits that GitHub replaced hours ago.
 */
export async function adoptRemoteStack(
  git: GitRunner,
  branches: string[],
  trunkRefs: string[],
  headBranch: string | null
): Promise<AdoptOutcome> {
  git.step("fetch");
  for (const remote of remotesOf(await readLayerRefs(git, branches))) {
    await git.run(["fetch", remote]);
  }
  const layers = await readLayerRefs(git, branches);

  const skipped: SkippedLayer[] = [];
  const current: string[] = [];
  const movers: AdoptLayer[] = [];
  for (const layer of layers) {
    if (!layer.remoteRef) {
      skipped.push({
        branch: layer.branch,
        reason: "it tracks no remote branch",
      });
      continue;
    }
    if (layer.gone || !layer.remoteSha) {
      skipped.push({
        branch: layer.branch,
        reason: `${layer.remoteRef} no longer exists`,
      });
      continue;
    }
    if (layer.remoteSha === layer.localSha) {
      current.push(layer.branch);
      continue;
    }
    movers.push({ ...layer, remoteSha: layer.remoteSha });
  }

  await requireNothingToLose(git, movers, trunkRefs);

  git.step("move");
  const headLayer = movers.find(layer => layer.branch === headBranch);
  const batch = movers.filter(layer => layer !== headLayer);
  if (batch.length) {
    await git.run(["update-ref", "--stdin", "-z"], {
      input: batch
        .map(
          layer =>
            `update refs/heads/${layer.branch}\0${layer.remoteSha}\0${layer.localSha}\0`
        )
        .join(""),
    });
  }
  if (headLayer) {
    // `--keep` and not `--hard`: `git reset --keep` refuses a reset that would overwrite an
    // edited file, where `--hard` discards the edit. That covers the one dirty file that the
    // caller's clean-tree check could miss.
    await git.run(["reset", "--keep", headLayer.remoteSha]);
  }

  return {
    moved: movers.map(layer => layer.branch),
    current,
    skipped,
    checkedOut: headLayer?.branch ?? null,
  };
}
