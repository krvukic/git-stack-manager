# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the version
numbers follow [semantic versioning](https://semver.org/spec/v2.0.0.html).

## [1.13.4] - 2026-11-30

### Changed

- `STYLE_GUIDE.md` and `WRITING.md` move into `docs/`, beside the new `UX_OVERVIEW.md`, which
  describes the interface and its behaviours.
- `DESIGN_NOTES.md` and `LEARNINGS.md` are removed, because the comments in the code already hold
  their reasoning.
- The packaged extension no longer includes `docs/`.
- The README is cut to a summary, the steps to run the app, and one line per action, and leaves
  the interface detail to `docs/UX_OVERVIEW.md`. The steps now start from a clone and include
  `just demo`.
- The README has a second picture, of the Absorb preview, and its first picture shows a stack's
  status and a working copy with changes.
- The three files under `scripts/` move into `test/`, beside the suites that they serve.

### Fixed

- `just screenshot` records the README pictures again. It waited for a **Hide log** button that
  the Activity panel replaced.

## [1.13.3] - 2026-11-29

### Changed

- The legend, the Config drawer's hints, tooltips, the keyboard shortcut list, diff notes, and
  some refusals are reworded for readability.
- A short refusal keeps its dash, such as `No trunk detected — cannot rebase onto trunk.`, and
  so does a label that separates a name from a detail, such as `Submit stack — 3 branches`.
- Eleven snapshots are re-recorded for the reworded text.

## [1.13.2] - 2026-11-29

### Changed

- Comments, test names, and the documentation are reworded for readability, to the rules in
  `WRITING.md`. The app behaves as before.
- The README names the conflict banner's buttons as the app prints them: **Open merge tool**,
  **Continue rebase**, and **Abort**.

## [1.13.1] - 2026-11-28

### Fixed

- The tree draws only the rows that changed. Before, it drew every row again on each keystroke
  in the commit form, each move of the selection, and each read of the repository. On a tree
  of 21 commits, typing ten characters drew 210 rows and now draws none.
- `Enter` presses the button that has focus. Before, it ran Goto on the selected commit, so
  tabbing to **Submit as pull request** and pressing `Enter` switched branches.
- `↑` and `↓` take the focus off a button that you clicked, so the next `Enter` still runs
  Goto.

### Changed

- An open right-click menu updates its entries when the tree changes, and closes when its
  commit is gone. Before, the entries stayed as they were when the menu opened.

## [1.13.0] - 2026-11-28

### Added

- An **Activity** panel in place of the command log. It lists what is running and queued,
  then each finished operation, newest first: whether it succeeded, how long it took, the
  messages it raised, and the git commands it ran. **Copy** takes a whole entry.
- A failed operation keeps its commands. The command log showed nothing for an action that
  failed.
- The panel lists every pull request fetch, with each `gh` call's duration and outcome, in
  both hosts.
- Clicking the slot beside Refresh opens the panel.

### Changed

- **Activity** replaces **Show log** in the top bar, and `l` opens the panel. The panel is
  closed until you open it, and stays as you left it across a reload. It keeps the last
  hundred entries.
- Twenty-two snapshots are re-recorded: the top bar's button changed, and the panel is no
  longer open under the tree.

### Removed

- The **Git Stack Manager** output channel. The Activity panel holds what it held.
- The command log's **Clear** button, and the count of unseen entries on **Show log**. An
  error now stays in the message box, so nothing goes unseen while the panel is closed.

## [1.12.0] - 2026-11-28

### Added

- Operations that change the repository or GitHub run one at a time, in the order they were
  started. One that is started while another runs waits its turn, and the slot counts it as
  `+1`. Two rewrites could interleave before: the right-click menu and the keyboard shortcuts
  ignored the buttons' busy state.

### Fixed

- A read that began before an operation no longer repaints the tree as it was before the
  operation, when its answer arrives late. Each read is numbered, and the panel keeps the
  newest one.
- An operation no longer fails with "Unable to create index.lock" when a read overlaps it,
  such as the read after a file save. `git status` took the index lock to refresh the index as
  it read, and a checkout that started beside it failed three times in twenty. Reads now run
  with `GIT_OPTIONAL_LOCKS=0`.

## [1.11.0] - 2026-11-28

### Added

- A slot beside **Refresh** names the operation that runs and the step it is on, such as
  `Submit stack 3/8 · push b`, followed by `+2` while more run. Submit stack, the pull request
  fetch, a rebase onto trunk, Take GitHub's version, Link stack, and Absorb report each step.
- A thin bar moves along the top bar's lower edge for as long as anything runs, including a
  read that no button started.

### Changed

- A stack shows no status until the first pull request fetch answers. It read *not linked*
  for a moment at startup, for a stack that GitHub links.
- In the browser host, a request ends once the server has been silent for 15 seconds. It
  ended 15 seconds after it started, which reported a long Submit stack as a dead server.
- The pull request fetch's count, such as `20/40`, shows in the slot, in both hosts. It
  showed on the **Refresh** button, and only in VS Code.

### Removed

- The six messages that announced an operation as it started, such as "Rebasing…". They hid
  after three seconds while the work went on, and the slot now says the same for as long as
  the operation runs.

## [1.10.0] - 2026-11-28

### Added

- A message box in place of the toast. An error stays until you click its ✕: no timer hides it,
  and no later message or refresh replaces it. Several errors share the box, which shows one at
  a time with a counter and two arrows, such as `‹ 2 / 3 ›`. An error that repeats adds no
  second entry.
- **Copy** on every message. An error from a `git` or `gh` command copies as the command with
  its output under it.
- Screen readers announce each message: the box is a live region, where the toast had no role.

### Changed

- A success or info message shows for four seconds, up from three, on its own line above the
  errors, and stays while the pointer is on it.
- "Rebase stopped on a conflict" is an info message. The conflict banner stays for as long as
  the conflict does, so the message only points at it.

## [1.9.1] - 2026-11-28

### Fixed

- **Take GitHub's version** moves a branch whose commits GitHub already has, when trunk changed
  a line beside the branch's own change since. It refused such a branch as holding a commit that
  the remote does not, because it compared patch identifiers, which cover a diff's context
  lines. It now runs the copy test that Submit runs.
- Its refusal names each commit that only this checkout has, such as
  `1a2b3c4d “work only I have”`.

## [1.9.0] - 2026-11-28

### Added

- The stack status reads *GitHub moved* when GitHub changed a branch since the last fetch and
  the branch also changed here. Submit stack fetches such a branch first, and pushes only when
  no GitHub commit would be lost.

### Changed

- After GitHub restacks a stack and you rebase it, the status reads *to submit*, with "GitHub
  restacked the branches after a merge. Submit stack pushes the local commits. Take GitHub's
  version keeps GitHub's commits instead."
- *Both changed* now means that GitHub has a commit that is no copy of a local one. It was
  reported for any branch that had moved on both sides, including a plain restack.

## [1.8.6] - 2026-11-28

### Fixed

- Submit and Submit stack push a stack that GitHub restacked after a merge. They failed with
  "remote ref updated since checkout" on every branch, although the push would have lost nothing:
  GitHub's commits were copies of the local ones. Submit fetches the branches that GitHub moved,
  tests each commit there as a copy, and pushes with a lease on the commit that it tested.
- A commit that only GitHub has still stops the push, and the message names it, such as
  `0e11d52 “Fix the chart axis” by Dana`, with what to do: **Take GitHub's version**, or rebase
  onto GitHub's branch. Git's own message said to pull, which refuses such a branch.

## [1.8.5] - 2026-11-28

### Fixed

- A row's text clears every rail, however many stacks fork off one commit. The indent stopped
  growing at the ninth lane, so the rails past it ran under the text.

### Changed

- The Vite build passes `build.rolldownOptions`. Vite 8 deprecates `build.rollupOptions`.

### Removed

- Eight class names that no style and no test read, a second copy of the sidebar's width that
  the splitter received beside the first, and the one-to-one table that renamed each commit
  action for the right-click menu. The Goto tooltip is worded in one place for the row and the
  commit panel.

## [1.8.4] - 2026-11-28

### Changed

- The pull request fetch runs one `gh` process fewer. It asked `gh repo view` for the
  repository's owner and name before its first query, at about half a second, and `gh` now
  fills both in from the remote, as Submit's lookup already has it do.

## [1.8.3] - 2026-11-28

### Changed

- The stack status reads as what it means, then what to do next, such as "Branches have local
  commits that are not on GitHub. Submit stack pushes them." It no longer lists the branches.
  *Both changed* sends you to **Take GitHub's version** or a rebase. It said that Submit stack
  overwrites GitHub's version, and Submit stack refuses such a branch.
- The right-click menu's rebase entries read *checked-out commit* and *trunk tip*, in place of
  *current commit* and *latest trunk*.
- The Help drawer's legend explains *pull request closed*, *not on GitHub*, and *both changed*.

### Fixed

- The right-click menu's heading shows as much of the commit's subject as the menu has room
  for. It stopped at 34 characters before, however wide the menu was.

## [1.8.2] - 2026-11-23

### Fixed

- Absorb carries a change through every commit above the one it lands in, including commits above
  the checked-out one and on branches that fork off the stack. Those commits kept their old copy
  of the file before, so the next commit up undid the absorbed change. A change that a later
  commit also edits stays in the working copy, and the preview says which commit.

## [1.8.1] - 2026-11-23

### Changed

- Submit stack looks up every branch's pull requests in one request before its first push. It
  asked once per branch before, one after another, at about half a second each: on a live
  repository, the lookups for a stack of six took 2.4 to 3.9 seconds, and now take under 0.6.

## [1.8.0] - 2026-11-22

### Added

- **Submit as new pull request**, in a commit's right-click menu, opens a new pull request beside
  the branch's closed one. The menu offers it only while the branch's newest pull request is
  closed.

### Changed

- Submit leaves a closed pull request closed. It refuses a branch whose newest pull request is
  closed, and pushes nothing, until you reopen the pull request on GitHub or choose
  **Submit as new pull request**. Submit force-pushed the branch and opened a second pull request
  before. **Submit stack** submits the branches below such a branch and stops there.
- The stack status reads *pull request closed* while a pull request in the stack is closed, and
  **Link stack** names that pull request. Before, both sent you to Submit stack, which stops at
  that pull request.

### Fixed

- Submit names a pull request in its label only while that pull request is open. A branch whose
  pull request had merged read `Submit → #142`, and Submit opened a new pull request instead.

## [1.7.0] - 2026-11-22

### Changed

- The extension needs VS Code 1.146 or newer, up from 1.106. `@types/vscode` follows it, so the
  two stay level at the latest release.
- `just package` runs the `@vscode/vsce` that the lock file pins. It fetched the newest release
  on every run before.
- The Tailwind lint rules read the class lists passed through `classes()`, which is where every
  conditional class is. They skipped them before, so an unknown or conflicting class there went
  unreported.

### Removed

- `@vitejs/plugin-react`. The webview bundle is byte for byte the same without it: Vite compiles
  JSX itself, and the plugin adds hot reload to a dev server this project never runs.
- `scripts/canonical-classes.mjs` and `just canonical-classes`. The lint rule reports the same
  classes once it is given the root font size, which the updated plugin accepts.
- The `drawer` class on the Config and Help drawers, which nothing selected.

## [1.6.1] - 2026-11-22

### Changed

- Every dependency is at its latest release, and `bun.lock` is regenerated from scratch. Two
  stay behind on purpose: `@types/vscode`, which is the VS Code floor, and TypeScript, which
  moves to 6.0 because `typescript-eslint` supports nothing newer. TypeScript 6 checks that a
  side-effect import resolves, so the webview takes its stylesheet's types from `vite/client`.
- Thirteen snapshots are re-recorded for the newer Chromium, which draws a text box's resize
  grip ten pixels differently.

## [1.6.0] - 2026-11-22

### Added

- One status for a whole stack, as a badge on the stack's top row and as a sentence above Submit
  in the commit panel: *in sync*, *not on GitHub*, *to submit*, *GitHub is newer*, *both changed*,
  or *not linked*. The sentence names the branches and the action, such as "trim-utils has
  changes that GitHub does not have. Submit stack pushes them." It is known without a fetch, from
  the pull request's head.

### Changed

- A branch in a stack of two or more shows no sync badge of its own; the stack's status stands
  in for it. After a rebase onto trunk, every branch of the stack used to read *diverged*, in
  red, though only the checkout had moved. The status reads *to submit* there. A branch with
  nothing stacked on it or under it keeps its sync badge.

## [1.5.1] - 2026-11-22

### Fixed

- A merged badge's tooltip gives the reason its branch is still in the tree: amended past the
  commit that merged, checked out here, held by another worktree, or a stopped rebase. Nothing
  gave that reason once **Clear merged** left the top bar.

## [1.5.0] - 2026-11-22

### Added

- **Link stack** in the right-click menu's `gh stack` section. It makes GitHub link the stack's
  open pull requests in the order the tree draws them, then sets each one's title and body from
  its commit message. It pushes no code, so it suits a stack whose branches an agent already
  pushed. New pull requests on top of a linked stack are appended; any other change dissolves the
  stack first, because GitHub only appends. The entry stays dimmed, with the reason, while a
  branch has no open pull request, or while GitHub already links the stack.
- **Unstack #*N*** in the same section dissolves the stack on GitHub and leaves its pull requests
  open.
- **Submit stack** links the stack's pull requests after it submits them. A link that fails is
  reported beside the submit, which has already reached GitHub by then.

### Changed

- The README explains in one place how `gh stack` fits in: Git does the history work, and
  `gh stack` only links pull requests.

## [1.4.0] - 2026-11-22

### Changed

- A branch's place in a stack, such as `2/3`, comes from GitHub, in the request that already
  reads pull request status. It used to come from `.git/gh-stack`, the local record that
  `gh stack init` writes, so a stack linked on GitHub by anyone else drew no pill. A branch with
  no open pull request draws none.
- **Move stack onto *remote*** is now **Take GitHub's version**. It moves the stack the tree
  draws through the clicked commit, where it used to move the branches the local record named.
- The `gh stack` section of the right-click menu appears on a commit whose branch has an open
  pull request.
- A refresh runs one git process fewer, since nothing looks for the record's directory.

### Removed

- The right-click menu's **Rebase stack**, **Rebase this layer and above**, **Checkout top
  layer**, **Push stack**, **Submit stack (create/update PRs)**, **Sync stack**, and
  **Restructure stack**. The four rebases in the same menu restructure a stack, **Submit stack**
  pushes it, and **Auto-remove merged commits** in **Config** removes merged branches.
- The **needs rebase** badge, which compared a branch with the local record.
- Reading and rewriting `.git/gh-stack`. A rebase no longer runs `gh stack rebase --no-trunk`
  afterwards to bring that record up to date.

## [1.3.0] - 2026-11-22

### Removed

- **Clear merged** in the top bar. **Auto-remove merged commits** in **Config** deletes the same
  branches when the view opens and when **Refresh** runs, so a Refresh with that setting on does
  what the button did. With the setting off, **Delete branch** in a commit's right-click menu
  removes one branch at a time. Nothing lists the merged branches that stay, or the reason each
  one stays, which the button's tooltip did.

## [1.2.0] - 2026-11-22

### Added

- **Draft pull request**, a toggle above Submit in the commit panel. It sets whether Submit opens
  the branch's pull request as a draft, and **Submit stack** applies each branch's own choice.
  The toggle is absent once the branch has an open pull request, because Submit never changes
  the state of one that is already open.
- **New pull requests** in **Config** sets the state Submit opens a pull request in, for a branch
  with no choice of its own: ready for review, or draft.

Every pull request used to open ready for review, with no way to ask for a draft.

## [1.1.0] - 2026-11-22

### Added

- **Lines changed** in **Config** prints the lines each commit added and removed beside its hash,
  such as `+12 −3`, in the colours a diff gives the two. Off by default. Git counts the lines by
  diffing each commit, so nothing is counted while the setting is off. One `git show` counts every
  commit on screen, and a commit counted once is never counted again.

## [1.0.0] - 2026-11-22

The major number marks two VS Code settings and one command that stop working, as the next two
sections list. Nothing else about the version is a milestone.

### Changed

- **Other authors' commits** in **Config** dims commits whose author email differs from
  `git config user.email`. It replaces the VS Code setting `gsm.onlyMyCommits`, which the web
  host could not set. The extension does not copy a value out of that setting, so turn the
  dimming on again in **Config**.

### Removed

- The command *Git Stack: Submit Stack (gh)* and its setting `gsm.submitCommand`. The setting's
  default was `gh stack` with no subcommand, which prints that tool's help and submits nothing.
  **Submit stack**, in a commit's right-click menu and in the commit panel, submits a stack.
- The VS Code setting `gsm.onlyMyCommits`, for the reason above.

### Fixed

- The **Config** button's tooltip describes the whole drawer. It named the pill side and the
  text sizes, which left out most of the settings.

## [0.24.0] - 2026-11-22

### Changed

- **Refresh** in the top bar replaces **Refresh local state** and **Refresh PRs**. It re-reads
  local git state first, so the tree repaints at once, and then pull request status, past its
  one-minute cache. The panel still re-reads local state by itself on every save and ref move, and
  still keeps pull request status for a minute, so one button costs no more network than two did.
  The `r` key runs the same Refresh, and so does the command palette, where *Git Stack: Refresh
  Local State* is now *Git Stack: Refresh*.
- **Help** in the top bar replaces **Show legend** and **Shortcuts**. One drawer shows the legend
  and the keyboard shortcuts side by side, and `?` opens it.

### Removed

- **Restack all stacks onto trunk**. To catch a stack up with trunk, use **Rebase this commit and
  its descendants onto latest trunk** in its bottom commit's right-click menu, one stack at a
  time.

## [0.23.0] - 2026-11-22

### Added

- Two rebases in a commit's right-click menu take the checked-out commit as one end. **Rebase
  this commit and its descendants onto current commit** moves the clicked commit onto the one you
  are on, and **Rebase current commit and its descendants onto this commit** moves the one you are
  on onto the clicked commit. The checked-out commit's own menu offers neither.
- A rebase entry that cannot run stays dimmed and gives the reason, before the click: the
  destination is one of the commits that would move, the commits are already on it, or the
  checked-out commit is on trunk. **Onto stack base** is dimmed the same way on a stack's bottom
  commit, where it used to answer with an error.

### Changed

- The two existing rebase entries read **Rebase this commit and its descendants onto latest
  trunk** and **onto stack base**. Each tooltip gives what the label used to: how many commits
  move, and which trunk ref.
- The right-click menu orders its sections as submit, split and fold, rebase, `gh stack`, and
  delete. The `gh stack` section came before submit.

## [0.22.0] - 2026-11-22

### Changed

- Every button in the commit panel is blue, as **Amend message** already was, so each action is
  easy to find.
- Hairlines divide the commit panel into its sections: the commit's identity, the message, the
  submit buttons, and the files. Another one separates the working copy from the tree below it.
  They are the line the right-click menu draws between its sections.

### Removed

- **Rebase onto trunk** in the commit panel, and the note under it. A commit's right-click menu
  offers every rebase, that one included.

## [0.21.1] - 2026-11-22

### Fixed

- A tooltip closes when any mouse button goes down, so a commit's right-click menu never opens
  under one, and a press during the tooltip's delay cancels it. Only a left click closed it
  before.
- A control gives up its `title` attribute the moment the pointer reaches it, where it kept the
  attribute through the tooltip's delay before. A browser draws its own popup from that attribute,
  beside the styled tooltip, so the change is aimed at that popup.

## [0.21.0] - 2026-10-04

### Added

- **Copy branch name** under Copy commit hash in a commit's right-click menu, with one entry
  per branch the commit carries. A commit with no branch offers none. With two branches, each
  entry carries its own name, since the labels would otherwise be identical.

## [0.20.0] - 2026-10-04

### Added

- **Commit date** in **Config** prints when each commit was made, beside its hash. Work from
  the last day reads as an age — *20 seconds ago*, *5 minutes ago*, *2 hours ago* — and
  anything older as its date, `2026-10-04`: the two questions are different, and a count of
  months is a number nobody can turn back into a day. Off by default. Only commit rows carry
  a date, since the trunk and base rows are drawn for position rather than for their contents.

## [0.19.0] - 2026-10-04

### Added

- **Copy commit hash** in a commit's right-click menu, beside Goto, puts the full
  forty-character sha on the clipboard. A row prints eight characters, which is enough to read
  and to type; the rest is what you paste into a pull request body or a `git` command. The
  entry works on every row and during a stopped rebase, where the menu refuses its other
  entries.

## [0.18.0] - 2026-10-04

### Added

- The commit form has a **Branch** field that starts a branch for the commit, with a name
  suggested from the summary. An empty field adds the commit to the branch you are on, as
  before. On trunk, or on a detached HEAD, a name is now required: a commit there moved `main`
  itself, and a remote that protects `main` then refuses the push, leaving the work on the one
  branch that cannot carry it.
- **Branch pill and badge length** in **Config** caps how many characters a pill or badge shows,
  at 24 by default. A long branch name and the `diverged` badge repeating it could take a narrow
  row entirely, leaving nothing for the commit message. The full name stays on hover, and pull
  request badges are never clipped.

### Fixed

- Goto stays at the row's right edge instead of being clipped out of sight when a row's pills do
  not fit. On a 440px tree, 7 rows of 21 had no reachable Goto at all.
- A wrapped row no longer grows by an empty line for the invisible Goto button, which happened on
  12 rows of 21, and its lines now sit closer together than two separate rows do — the two gaps
  were the wrong way round. Both follow the text size.
- A wrapped row's graph dot sits on the line its branch pills are on, rather than up to 40px away
  from it.

## [0.17.0] - 2026-09-30

### Changed

- Pull request status is looked up through GitHub's GraphQL API — by branch name and by
  tip commit, in batches — rather than through `gh pr list --search`. Free-text search
  read an index that trailed a just-opened pull request and, on a monorepo with many
  checks, could time out and return nothing. The structured lookup still briefly trails a
  just-opened pull request — submitting fills that gap until the next fetch catches up —
  but it no longer times out on a monorepo with many checks.
- Every check on a pull request being cancelled now shows the CI badge as a failure, matching
  GitHub's own rollup, rather than showing no glyph at all.

### Added

- **Refresh PRs** counts off the branches it has answered while its fetch is still in
  flight, for a stack with enough branches to make that fetch worth watching.
- A **Git Stack Manager** output channel logs every pull request fetch's duration and outcome.
  Branch badges fetch on a timer with no action to blame a failure on, so this is where a stale
  "PRs stale — never loaded" indicator sends you, rather than the command log.

### Fixed

- `just package` no longer bundles `.tmp/`, the repo-local scratch directory, into the `.vsix`.

## [0.16.1] - 2026-09-29

### Changed

- [WRITING.md](WRITING.md) states the prose rules for every word this repository ships: comments,
  commit messages, CHANGELOG entries, UI text, and Markdown. AGENTS.md requires that guide on every
  change, and adds the two conventions the guide leaves out, 100-column wrapping and padded table
  cells. STYLE_GUIDE.md keeps commit-message form and the code conventions.
- Five refusals name the control that refused rather than reporting that nothing exists to act on:
  Goto with no local trunk branch, Pull on a detached HEAD, Pull on a branch tracking no remote,
  Fold at the bottom of a stack, and Split on a one-change commit. Two disabled-control
  descriptions follow, for Amend into and Open all files.

## [0.16.0] - 2026-09-28

### Added

- **Move stack onto the remote**, on a stacked commit's menu. Every layer moves to the commit that
  its remote branch holds, where GitHub's own restack leaves it once a lower pull request merges.
  The move pushes nothing, and **Undo** puts the branches back. It refuses when a layer holds a
  commit that the remote does not have, or carries the same changes under a different commit
  message.
- **Delete branch**, on any commit that carries a local branch. Three branches keep the entry and
  name the reason instead: trunk, the branch you have checked out, and a branch that another
  worktree holds. The toast names the reflog when no other ref reaches the commit.

## [0.15.2] - 2026-09-28

### Changed

- Five snapshot baselines re-record. No behaviour changes: each picture shows both the **Clear
  merged** button from 0.14.0 and the stack badges the rebase fixes above corrected.

## [0.15.1] - 2026-09-28

### Changed

- Each of the four rebase entries on a stacked commit says what it moves. The two `gh stack` ones
  replay recorded layers; the two below walk the graph, so they carry a fork above the commit and a
  branch no stack record names, and they re-record the bases of every layer they move.

## [0.15.0] - 2026-09-28

### Added

- A commit menu entry checks out a stack's top layer, the branch Push, Submit, and Sync need.

### Changed

- Push, Submit, and Sync dim while HEAD sits outside the stack, and give the reason under the
  cursor. All three find their stack through the checked-out branch, so from trunk they took the
  click and handed back `branch "main" belongs to multiple stacks; checkout a non-trunk branch
  first`.

## [0.14.4] - 2026-09-28

### Fixed

- The "needs rebase" badge applies `gh stack`'s own test: does the layer hold the tip of the one
  below? It compared the recorded sha before, so a rebase run outside the panel — from the
  terminal, or with `git rebase --update-refs` — badged every layer of a stack that needed nothing.

## [0.14.3] - 2026-09-28

### Fixed

- A rebase brings the `gh stack` record with it. Rebasing a stack moved every layer and left the
  record naming the commits it replaced, so the graph drew "needs rebase" on the stack just
  rebased, and `gh stack submit` would have opened its pull requests against abandoned commits.
  Restack and a rebase resumed after a conflict re-record too.
- When that repair fails, the toast names the `gh stack rebase <bottom> --no-trunk` to run by hand.

## [0.14.2] - 2026-09-28

### Fixed

- The two `gh stack` rebase entries name the layer they were clicked on. Both read the checked-out
  branch before, so from trunk in a repository with two stacks they refused with `branch "main"
  belongs to multiple stacks`.
- "Rebase this layer and above" checks that layer out before running, so it starts where the label
  says. `gh stack rebase --upstack` takes its starting layer from HEAD, and from the top of the
  stack it rebased nothing, reported success, and left the middle layer on an abandoned commit.

## [0.14.1] - 2026-09-28

### Changed

- The Node floor is 24, and `.nvmrc` is the only place it lives: `just init-repo` and CI both read
  it. The unit suite imports the webview's `.mts` modules as source, so Node has to strip types
  without a flag, and 24 is the oldest line where every release does.
- `just init-repo` installs Node through fnm rather than only reporting a version as too old.

### Fixed

- Two trunk tests no longer depend on the contributor's `branch.autoSetupMerge`. Under the `simple`
  this repository recommends, git attached no upstream and both failed on a clean clone.

## [0.14.0] - 2026-09-28

### Added

- **Clear merged** in the top bar sweeps merged branches on demand, whichever way **Auto-remove
  merged commits** stands. It re-reads pull request status first, then names every branch it kept
  and why: amended past the commit that merged, checked out here, held by another worktree, or a
  stopped rebase. Previously a merged branch that stayed gave no reason, which read as a broken
  setting.
- The **Config** setting says when automatic removal runs: as the view opens and as **Refresh PRs**
  finishes, never on a timer of its own.

### Fixed

- One branch that moved no longer keeps the rest of a sweep. `git update-ref` refuses a batch
  whole, so a single amended branch used to save every other merged branch in the same pass.
- A removal git refuses is tried again. The webview recorded a branch as dealt with before asking
  the host, so a refusal — a branch held by another worktree, say — left it permanently untouched
  until its tip moved.

## [0.13.0] - 2026-09-25

### Added

- `just check-ci` runs `just check` without comparing snapshot pictures. GitHub Actions runs it on
  every pull request.
- STYLE_GUIDE.md states the prose and commit message rules that coding agents read.

## [0.12.2] - 2026-09-25

### Changed

- The end-to-end snapshots print a fixed `v0.0.0` in the top bar, so a version bump no longer
  re-records every full-page picture.

## [0.12.1] - 2026-09-25

### Fixed

- A HEAD on an older trunk commit shows "You are here" on a row of its own. A detached checkout of
  that commit, or a branch cut there with no commits yet, used to leave HEAD off the graph. The
  branch, when there is one, gets its pill on that row.

## [0.12.0] - 2026-09-25

### Added

- The graph always shows the local trunk branch. While `main` is level with `origin/main`, its pill
  sits beside `origin/main` on the trunk row. Once a fetch moves `origin/main` on, `main` gets a row
  of its own on trunk, with its own Goto. That row carries "You are here" when `main` is checked
  out.

### Fixed

- After Goto on the trunk row, a background fetch no longer takes "You are here" off the graph.

## [0.11.0] - 2026-09-25

### Added

- **Submit stack**, in the right-click menu and the commit panel, submits every branch from the
  bottom of the stack up to the selected one, bottom first.

### Fixed

- Submitting a branch whose base was never pushed is refused before the push, naming Submit stack.
  GitHub used to reject the pull request with "Base ref must be a branch", after the push.
- The panel refreshes after a commit or checkout in a linked worktree, and after `gh stack` records
  a stack. The watcher looked for `.git` as a directory, which a linked worktree has as a file.

## [0.10.0] - 2026-09-22

### Changed

- **View changes** on the checked-out commit opens VS Code's multi-file diff editor, with each
  file on disk on the right, so every file is editable. Other commits, and the web host, keep the
  read-only overlay.

## [0.9.0] - 2026-09-22

### Changed

- The diff editor for a file in the checked-out commit shows the file on disk on its right side,
  so the diff is editable, as an uncommitted file's is. Any uncommitted edit to the file shows in
  that diff too. Every other commit's diff stays read-only.

## [0.8.0] - 2026-09-22

Committing part of a file, and amending it into any commit under the one you are on.

### Added

- The **±** on an uncommitted file's row opens its change with a box beside every changed line, as
  Sapling's selection does. Every line starts chosen; untick what stays behind, shift-click to set
  a range, or use a hunk's or the file's box for all of its lines. The overlay's footer commits the
  chosen lines, or amends them into HEAD or any commit under it, picked from a list that starts at
  the commit selected in the tree. The choice holds after the overlay closes, so the sidebar's
  **Commit…** and **Amend into** send the same lines, and the row reads "3 of 4 lines". The lines
  left out stay uncommitted, and the working tree is never written.
- A file edited on disk after its lines were chosen goes back to whole, with a toast naming it,
  because the numbers the choice names now point at other lines. The host also refuses a choice
  made against a diff that no longer describes the file, and changes nothing.

### Fixed

- Amending into a commit below one that edited the same file put the whole working file in the
  target, let the later commit revert it, and checked HEAD out over the working file, so the edit
  was lost. Each later commit now keeps exactly its own lines, and a change to one of them is
  refused, naming the commit it belongs in.

## [0.7.1] - 2026-09-22

### Changed

- The **Config** setting that deletes merged branches is titled **Auto-remove merged commits**,
  which names what leaves the tree.

## [0.7.0] - 2026-09-22

Clearing merged branches out of the tree, without risking work the merge never saw.

### Added

- **Config** can delete the local branch once its pull request merges, which takes the branch and
  its commits out of the tree. It is off by default. A branch goes only while its tip is the exact
  commit GitHub reports as the pull request's head, so one amended or added to after the merge
  stays, as do the checked-out branch, a branch another worktree holds, and every branch while a
  rebase is stopped. One `git update-ref` batch deletes them, and it refuses the whole batch if a
  branch moved since the tree was read. Undo brings a deleted branch back, and it is not deleted
  again, even after a reload.

### Changed

- The **Design** drawer is now **Config**, since it holds settings as well as looks. Stored choices
  carry over.

## [0.6.0] - 2026-09-21

Reading a diff and writing a message at the size you chose, not the size the layout picked.

### Added

- The changes overlay resizes from either edge, from 520 pixels wide up to 48 pixels short of each
  window edge. It stays centred, so each edge carries the far one with it and the width changes by
  twice the travel; the margin that remains keeps the tree visible on both sides, which is what says
  a diff is a step in a flow rather than a new place. Tab to an edge and `←` / `→` move it, `Home`
  restores the default — the same three keys the commit panel's divider answers.
- The commit panel's **Description** and the working copy's keep the height you drag their
  bottom-right corner to, and the changes overlay keeps its width. All three hold across a reload
  and across a restart of the editor, and none of them is per commit: a height is how much message
  you want to see and a width is how wide you want to read code, so selecting another commit opens
  at what you last chose. A window too short or too narrow for a stored measurement cuts it back
  rather than hiding the controls around it.

## [0.5.0] - 2026-09-21

Reading an uncommitted change before deciding what to do with it.

### Added

- The **✎ N uncommitted changes** chip opens every uncommitted change in the changes overlay, the
  same view a commit's **View changes** gives. Staged changes are included, so what the overlay
  shows and what the checkboxes commit agree.
- A diff icon on each uncommitted file's row opens that one change: in VS Code, a diff editor with
  the version at HEAD on the left and the file itself on the right, which stays editable — a typo
  noticed while reading is fixed where it is. In the browser, which has no diff editor, the row
  falls back to the overlay scoped to that file. The icon stays on screen rather than waiting for
  the pointer, because it is the only way to read the change; a commit's file row, whose plain click
  opens the same diff, still reveals its icons on hover.
- A file git has never seen is shown too, as every line added, since no `git diff` reports one. An
  untracked image is drawn as a picture, and one too large to draw carries its size instead.

### Changed

- The discard icon is a **✕** and stays on screen rather than appearing on hover, turning the
  deletion colour under the pointer. Hidden, it was a control a reader had to find by sweeping the
  pointer across rows, which is not how anyone looks for a way to undo an edit; the confirmation
  dialog is what guards the click.

## [0.4.1] - 2026-09-21

Seeing an edit in the panel without having to do something to it first.

### Fixed

- A file saved while the smartlog sat in another tab now reaches the uncommitted list. The panel
  watched git's own writes — HEAD, refs, the index — and a save touches none of them, so the list
  stayed as it had been until some action happened to rebuild it. Saving, adding, deleting, or
  renaming a file now refreshes the panel, as does a command finishing in a terminal, the window
  regaining focus, and arriving back at the panel's tab.
- A burst of changes costs two reads rather than one per file: the first arrives immediately and a
  second lands on the state the burst ended in. A commit used to re-read three times over, once per
  git write, and a formatter run over forty files would now have read forty times. A panel off
  screen is not read for at all.

### Changed

- **Refresh repository** is now **Refresh local state**, in the command palette, in the top bar, and
  in the command log. The old name read as though it talked to the remote, which is what *Pull*
  does; the button re-reads the local repository and nothing else.

## [0.4.0] - 2026-09-18

Throwing one uncommitted change away without reaching for a terminal.

### Added

- An icon on each uncommitted file's row discards that file's change, the way Source Control's
  per-file revert does. A tracked file goes back to the version in the commit you are on; a file no
  commit holds yet is deleted. Every other change in the working copy stays.
- The click opens a confirmation naming the file and which of the two outcomes applies, because Undo
  restores refs and a discard moves none — no checkpoint holds content that only ever existed in the
  working tree. A path still being merged is refused outright: resolving it to HEAD would throw away
  the incoming side too, and the rebase banner already offers *Continue* and *Abort*.

## [0.3.0] - 2026-09-18

Opening a commit's files without losing your place in the panel.

### Added

- Holding `⌘` — `Ctrl` off a Mac — while clicking a file in a commit's list opens its tab without
  taking focus. Reading three files took three clicks and three trips back to the panel. The
  modifier works on the row, on its diff icon, and on its file icon; the platform split follows the
  editor's own accelerator, because macOS gives Control-click to the context menu.
- **Open all files**, beside *View changes in hash*, opens every file of the selected commit in the
  order the list shows them, each tab behind the panel. Web mode hands the paths to the desktop's
  own opener, which has no tab to open behind.

## [0.2.0] - 2026-09-18

One feature and the repository work for a public release.

### Added

- The changes overlay draws an image from a commit rather than noting it as binary, and the file
  row opens the copy on disk in VS Code's own editor.
- `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `STYLE_GUIDE.md`, and this changelog.
- A screenshot in the README, recorded by `just screenshot` against the demo repository.
- `just init-repo` installs Bun through Homebrew when it is present, falls back to the upstream
  installer when it is not, and checks the git and node floors before reporting success.
- A 4MB request body cap in the web host, so an oversized POST is refused rather than buffered
  until the process dies.

### Changed

- `just init-repo` no longer needs Python. The packaged `.vsix` filename was read in a top-level
  variable, and just evaluates one of those before running any recipe, so the bootstrap recipe
  depended on a reader it was supposed to install. Both recipes that need the filename now read it
  themselves.
- `just --list` prints a one-line description per recipe. Just shows only the last line of a
  leading comment, so six recipes had been displaying a mid-sentence fragment.
- `just web-bg` keeps its pid and log files under `XDG_RUNTIME_DIR`, not `/tmp`.
- Fixture identities and pull request URLs use the `example.com` and `example` names that RFC 2606
  reserves.
- `learnings.md` is now `LEARNINGS.md`.
- The README hands its build and snapshot sections to `CONTRIBUTING.md`, and every prose file is
  rewrapped at 100 columns.

## 0.1.x

Pre-changelog. The smartlog, both hosts, every history edit, the `gh` integration, and the
end-to-end suite were built across those releases; `git log` is the record.
