# Design notes

This extension *computes* every history edit and does not replay it as a patch. It works out each
commit's new content first, then writes that content with `commit-tree` and one atomic ref update.
That is why reword, absorb, fold, and split cannot conflict, need no checkout, and leave the working
copy alone. Each module's header explains its own mechanism. This document covers what the mechanism
means for you.

**Rebase** (`src/history/rebase.ts`) delegates to `git rebase --update-refs`, so one rebase moves a
whole stack, with no loop over branches. Two of git's behaviours force a workaround. `--update-refs`
silently skips the branch that HEAD is on, and it tracks refs under `refs/heads` only on the single
chain that it replays. So the implementation detaches HEAD first and puts temporary `gsm-rebase/<n>`
markers on fork points. A conflict stops the replay and leaves git's own state for you to resolve. A
forked stack can stop with chains still queued, so rebase records the remaining chains in a journal
and resumes them after **Continue rebase**.

**Absorb** (`src/history/absorbPlacement.ts`) works out which commit each hunk belongs to. It
deliberately does not use `git blame`. `git blame` cannot see lines that were deleted midway up a
stack, so it misplaces any hunk that spans such a deletion. Absorb leaves the changes that it cannot
place confidently **in the working copy** and reports `"7 of 9 changes absorbed"`, which makes a
re-run safe. It never places an added, deleted, or renamed file, a binary, or a symbolic link,
because none of those has line ownership in a usable form. Absorb walks down from HEAD, so a stack
branch has to be checked out.

Absorb carries each change through **every commit above** the one it lands in, up to the top of the
stack, including commits above HEAD and on branches that fork off the stack. The rebuild recreates
those commits on their rewritten parents. A commit that kept its old tree would put the absorbed
lines back, which would undo the change one commit up. So a line-level three-way merge
(`carryChange`) produces the new copies. Absorb is still free of conflicts. Before it writes
anything, it declines a file whose change overlaps a later commit's edit, and leaves that change in
the working copy with the reason.

**Commit and amend-into** (`src/history/commit.ts`) take an explicit path list, because the tree's
checkboxes exist to choose what goes in. Two of git's behaviours shape the implementation. A
pathspec commit ignores whatever else is staged and leaves it staged, so the commit can run against
a dirty index without saving and restoring it. `git commit -- <path>` rejects a path that git does
not yet track, so commit runs `git add` on every selected path first. `git add` also stages a
deletion, so one code path covers modify, add, and delete.

A new commit can also **start a branch** (`src/history/createBranch.ts`), and on trunk it has to. A
commit advances whatever branch HEAD is on, so a commit made on `main` leaves the work on the one
branch that a protected remote refuses a push to. Moving the work off `main` again needs a reset,
and this extension offers no button for one. A detached HEAD is worse, because only the reflog
reaches the commit.

`git switch --create` runs *before* the commit and not after. It moves no file and leaves the index
untouched, so both commit paths work unchanged against a dirty working copy. Creating the branch
afterwards would mean moving the trunk branch back off the new commit. When the commit then fails (a
hook that rejects it is the ordinary case), the extension puts HEAD back and removes the branch.
Otherwise the reader is left on an empty branch, and the trunk that they started on is nowhere on
screen.

One function owns both the rule and its wording, and `RenderModel.commitNeedsBranch` carries that
wording to the form. The form reads that field to know whether to require a branch, and prints its
sentence unchanged. `deletionRefusal` already uses the same split.

**Choosing lines** (`src/history/partialSelection.ts`) follows Sapling. Every changed line starts
chosen, so a selection records the lines that are left out, and a file taken whole sends nothing. A
pathspec commit takes each path whole from the working tree. So when a selection has a partly chosen
file, `src/history/chosenChanges.ts` commits it from a scratch index. The index starts as HEAD.
`git add` stages the chosen paths, so clean filters and modes apply. A blob rebuilt from the file's
two blobs then replaces each partly chosen file. Nothing writes the working tree, so the lines that
are left out stay exactly where they were.

A selection names a line by its side and number, because two lines can carry identical text. Those
numbers belong to one diff, so each file's choice carries a fingerprint of that diff. The host
refuses a stale fingerprint and changes nothing. The webview asks for fingerprints after every
refresh. It puts a file whose diff changed back to whole, because committing the old numbers would
leave out a different line.

Amend into HEAD is git's own `commit --amend`. No commit below HEAD can use it, because `--amend`
rewrites HEAD's parentage and would orphan the descendants. So `amendIntoAncestor` gives each commit
from the target up its own copy of every changed file, and `rebuildStack` recreates the commits. A
file that no later commit touched takes the new content everywhere. A text file that a later commit
edited goes line by line through `amendPlacement`, which puts the change in the target and leaves
each later commit exactly its own lines. `amendPlacement` refuses a change that would rewrite a
later commit's line, and names that commit. An earlier amend grafted the whole working file into the
target, which put the later commit's edit in the target and let the later commit revert it.

The target has to be an ancestor of HEAD. Working-copy content belongs only in a commit that the
working copy descends from. A graft into another branch puts the change in two places at once,
because the checkout that clears the working copy reads HEAD, and HEAD never received the change.
Sapling has the same rule, and its `amend` only ever targets the commit that you are on.

