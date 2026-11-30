# UX overview of git-stack-manager

__Hand edit only. No AI.__

This document is an overview of current design and behaviors of Git Stack Manager (GSM) extension.

## Interface overview

GSM panel contains following regions:

```
+----------------------------------------------------------------------------------------------+
| TOP BAR                                                                                      |
| version  repo  main | Pull  Undo | Refresh  (activity slot) | Activity  Help  Config         |
+------------------------------------------------------------+---------------------------------+
| WORKING-COPY                                               | SIDEBAR (COMMIT PANEL)          |
| * 3 uncommitted changes   Commit  Amend into  Absorb       | author/date                     |
|   [x] M src/axis.ts       Choose lines  Diff  Discard      | hash                            |
+------------------------------------------------------------| branch/PR status                |
|                                                            +---------------------------------+
| TREE                     right-click a commit for the menu | Message                         |
|                                                            | Description                     |
| o  [kres/c] #14 3/3  Add chart toggle    (in sync)         | Amend message   Goto            |
| |                                           ^ stack status +---------------------------------+
| o  [kres/b] #13 2/3  Add axis labels                       | Stack status sentence           |
| |                                                          | [ ] Draft pull request          |
| @  [kres/a] #12 1/3  Add data loader                       | Submit -> #13                   |
| |                                                          | Submit stack (2)                |
| o  main                                                    +---------------------------------+
|                                                            | Files changed                   |
+------------------------------------------------------------+ View changes  Open all files    |
| MESSAGES             error text ...   < 2 / 3 >   Copy   x | M src/axis.ts                   |
+------------------------------------------------------------+                                 |
| ACTIVITY          running, queued, and finished operations |                                 |
+------------------------------------------------------------+---------------------------------+
```

The message box floats over the bottom of the panel.

The Activity panel is closed by default.

The following table maps each region to its sections:

| Region        | Sections                                                   |
| ------------- | ---------------------------------------------------------- |
| Top bar       | [Top bar], [Activity], [Configuration]                     |
| Working-copy  | [Working-copy], [Absorb]                               |
| Tree          | [Right-click menu on a commit], [gh stack], [Stack status] |
| Sidebar       | [Sidebar (commit panel)], [Submit], [Draft pull requests]  |
| Messages      | [Messages]                                                 |
| Activity      | [Activity]                                                 |

[Top bar]: #top-bar
[Activity]: #activity
[Configuration]: #configuration
[Working-copy]: #working-copy
[Absorb]: #absorb
[Right-click menu on a commit]: #right-click-menu-on-a-commit
[gh stack]: #gh-stack
[Stack status]: #stack-status
[Sidebar (commit panel)]: #sidebar-commit-panel
[Submit]: #submit
[Draft pull requests]: #draft-pull-requests
[Messages]: #messages

## Assumptions

- **One author per branch.** Each branch has one owner. This is a common work pattern with AI
  and it simplifies conflict resolution.
- This extension uses Git for most of the work: commits, amends, and rebases. `gh stack` only links
  pull requests into a stack on GitHub. Stacks are always based on the trunk. Anyone who needs
  needs another base should use the CLI.

## UI

