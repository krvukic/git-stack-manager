# Design notes

Every history edit here is *computed* rather than replayed as a patch: each commit's new content is
worked out up front, then written with `commit-tree` and one atomic ref update. That is why reword,
absorb, fold, and split cannot conflict, need no checkout, and leave the working copy alone. Each
module's header explains its own mechanism; this document covers what that means for you.

**Rebase** (`src/history/rebase.ts`) delegates to `git rebase --update-refs`, so one rebase carries
a whole stack rather than a loop over branches. Two of git's behaviours force a workaround:
`--update-refs` silently skips the branch HEAD is on, and it tracks refs under `refs/heads` only on
the single chain it replays. The implementation therefore detaches HEAD first and plants temporary
`gsm-rebase/<n>` markers on fork points. A conflict stops the replay and leaves git's own state for
you to resolve. Because a forked stack can stop with chains still queued, rebase journals the
remainder and resumes it after *Continue*.

**Absorb** (`src/history/absorbPlacement.ts`) works out which commit each hunk belongs to. It
deliberately does not use `git blame`, which cannot see lines deleted midway up a stack and so
misplaces any hunk spanning that seam. Absorb leaves the changes it cannot place confidently **in
the working copy** and reports `"7 of 9 changes absorbed"`, which is what makes a re-run safe. It
never places an added, deleted, or renamed file, a binary, or a symbolic link, because none of those
has line ownership in a usable form. Absorb walks down from HEAD, so a stack branch has to be
checked out.

Absorb carries each change through **every commit above** the one it lands in, up to the top of the
stack, including commits above HEAD and on branches that fork off the stack. The rebuild recreates
those commits on their rewritten parents, and one that kept its old tree would put the absorbed
lines back, undoing the change one commit up. Their new copies come from a line-level three-way
merge (`carryChange`). Absorb stays free of conflicts all the same: it declines a file whose change
overlaps a later commit's edit before it writes anything, and leaves that change in the working
copy with the reason.

**Commit and amend-into** (`src/history/commit.ts`) take an explicit path list, because the tree's
checkboxes exist to choose what goes in. Two of git's behaviours shape it. A pathspec commit ignores
whatever else is staged and leaves it staged, which lets the commit run against a dirty index
without saving and restoring it. And `git commit -- <path>` rejects a path git does not yet track,
so commit `git add`s every selected path first, which also stages a deletion and so covers modify,
add, and delete on one code path.

A new commit can also **start a branch** (`src/history/createBranch.ts`), and on trunk it has to.
A commit advances whatever branch HEAD is on, so one made on `main` leaves the work on the single
branch a protected remote refuses a push to. Moving it off again needs a reset, and this extension
offers no button for one. A detached HEAD is the same problem one step worse: nothing but the
reflog reaches the commit.

`git switch --create` runs *before* the commit rather than after. It moves no file and leaves the
index untouched, so both commit paths work against a dirty working copy unchanged. Creating the
branch afterwards would instead mean moving the trunk branch back off the new commit. A commit that
then fails (a rejecting hook is the ordinary case) puts HEAD back and removes the branch, or the
reader is left on an empty branch with the trunk they started on nowhere on screen.

One function owns both the rule and its wording, and `RenderModel.commitNeedsBranch` carries that
wording to the form. The form reads that field to know whether to insist, and prints its sentence
unchanged — the same split `deletionRefusal` already uses.

**Choosing lines** (`src/history/partialSelection.ts`) follows Sapling: every changed line starts
chosen, so a selection records the lines left out, and a file taken whole sends nothing. A pathspec
commit takes each path whole from the working tree, so `src/history/chosenChanges.ts` commits a
selection with any partly chosen file from a scratch index instead. The index starts as HEAD,
`git add` stages the chosen paths so clean filters and modes apply, and a blob rebuilt from the
file's two blobs replaces each partly chosen file. Nothing writes the working tree, so the lines
left out stay exactly where they were.

A selection names a line by its side and number, because two lines can carry identical text. Those
numbers belong to one diff, so each file's choice carries a fingerprint of that diff.
The host refuses a stale fingerprint with nothing changed. The webview asks for fingerprints after
every refresh and puts a file whose diff moved back to whole, since committing the old numbers
would leave out a different line.

Amend into HEAD is git's own `commit --amend`. No commit below HEAD can use it, since `--amend`
rewrites HEAD's parentage and would orphan the descendants. `amendIntoAncestor` therefore gives
each commit from the target up its own copy of every changed file, and `rebuildStack` recreates
them. A file no later commit touched takes the new content everywhere. A text file a later commit
edited goes line by line through `amendPlacement`, which puts the change in the target and leaves
each later commit exactly its own lines. `amendPlacement` refuses a change that would rewrite a
later commit's line, naming that commit. An earlier amend grafted the whole working file into the
target, which put the later commit's edit in the target and let the later commit revert it.