**Fold** keeps the upper commit's tree, which already contains both changes. **Split** gives the
second commit the original tree, so whatever the first commit does not take is what remains for the
second. The pair ends exactly where the single commit did.

**Undo** (`src/history/undo.ts`) restores the refs that an edit moved, so one implementation covers
every command, and no command needs an undo of its own. It never changes your working copy.
Restoring refs recovers the history, and reverting your uncommitted edits to get there would be
worse than the problem. If a branch moved outside the extension since the edit, undo refuses and
changes nothing. Undo keeps checkpoints in memory, so they last for the session.

**Activity** (`src/ui/activity.ts`) is tracked on the host, because only the host sees all of the
work. The pull request fetch inside a Submit stack, the read after a file save, and each step of a
rebase are work that no button in the webview started. Each operation reports its start, its steps,
and its end. A step reaches the registry through the store that already collects an action's
commands. `GitRunner` keeps that store in `AsyncLocalStorage`, which follows the await chain, so
`git.step("push b")` deep inside Submit stack needs no callback passed down through the functions
above it. The extension host posts each event to the webview. The web host has no such channel,
because a request gets one response. So the web host writes the events to one long-lived
`GET /api/events` as server-sent events. The same stream carries a beat every five seconds, and the
page gives up on a request only once the server has been silent for fifteen. A Submit stack that
runs for a minute used to be reported as a dead server.

The end of an operation carries what the **Activity panel** keeps: the operation's commands, how
long it ran, and why it failed. A reply carried the commands before, and a failed action threw
before its reply was built, so its commands were lost exactly when a reader needed them. The reply
now names only the operation, and the webview files the message that it shows for that reply under
the same entry. In the browser host, the reply and the end event travel on two connections and can
arrive in either order. So the webview files a message under an operation that is still running in
the same way as under one that has ended. The pull request fetch records each attempt's command,
duration, and outcome among its operation's commands. VS Code's output channel held them before, and
the browser host now shows them too.

The registry also **queues writes**. Nothing else serialises them. The host handles each message as
it arrives, and the right-click menu and the keyboard ignore the buttons' busy flags. So two
rewrites could interleave, with one undo checkpoint taken inside another, or two operations of one
kind sharing a scratch index. Every write already passes through `Controller.logged`, so the queue
is a promise chain there, and no call site changes. A read changes nothing and runs beside the write
that is running, which leaves one race. A read that began before a write can return after the
write's own model, and repaint the older state. So the controller numbers each read when it starts,
the model carries the number, and the webview keeps the model with the higher number.

**Pull request data** has two costs, one free and one around a second. Sync state is free, because
`%(upstream:track)` is already part of the ref read, so "has unsubmitted changes" adds no git
command. Pull request status needs a `gh pr list` that takes about a second, which is comparable to
the whole rest of the read. So it never runs in the render path. One call covers every branch, the
cache holds the result for a minute, and the first paint uses whatever the cache holds. With a
missing `gh`, a non-GitHub remote, or an unauthenticated CLI, the tree shows no badges, because a
plain git repository is a supported case.

That one call names the branches on screen, and does not ask for the repository's newest 200 pull
requests. On a monorepo, the unscoped form exceeds GitHub's GraphQL time budget and returns HTTP
504, so no badge ever arrives. The unscoped form also misses any pull request that has dropped out
of the newest 200, which on a busy repository takes days.

Each branch contributes its tip commit as a second search term, because a name alone cannot find
every pull request. Sapling and `gh stack` push under a server-side branch name that they choose, so
a local `dev/playwright_readme` becomes `pr26403`. No lookup by name can match that, and the commit
reads unsubmitted long after its pull request merged. The sha finds the pull request whatever the
remote branch was called. GitHub's `head:` qualifier also matches by prefix, so `head:main` returns
`main-refactor` too. So the lookup filters the response against the names that it asked for, and
does not trust the response as it arrives.

The sha can find a pull request that the branch name cannot. So the badge reads **no local
upstream** and not "not submitted" when a pull request exists for the commit. The branch tracks
nothing here, but the work has plainly been submitted.

A stack is two separate things, and each has one source. The branches that make up a stack come from
the graph. A branch belongs with the branch that its commits are on, and `stackChain` reads that
from the snapshot. The pull requests that GitHub links come from GitHub, through `stackEntry` on
each pull request in the query that already reads pull request status. The extension keeps no record
of its own and reads none of `gh stack`'s, so no file can disagree with either source after a
rebase.

**Linking** (`src/github/stackLink.ts`) passes pull request numbers to `gh stack link`, never branch
names, because that command pushes a branch that it is given by name, and a link here pushes
nothing. `planStackLink` chooses the calls from what the pull request query already returned, and
its rules come from running the command against a real stack. `gh stack link` creates a stack,
appends to one that the list starts with, and refuses a list that drops a linked pull request or
reorders them. So the plan appends wherever GitHub's stack leads the list in order, makes no call
where every pull request is already linked that way, and dissolves a stack first only when no append
reaches the order. The model carries the same plan as a preview per branch. So the menu dims Link
stack with the planner's own reason, and holds no second copy of the rule.