Each section below describes one region of the [Interface overview](#interface-overview) drawing.

`<-->` marks a separator.

### Right-click menu on a commit

The menu lists the following, top to bottom:

- Heading: short hash and subject
- Goto (absent on the checked-out commit)
- <-->
- Copy commit hash
- Copy branch name (one per branch)
- <-->
- Submit *branch* as pull request, Submit *branch* → #*PR_NUM* while #*PR_NUM* is open, or Submit *branch*
  as new pull request while the newest pull request is closed
- Submit stack ([Submit](#submit)), dimmed with the reason while its bottom pull request is closed
- <-->
- Split into two commits
- Fold into the commit below
- <-->
- Rebase this commit and its descendants onto checked-out commit
- Rebase checked-out commit and its descendants onto this commit (absent on the checked-out commit)
- Rebase this commit and its descendants onto trunk tip
- Rebase this commit and its descendants onto stack base
- <-->
- `gh stack` section ([gh stack](#gh-stack)), on a commit whose branch has an open pull request
- <-->
- Delete branch *branch* (one per branch) (disabled on the checked-out branch)

While rebase is stopped on a conflict, the menu is reduced with message
`"Rebase - finish the conflict first"`.

Context for the rebase entries:

- *Trunk tip* fetches, then rebases on tip of trunk.
- *Stack base* it the trunk commit that the stack forked from.
- An entry stays dimmed, with the reason, in two cases: the destination is one of the commits that
  would move, or the commits are already on the destination. *Onto stack base* is therefore dimmed
  on a stack's bottom commit.

### Sidebar (commit panel)

- Heading, author, date, full hash, and branch pills
- <-->
- Message and Description fields
- Amend message and description
- Amend working changes (on the checked-out commit, with uncommitted changes)
- Goto (absent on the checked-out commit)
- <-->
- Stack status sentence ([Stack status](#stack-status))
- Submit as pull request, or Submit → #*PR_NUM* (disabled while the newest pull request is closed)
- Submit stack (*N*)
- `Submit as draft` toggle, while the branch has no open pull request
  ([Draft pull requests](#draft-pull-requests))
- <-->
- Files changed, View changes, Open all files

Context:
- Every button is blue to make each action easy to see. Will see how it works and review it later.

### Working-copy

- `"*N* uncommitted changes"`, the selection count, Commit…, Amend into…, Absorb…, and Select all
- One file per row with following options on hover
  - Checkbox
  - Status
  - Path
  - Choose lines
  - Open diff view
  - Discard

#### Absorb

**Absorb** finds the commit that introduced the lines each working-copy change touches, and
amends the change into that commit.
- Reimplementation of [Sapling's absorb algorithm](https://github.com/facebook/sapling/blob/main/addons/isl/src/stackEdit/absorb.ts)
- Places a change only when its rules give exactly one answer, and leaves everything else in
  the working copy.
- Carries the change through every commit above the amended one.
- Repoints the branches to amended commits to maintain one stack.

### Top bar

- Version, repository name, and trunk name
- <-->
- Pull
- Undo *label*
- <-->
- Refresh, which first re-reads local state, then pull request status. Caches for one-minute.
- Activity slot ([Activity](#activity))
- Activity, which opens the Activity panel ([Activity](#activity))
- Help: a drawer with the legend and the keyboard shortcuts
- Config

### Activity

- **Top bar Activity slot** shows a spinner with the running operation and current step,
  such as `Submit stack 3/8 · push b`.
  - Adds `+N` when more operations run.
  - Clicking it opens the Activity panel.
- Background work, such as the read after a save, shows as a thin moving bar along the
  top bar's edge.
- Steps are reported for operations that have them: Submit stack, PR fetch, Rebase,
  Take GitHub's version, Link stack, and Absorb. Every other operation reports only start and end.
- **The Activity panel** lists running and queued operations, along with finished operations and
  related messages and commands. **Copy** allows quick copy of entries.
- On startup, the tree will not show PR and stack badges until the first fetch completes.

### Messages

The design is in the same document as [Activity](#activity).

- Error message box is sticky until closed manually.
- Errors stack within the box and can be navigated with arrows in counter element `‹ 2 / 3 ›`.
- A success or info message is displayed for 4 seconds, and will stick while the pointer is on it. 
- **Copy** is on every message and copies the whole text. An error's text includes the command
  that failed and its output.

### Configuration

The Config drawer contains user-preferences, stored per repository:

| Setting                      | Choices                                  | Default            |
| ---------------------------- | ---------------------------------------- | ------------------ |
| Branch pills and badges      | Before the subject, After the subject    | Before the subject |
| Clicking a file name         | Opens the current file, Opens its diff   | Opens current file |
| New pull requests            | Ready for review, Draft                  | Ready for review   |
| Auto-remove merged commits   | Keep the branch, Delete the local branch | Keep the branch    |
| Commit date                  | Hide, Show beside the hash               | Hide               |
| Lines changed                | Hide, Show beside the hash               | Hide               |
| Other authors' commits       | Show as usual, Dim                       | Show as usual      |
| Long rows                    | Keep to one line, Wrap onto more lines   | Keep to one line   |
| Text size                    | 10–20 px                                 | 13 px              |
| Branch pill and badge size   | 8–18 px                                  | 11 px              |
| Branch pill and badge length | 12–47 characters, or No limit            | 24 characters      |

- **Auto-remove merged commits** deletes a local branch once its pull request merged.
  The check runs when the view opens and on every Refresh.
- **Other authors' commits** dims a commit whose author email differs from `git config user.email`.

## Submit

Submit options:
- **Submit** pushes the selected branch, then creates or updates its pull request. The commit
  message becomes the title and body. The [Draft](#draft-pull-requests) toggle sets the state of
  the pull request that Submit opens.
- **Submit stack** does the same for every branch from the bottom of the stack up to the selected
  one. It then links the pull requests as one stack on GitHub, same as *Link stack*.

How submitting works:
- **A closed pull request stays closed.** Submit refuses a branch whose newest pull request is
  closed, until you reopen that pull request on GitHub or choose **Submit as new pull request** in
  the right-click menu. Submit stack submits the branches below such a branch and stops there.
- **Submit after GitHub restacks.** Submit first fetches each branch that GitHub moved. It then
  compares GitHub's commits with the local ones, and force-pushes only when every GitHub commit is a
  copy of a local one.
- **A commit that only exists in GitHub but not locally stops the push.** User gets the message
  with the commit name and author, and gets to pick **Take GitHub's version** or to rebase onto
  GitHub's branch.

## Draft pull requests

The sidebar's Submit section carries a **Draft pull request** toggle for the selected commit's
branch. It only sets the state of the pull request that Submit opens. Submit never changes the
state of a pull request that is already open. This behavior replicates Sapling's submit.

## gh stack

This extension uses Git for most of the work and `gh stack` only links pull requests into a stack
on GitHub. This extension can only create stacks based on the trunk.

Stack has two sources. The extension does not persist additional stack data.

- **Stack branches** come from the git graph.
- **Stack link** comes from GitHub. It it re-fetched when extension opens and on Refresh.

`gh stack` options in the menus:
- **Link stack** links the stack's open pull requests in the tree's order.
  It covers the whole stack that the clicked commit is in, because `gh stack link` refuses a list
  that leaves out a pull request already linked in the stack. It runs the smallest change that
  reaches that order:
  - No stack on GitHub, or new pull requests on top of a linked one: `gh stack link <number> …`
    with every pull request. GitHub creates the stack or appends to it.
  - Any other difference, such as a new bottom or another order: `gh stack unstack <stack>` first,
    then `gh stack link <number> …`
- **Unstack #*STACK_NUM*** runs `gh stack unstack <stack>`. The pull requests stay open.
- **Take GitHub's version** fetches, then points every branch of the stack at the commit that
  GitHub has. It refuses a branch with local work that GitHub lacks, and Undo puts the branches
  back.

### Stack status

Displayed as badge on stack's top row. More information can be seen on hover and in the sidebar. 

The following list gives each badge, what it means, and the next step.
When several states apply, first is reported in the table's order.

- `pull request closed`: #*PR_NUM* for *branch* is closed. **Submit stack** stops below it.
  - Reopen it on GitHub, or right-click the commit and choose **Submit as new pull request**.
- `not on GitHub`: The stack is not on GitHub yet.
  - **Submit stack** pushes it.
- `to submit`: Branches have local commits that are not on GitHub.
  - **Submit stack** pushes them.
- `to submit`: GitHub restacked the branches after a merge.
  - **Submit stack** pushes the local commits. **Take GitHub's version** keeps GitHub's instead.
- `GitHub is newer`: GitHub has newer commits on the branches.
  - **Take GitHub's version** moves the local branches to them.
- `both changed`: Branches changed locally, and GitHub has commits on them that are not local.
  - **Take GitHub's version**, or rebase each branch onto GitHub's branch.
- `GitHub moved`: GitHub changed the branches since the last fetch.
  - **Submit stack** fetches them first, and pushes only when no GitHub commit would be lost.
- `not linked`: The pull requests are not linked as a stack on GitHub.
  - **Link stack** links them.
- `in sync`: Every branch matches GitHub.
  - Nothing to do.