The target has to be an ancestor of HEAD. Working-copy content only makes sense in a commit the
working copy descends from: a graft sideways into another branch puts the change in two places at
once, because the checkout that clears the working copy reads HEAD, which never received it. Sapling
has the same rule, and its `amend` only ever targets the commit you are on.

**Fold** keeps the upper commit's tree, which already contains both changes. **Split** gives the
second commit the original tree, so whatever the first does not take is by definition what remains.
The pair therefore ends exactly where the single commit did.

**Undo** (`src/history/undo.ts`) restores the refs an edit moved, so it works for every command
rather than one at a time. It never touches your working copy: restoring refs recovers the history,
and reverting your uncommitted edits to get there would be worse than the problem. If a branch moved
outside the extension since the edit, undo refuses and changes nothing. Checkpoints live in memory,
so they last for the session.

**Activity** (`src/ui/activity.ts`) is tracked on the host, because only the host sees all of
the work: the pull request fetch inside a Submit stack, the read after a file save, and each step
of a rebase are work that no button in the webview started. Each operation reports its start, its
steps, and its end. A step reaches the registry through the store that already collects an
action's commands: `GitRunner` keeps it in `AsyncLocalStorage`, which follows the await chain, so
`git.step("push b")` deep inside Submit stack needs no callback threaded through the functions
above it. The extension host posts each event to the webview. The web host has no such channel,
since a request answers once, so it writes the events to one long-lived `GET /api/events` as
server-sent events. The same stream carries a beat every five seconds, and the page gives up on
a request only once the server has been silent for fifteen: a Submit stack that runs for a minute
used to be reported as a dead server.

The end of an operation carries what the **Activity panel** keeps: its commands, how long it
ran, and why it failed. A reply carried the commands before, and a failed action threw before its
reply was built, so its commands were lost exactly when a reader needed them. The reply now names
only the operation, and the webview files the message it shows for that reply under the same
entry. In the browser host the reply and the end event travel on two connections and can arrive
in either order, so a message is filed under an operation that is still running as readily as
under one that has ended. The pull request fetch records each attempt's command, duration, and
outcome among its operation's commands, where VS Code's output channel held them before, so the
browser host shows them too.

The registry also **queues writes**. Nothing else serialises them: the host handles each
message as it arrives, and the right-click menu and the keyboard ignore the buttons' busy flags.
Two rewrites could therefore interleave, with one undo checkpoint taken inside another, or two
operations of one kind sharing a scratch index. Every write already passes through
`Controller.logged`, so the queue is a promise chain there, with no change at a call site. A
read changes nothing and runs beside the write in flight, which leaves one race: a read that
began before a write can answer after the write's own model, and repaint the older state. Each
read is numbered when it starts, the model carries the number, and the webview keeps the higher
one.

**Pull request data** has two costs, one free and one around a second. Sync state is free, because
`%(upstream:track)` is already part of the ref read, so "has unsubmitted changes" adds no git
command. Pull request status needs a ~1s `gh pr list`, comparable to the whole rest of the read, so
it never runs in the render path: one call covers every branch, the cache holds the result for a
minute, and the first paint uses whatever the cache holds. A missing `gh`, a non-GitHub remote, or
an unauthenticated CLI all degrade to "no badges", since a plain git repository is a supported case.

That one call names the branches on screen rather than asking for the repository's newest 200 pull
requests. On a monorepo the unscoped form exceeds GitHub's GraphQL time budget and answers HTTP 504,
so no badge ever arrives. The unscoped form also misses any pull request that has dropped out of the
newest 200, which on a busy repository takes days.

Each branch contributes its tip commit as a second search term, because a name alone cannot find
every pull request. Sapling and `gh stack` push under a server-side branch of their own choosing, so
a local `dev/playwright_readme` becomes `pr26403`. No name-keyed lookup can match that, and the
commit reads unsubmitted long after its pull request merged. The sha finds it whatever the remote
branch was called. GitHub's `head:` qualifier also matches by prefix, so `head:main` returns
`main-refactor` too; the lookup filters the response against the names it asked for rather than
trusting it.

For the same reason, the badge reads **no local upstream** rather than "not submitted" when a pull
request exists for the commit. The branch tracks nothing here, but the work has plainly been
submitted.

A stack is two separate things, and each has one source. The branches that make up a stack come
from the graph: a branch belongs with the one its commits are on, and `stackChain` reads that off
the snapshot. Which pull requests GitHub links comes from GitHub, through `stackEntry` on each pull
request in the query that already reads pull request status. The extension keeps no record of its
own and reads none of `gh stack`'s, so no file can disagree with either source after a rebase.

**Linking** (`src/github/stackLink.ts`) passes pull request numbers to `gh stack link`, never
branch names, because that command pushes a branch it is given by name and a link here pushes
nothing. `planStackLink` chooses the calls from what the pull request query already returned, and
its rules come from running the command against a real stack. `gh stack link` creates a stack,
appends to one that the list starts with, and refuses a list that drops a linked pull request or
reorders them. So the plan appends wherever GitHub's stack leads the list in order, makes no call
where every pull request is already linked that way, and dissolves a stack first only when no
append reaches the order. The model carries the same plan as a preview per branch, which is how
the menu dims Link stack with the planner's own reason rather than a second copy of the rule.