**The stack status** (`src/github/stackStatus.ts`) replaces the sync badge on every branch of a
stack, because that badge misleads exactly when stacks are in use. `%(upstream:track)` counts the
commits on each side, and a rebased branch is ahead and behind in the same way as a branch that
someone else pushed to. Three commits distinguish the two: the local tip, the commit that the
remote-tracking ref is on, and the pull request's head. If the last two match, GitHub has not moved
since the last fetch, and only the checkout moved. If they differ, GitHub moved, with or without the
checkout. The pull request head already arrives with the badges, so the comparison needs no fetch.
The remote-tracking commit costs one `for-each-ref`, which the reader starts before it awaits the
history walk, so the two run side by side.

A branch that the last fetch left both ahead and behind needs one more fact, because three states
look alike there: a local rebase, GitHub's restack under a local rebase, and a teammate's push.
`Repository.read` calls `inspectReplacement`, the test that Submit runs before it pushes, so the
status promises only what Submit does. The result costs a few git processes per branch, so the
repository caches it under the three commits that it depends on: the local tip, the remote commit,
and trunk's tip. So a restack is inspected once, not once per file save.

**Submit** (`src/github/submit.ts`) exists because pushing and describing a change are two separate
things on GitHub. The push updates the branch, and GitHub sets the pull request's title and body
once, at creation, from whatever the commit message said then. So an amended message plus a force
push leaves the pull request with the old message, and nothing on screen shows it. Submit always
writes the message to the pull request, the subject to the title and the remainder to the body, and
does not trust the push to carry it. Submit is one button and not a "push code" and "push message"
pair, because two buttons can disagree and that disagreement is the bug.

Submit's push uses `--force-with-lease` **and** `--force-if-includes`. The lease alone is not enough
here. The lease compares against the remote-tracking ref, and this extension's own fetch (every
rebase onto trunk does one) has already moved that ref past a teammate's commit. With only the
lease, that push reports "forced update" and the teammate's work is gone. `--force-if-includes` also
requires that this checkout has seen the commits being replaced, which makes git reject that push.
Submit names the refspec explicitly and passes `-u`, because the branch that it submits is usually
not the checked-out one. Without `-u` that branch would end up with no upstream, and the tree would
still read "not submitted" after a successful push.

`--force-if-includes` checks only whether the branch's reflog reaches the remote commit, and
**GitHub's restack** makes commits that no reflog holds. When a pull request in a stack merges,
GitHub rebases the branches above it on the server. So git refuses a push that would lose nothing.
Submit assumes one author per branch, whose checkout is the source of truth, so Submit runs the
check that git cannot. `inspectReplacement` (`src/git/lostCommits.ts`) tests whether each commit
that the branch never held is a copy, and compares trees to do it. A patch identifier does not work
for this, because it hashes the diff's context lines, so a trunk change beside the commit's own
change gives the two copies different identifiers. When every such commit is a copy, the push names
the inspected commit in its lease, and the server accepts the push only while the branch still
points there. A commit that is not a copy stops the push, and the refusal names the commit and its
author.

The fetch that brings GitHub's commits in is scoped. Submit's one lookup already returns each pull
request's head, so Submit fetches only the branches whose head differs from the remote-tracking ref,
together with trunk, which the restack put them on. When the server rejects a push because the
branch moved since then, Submit fetches that branch and inspects it once more.

Submit opens a pull request in the state that the branch's **draft choice** names, and leaves the
state of an open one alone, as Sapling's submit does. Git config stores the choice, as
`branch.<name>.gsm-draft`, for three reasons: both hosts read the same value, `git branch -m` moves
it with the branch, and `git branch -D` removes it. Submit stack needs the choice per branch, which
is why the choice is stored at all. The read costs no extra process, because `#git/branchDraft` asks
for the choices and `user.email` in one `git config --get-regexp`, where the repository read used to
ask for the email alone.

Submit leaves a **closed pull request** closed. Closing a pull request is a decision about its
branch. `gh pr create` checks only for an open pull request, so a submit that looked for open ones
alone would force-push the branch and open a second pull request beside the closed one. So Submit's
one lookup reads every state, and Submit refuses a branch whose newest pull request is closed before
it pushes anything. A merged pull request does not count, because a submit after a merge is a new
round of work. **Submit as new pull request** is the override, and it needs no record of its own.
The pull request that it opens becomes the newest, so the closed one stops counting. The
alternative, an unlink stored in git config like the draft choice, would add state that exists only
in this checkout. Submit stack stops at a branch whose pull request is closed, because the branches
above it target that branch.

That lookup is one GraphQL query for all the branches that it is given, with one
`pullRequests(headRefName:)` alias per branch. Submit stack gives it every branch before the first
push. `gh pr list --head` takes one branch per process, so the same lookup through it costs a round
trip of about half a second per branch, one after another. Each result is still valid when its
branch's turn comes, because nothing that Submit stack pushes or opens below a branch changes what
GitHub holds under that branch's name.
