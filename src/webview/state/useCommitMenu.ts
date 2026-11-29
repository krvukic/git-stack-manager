/**
 * The right-click menu's contents for a commit.
 *
 * The menu is built from the model and is not fixed, because the entries that apply depend
 * on the commit. A commit with a branch gets Submit. A commit whose branch has an open pull
 * request gets the `gh stack` section. A stopped rebase replaces the rebase entries with an
 * explanation and does not hide them.
 */
import type { RenderModel, UIBranch, UICommit } from "#ui/renderModel";
import type { MenuItem } from "../components/ContextMenu";
import {
  countDescendants,
  findCommit,
  rebaseRefusal,
  stackBaseSha,
  stackBranchesUpTo,
  stackStop,
  submitMode,
  submitTarget,
  type RebaseRefusal,
} from "../model/commits.mjs";
import type { CommitActions } from "./useCommitActions";

/** The commit actions that the menu runs, taken unchanged from `useCommitActions`. */
export type CommitMenuActions = Pick<
  CommitActions,
  | "gotoCommit"
  | "copySha"
  | "copyBranchName"
  | "linkStack"
  | "unstack"
  | "adoptRemote"
  | "deleteBranch"
  | "submitCommit"
  | "submitStack"
  | "openSplit"
  | "foldCommit"
  | "runRebase"
>;

/**
 * One **Copy branch name** entry per branch on the commit, or none when the commit has no
 * branch.
 *
 * The entry is absent and not dimmed when the commit has no branch, as Submit is. The refused
 * **Delete branch** entries below are the other case, and `deleteItems` says why they stay.
 *
 * `copyBranchItems` appends the name only when the commit has more than one branch, where the
 * entries would otherwise be identical. With one branch, the label has no name and the
 * description holds it, as Copy commit hash does with its sha.
 */
function copyBranchItems(
  commit: UICommit,
  actions: CommitMenuActions
): MenuItem[] {
  const branches = (commit.branchDetails ?? []).map(branch => branch.name);
  return branches.map(name => ({
    label:
      branches.length > 1 ? `Copy branch name ${name}` : "Copy branch name",
    description: `Copy ${name} to the clipboard`,
    run: () => void actions.copyBranchName(name),
  }));
}

/**
 * One **Delete branch** entry per branch on the commit, each with its own refusal.
 *
 * Each refused branch keeps its entry, which names the reason, as the rebase entries do. A
 * branch with no entry at all reads as a bug in the menu. The host always refuses trunk, so
 * `main` never gets a runnable entry.
 */
function deleteItems(commit: UICommit, actions: CommitMenuActions): MenuItem[] {
  return (commit.branchDetails ?? []).map(branch =>
    branch.deletionRefusal
      ? {
          label: `Delete branch ${branch.name} — ${branch.deletionRefusal}`,
        }
      : {
          label: `Delete branch ${branch.name}`,
          description:
            "Remove the local branch. Its commits stay in the reflog, and Undo puts the branch back",
          run: () => void actions.deleteBranch(branch.name),
        }
  );
}

/**
 * The remote that a layer tracks, so the label can name it and not say "the remote". Null on
 * a layer that tracks nothing. The entry still applies there, because the layers above it may
 * track theirs.
 */
function remoteOf(branch: UIBranch): string | null {
  return branch.sync?.upstream?.split("/")[0] ?? null;
}

/** "this commit", or "this commit + 2 above": what a rebase rooted at `sha` moves. */
function movingSet(model: RenderModel, sha: string, root: string): string {
  const above = countDescendants(model, sha) - 1;
  return above ? `${root} + ${above} above` : root;
}

/**
 * A rebase entry, dimmed with its reason when the model already shows that the host would
 * refuse it. `stays` names the destination in the two reasons.
 */
function rebaseItem(
  label: string,
  description: string,
  refusal: RebaseRefusal | null,
  stays: string,
  run: () => void
): MenuItem {
  if (refusal === "moves-destination") {
    return { label: `${label} — ${stays} is one of its descendants` };
  }
  if (refusal === "already-there") {
    return { label: `${label} — already on ${stays}` };
  }
  return { label, description, run };
}

/**
 * The four rebases: onto and from the checked-out commit, onto trunk, and onto the stack base.
 *
 * All four walk the graph, so each one moves a fork above its root, with every branch on it.
 *
 * The first two need a second commit, so the checked-out commit's own menu leaves them out.
 */
function rebaseItems(
  model: RenderModel,
  commit: UICommit,
  actions: CommitMenuActions
): MenuItem[] {
  const moving = movingSet(model, commit.sha, "this commit");
  const items: MenuItem[] = [];

  if (!commit.isHead && model.headSha) {
    const head = findCommit(model, model.headSha);
    items.push(
      rebaseItem(
        "Rebase this commit and its descendants onto checked-out commit",
        `Re-parent ${moving} on the commit you are on, without a fetch.`,
        rebaseRefusal(model, commit, model.headSha),
        "the checked-out commit",
        () =>
          void actions.runRebase(commit.sha, {
            kind: "commit",
            sha: model.headSha,
          })
      ),
      head
        ? rebaseItem(
            "Rebase checked-out commit and its descendants onto this commit",
            `Re-parent ${movingSet(model, head.sha, "the commit you are on")} on this one, without a fetch.`,
            rebaseRefusal(model, head, commit.sha),
            "this commit",
            () =>
              void actions.runRebase(head.sha, {
                kind: "commit",
                sha: commit.sha,
              })
          )
        : {
            // A trunk commit does not belong to this checkout, so a rebase must not move it.
            label:
              "Rebase checked-out commit and its descendants onto this commit — the checked-out commit is on trunk",
          }
    );
  }

  const base = stackBaseSha(model, commit);
  items.push(
    {
      label: "Rebase this commit and its descendants onto trunk tip",
      description: `Fetch ${model.trunkRef || "trunk"}, then replay ${moving} on its tip. That includes every commit above this one, stacked or not.`,
      run: () => void actions.runRebase(commit.sha, { kind: "trunk" }),
    },
    rebaseItem(
      "Rebase this commit and its descendants onto stack base",
      `Re-parent ${moving} on the commit this stack forked from, without pulling in newer trunk commits.`,
      base ? rebaseRefusal(model, commit, base) : null,
      "the stack base",
      () => void actions.runRebase(commit.sha, { kind: "base" })
    )
  );
  return items;
}