**The stack status** (`src/github/stackStatus.ts`) replaces the sync badge on every branch of a
stack, because that badge misleads exactly when stacks are in use. `%(upstream:track)` counts the
commits on each side, and a rebased branch is ahead and behind just as a branch that someone else
pushed to is. Three commits tell the two apart: the local tip, the commit the remote-tracking ref
is on, and the pull request's head. If the last two agree, GitHub has not moved since the last
fetch, and only the checkout did. If they differ, GitHub moved, with or without the checkout. The
pull request head already arrives with the badges, so the comparison needs no fetch. The
remote-tracking commit costs one `for-each-ref`, which the reader starts before it awaits the
history walk, so the two run side by side.

A branch that the last fetch left both ahead and behind needs one more fact, because three states
look alike there: a local rebase, GitHub's restack under a local rebase, and a teammate's push.
`Repository.read` asks `inspectReplacement`, the test that Submit runs before it pushes, so the
status promises only what Submit does. The answer costs a few git processes per branch, so the
repository keeps it under the three commits that it depends on: the local tip, the remote commit,
and trunk's tip. A restack is then inspected once, not once per file save.

**Submit** (`src/github/submit.ts`) exists because pushing and describing a change are two separate
things on GitHub. The push updates the branch, and GitHub sets the pull request's title and body
once, at creation, from whatever the commit message said then. An amended message plus a force push
therefore leaves the pull request describing the old message, with nothing on screen to say so.
Submit always writes the message across, subject to title and remainder to body, rather than
trusting the push to carry it. It is one button rather than a "push code" and "push message" pair,
because two buttons can disagree and that disagreement is the bug.

Its push uses `--force-with-lease` **and** `--force-if-includes`. The lease alone is not enough
here: it compares against the remote-tracking ref, which this extension's own fetch (every rebase
onto trunk does one) has already moved past a teammate's commit. With only the lease, that push
reports "forced update" and their work is gone. `--force-if-includes` also requires that this
checkout has seen the commits being replaced, which makes git reject that push. Submit names the
refspec explicitly and passes `-u`, because the branch it submits is usually not the checked-out
one. Without `-u` that branch would end up with no upstream, and the tree would still read "not
submitted" after a successful push.

`--force-if-includes` asks only whether the branch's reflog reaches the remote commit, and
**GitHub's restack** makes commits that no reflog holds: when a pull request in a stack merges,
GitHub rebases the branches above it on the server. Git therefore refuses a push that would lose
nothing. Submit assumes one author per branch, whose checkout is the source of truth, so it
answers the question that git cannot: `inspectReplacement` (`src/git/lostCommits.ts`) tests each
commit that the branch never held as a copy, by tree. A patch identifier is no use for this,
because it hashes the diff's context lines, and a trunk change beside the commit's own gives the
two copies different identifiers. When every such commit is a copy, the push names the inspected
commit in its lease, and the server accepts it only while the branch still points there. A commit
that is no copy stops the push, and the refusal names it and its author.

The fetch that brings GitHub's commits in is scoped. Submit's one lookup already returns each
pull request's head, so Submit fetches only the branches whose head differs from the
remote-tracking ref, together with trunk, which the restack put them on. A push that the server
rejects because the branch moved since then fetches that branch and inspects it once more.

Submit opens a pull request in the state the branch's **draft choice** names, and leaves the state
of an open one alone, as Sapling's submit does. The choice is stored in git config, as
`branch.<name>.gsm-draft`, for three reasons: both hosts read the same value, `git branch -m`
moves it with the branch, and `git branch -D` removes it. Submit stack needs the choice per branch,
which is why it is stored at all. The read costs no extra process, because `#git/branchDraft` asks
for the choices and `user.email` in one `git config --get-regexp`, where the repository read used
to ask for the email alone.

Submit leaves a **closed pull request** closed. Closing one is a decision about its branch.
`gh pr create` checks only for an open pull request, so a submit that looked for open ones alone
would force-push the branch and open a second pull request beside the closed one. Submit's one
lookup therefore reads every state, and Submit refuses a branch whose newest pull request is closed
before it pushes anything. A merged one does not count, because a submit after a merge is a new
round of work. **Submit as new pull request** is the override, and it needs no record of its own:
the pull request it opens becomes the newest, so the closed one stops counting. The alternative, an
unlink stored in git config like the draft choice, would add state that exists only in this
checkout. Submit stack stops at a branch whose pull request is closed, because the branches above
it target that branch.

That lookup is one GraphQL query for every branch it is given, with one `pullRequests(headRefName:)`
alias per branch, and Submit stack gives it every branch before the first push. Asked through
`gh pr list --head`, one branch per process, the same question costs a round trip of about half a
second per branch, one after another. Each answer still holds when its branch's turn comes, because
nothing that Submit stack pushes or opens below a branch changes what GitHub holds under that
branch's name.