export function commitMenuItems(
  model: RenderModel,
  commit: UICommit,
  actions: CommitMenuActions
): MenuItem[] {
  const items: MenuItem[] = [{ head: `${commit.shortSha} ${commit.subject}` }];

  if (!commit.isHead) {
    // The separator closes Goto's section and does not open Copy's. So the HEAD row, which
    // has no Goto, gets no hairline directly under the heading.
    items.push(
      { label: "Goto", run: () => void actions.gotoCommit(commit) },
      { separator: true }
    );
  }
  // These entries come before the conflict return. Copying a sha during a stopped rebase is
  // as safe as at any other time, and a stopped rebase is the state that a reader most wants
  // to quote.
  items.push(
    {
      label: "Copy commit hash",
      description: `Copy the full sha, ${commit.sha}, to the clipboard`,
      run: () => void actions.copySha(commit),
    },
    ...copyBranchItems(commit, actions)
  );

  if (model.conflict) {
    // A rebase already holds the working copy. A second rebase would fail deep inside git
    // with a confusing message.
    items.push(
      { separator: true },
      { label: "Rebase — finish the conflict first" }
    );
    return items;
  }

  const submittable = submitTarget(commit);
  if (submittable) {
    const mode = submitMode(submittable);
    items.push(
      { separator: true },
      mode.kind === "closed"
        ? {
            label: `Submit ${submittable.name} as new pull request`,
            description: `#${mode.number} is closed, and Submit leaves it closed. Push the branch and open a new pull request beside it, from this commit message. Reopen #${mode.number} on GitHub instead to keep using it`,
            run: () => void actions.submitCommit(commit, true),
          }
        : {
            label:
              mode.kind === "update"
                ? `Submit ${submittable.name} → #${mode.number}`
                : `Submit ${submittable.name} as pull request`,
            description:
              "Push the branch and set the pull request title and body from this commit message",
            run: () => void actions.submitCommit(commit),
          }
    );
    const layers = stackBranchesUpTo(model, commit);
    const stop = stackStop(model, layers);
    if (layers.length > 1) {
      items.push(
        stop?.index === 0
          ? {
              label: `Submit stack — ${stop.branch}'s pull request #${stop.number} is closed`,
            }
          : {
              label: `Submit stack — ${layers.length} branches up to ${submittable.name}`,
              description: `Submit each branch from the bottom up, so every pull request has its base on GitHub, then link the pull requests as a stack${stop ? `. Stops at ${stop.branch}, whose pull request #${stop.number} is closed` : ""}`,
              run: () => void actions.submitStack(commit),
            }
      );
    }
  }

  items.push(
    { separator: true },
    {
      label: "Split into two commits…",
      description: "Choose which changes go in the first commit",
      run: () => void actions.openSplit(commit),
    },
    {
      label: "Fold into the commit below",
      description: "Combine this commit with its parent, keeping both messages",
      run: () => void actions.foldCommit(commit),
    },
    { separator: true },
    ...rebaseItems(model, commit, actions)
  );

  // The section is about the stack's pull requests, so it needs one to act on.
  const published = (commit.branchDetails ?? []).find(
    detail => detail.pullRequest?.state === "OPEN"
  );
  if (published) {
    const link = published.stackLink;
    const stack = published.pullRequest?.stack;
    items.push(
      { separator: true },
      { head: "gh stack" },
      link?.refusal || !link
        ? { label: `Link stack — ${link?.refusal ?? "no open pull request"}` }
        : {
            label: `Link stack — ${link.count} pull requests`,
            description:
              "Run gh stack link to make GitHub link this stack's pull requests in the order that the tree draws them, then set each one's title and body from its commit message. Pushes no code",
            run: () => void actions.linkStack(published.name),
          },
      ...(stack
        ? [
            {
              label: `Unstack #${stack.number}`,
              description: `Run gh stack unstack ${stack.number} to dissolve this stack on GitHub. The pull requests stay open, each with the base it has`,
              run: () => void actions.unstack(published.name),
            },
          ]
        : []),
      {
        // The opposite direction to the rebases above. Those replay local commits, and this
        // entry takes the commits that the remote already has. Once GitHub restacks a stack, the
        // remote has the correct copy, and a local replay reaches the same trees under new
        // shas, which the next submit then force-pushes over every branch.
        label: "Take GitHub's version",
        description: `Fetch ${remoteOf(published) ?? "the remote"}, then point every branch of this stack at the commit that its remote branch has, where GitHub's restack left it once a lower pull request merged. This pushes nothing, Undo puts the branches back, and a branch with work that the remote does not have stays where it is`,
        run: () => void actions.adoptRemote(published.name),
      }
    );
  }

  const deletions = deleteItems(commit, actions);
  if (deletions.length) {
    // Last, and after a separator. These are the only entries here that remove a ref and do
    // not move one, so they come below the entries that a reader clicks most.
    items.push({ separator: true }, ...deletions);
  }
  return items;
}
