# Git Stack Manager

Git Stack Manager is a [Sapling ISL-style](https://sapling-scm.com/docs/addons/isl/) smartlog for
plain Git. It runs as a VS Code extension and as a standalone web app, and both share one UI.

![The smartlog: a branch-per-commit stack with sync and pull request badges](media/screenshot.png)

Pull request badges and the `gh stack` actions need [GitHub CLI](https://cli.github.com/) and
[gh-stack](https://github.com/github/gh-stack). Everything else works without them.

## Running

Run `just init-repo` once, then pick a host:

- `just install` builds and installs the extension. Open it with *Git Stack: Open Smartlog* in the
  command palette, or by either of the other two routes under [Opening it](#opening-it).
- `just web <path-to-repo> <port>` serves the same UI in a browser. It defaults to this repository
  on port 6175. `just web-bg` runs it in the background, so it keeps running after the terminal or
  the SSH session exits.

## Reading the stack

- **Click a commit** for its message, metadata, and changed files.
- **View changes in *hash*** shows every file's diff for that commit as one scrollable, read-only
  view with both line-number gutters. Sapling has a view of the same name. **Open diff view** does
  the same for the selected file. The extension opens it in VS Code's own diff editor, and the web
  host opens it in the same overlay. For the checked-out commit, both open in VS Code's editors with
  the files themselves on the right, so the files stay editable. **View changes** opens in the
  multi-file diff editor, and **Open diff view** opens in the diff editor. **Open the current file**
  opens the file as it is now. Clicking a file name runs one of the last two, and **Config** sets
  which one.
- **✎ *N* uncommitted changes** opens the same overlay for the changes that no commit holds yet,
  staged ones included. The diff icon on an uncommitted file's row opens that one change. It
  compares HEAD's version against the file itself, which stays editable in the diff editor. A file
  that git has never tracked shows every line as added, because no `git diff` reports such a file.
- **Open all files** opens every file of the selected commit, in the order that the list shows them.
  Each tab opens behind the panel. Hold `⌘` (`Ctrl` off a Mac) to do the same for a single file,
  whether you click its row or one of its two icons. macOS uses Control-click for the context menu,
  so the modifier is the editor's own accelerator key, and the app does not accept both keys.
- **Branch badges** show how each branch compares with its remote: not submitted, *N* unsubmitted,
  diverged, upstream gone, no local upstream. Where `gh` is available, the badges also show pull
  request status: the number, the CI rollup, and the review decision.
- **Activity** opens a panel that lists what is running and queued, then each finished operation
  with its messages and the exact git commands it ran, in terminal form. The panel also lists every
  pull request fetch with its duration and outcome, so look there when the indicator reads "PRs
  stale — never loaded".
- **Help** opens a legend that explains every pill and badge with a live sample of each, drawn by
  the same code as the tree. The keyboard shortcuts are beside the legend.
- **Config** sets where the branch pills go, whether long rows wrap, and how large and how long the
  text is. With the pills *after* the subject, every commit message starts on one left edge, so you
  can read down the tree like a list. Each row's pills follow its own subject, so they stay next to
  the commit that they describe. **Long rows** keep to one line or wrap. One line truncates what
  does not fit, so every row has the same height. Wrapping grows the row to fit its text, which
  matters most once the commit panel has taken most of the width. Text and pill sizes scale
  independently, and the row height follows the text. Choices persist per repository.
- **Commit date**, also in **Config**, prints when each commit was made beside its hash. A commit
  from the last day shows its age, such as *20 seconds ago*, *5 minutes ago*, or *2 hours ago*. An
  older commit shows its date, such as `2026-10-04`, because nobody can turn a count of months back
  into a day. Only commit rows show a date. The tree draws the trunk and base rows only to show
  position.
- **Lines changed**, also in **Config**, prints the lines that each commit added and removed beside
  its hash, such as `+12 −3`. Git counts the lines by diffing the commit. So the host counts nothing
  while the setting is off, counts each commit once, and asks for every count in one `git show`.
- **Other authors' commits**, also in **Config**, dims a commit whose author email differs from
  `git config user.email`, and adds the author's name to its tooltip. It is off by default, so a
  shared branch does not look broken.
- **Branch pill and badge length**, also in **Config**, caps how many characters a pill or badge
  shows. A 30-character branch name, and the `diverged` badge that repeats it, can fill a narrow row
  and leave no room for the commit message. The cap clips both, and the full name shows on hover.
  The cap never clips a pull request badge, because the glyphs are what the badge is for.
- **Auto-remove merged commits**, also in **Config**, can delete a local branch once its pull
  request merges, which takes its commits out of the tree. The removal deletes only a branch that is
  still at the commit that merged. A branch that you amended or added to afterwards stays, and so
  does the checked-out branch. Undo brings a deleted branch back, and the removal does not delete it
  again. A branch merged by a merge commit or a fast-forward is already on trunk, so the tree never
  drew it and the removal skips it. The removal runs on the reads that bring in pull request status:
  when the view opens, and when **Refresh** runs. It never runs on a timer of its own while the
  panel stays open. With the setting off, **Delete branch** in a commit's right-click menu removes
  one branch at a time. A merged branch that stays gives the reason on its merged badge's tooltip:
  amended past the commit that merged, checked out here, held by another worktree, or a stopped
  rebase.
- Double-click the bottom-right corner of the sidebar's **description** box to fit it to the
  message, and double-click again to restore its starting height. Dragging that corner still resizes
  by hand, and double-clicking anywhere else still selects a word. The box keeps the height that you
  leave it at, and every commit that you select afterwards opens at that height.

## Moving around and catching up

- **Goto** checks out the branch on any row, trunk included. The trunk row displays a remote ref
  such as `origin/main`, so its Goto checks out the *local* branch that tracks that ref.
  `git switch origin/main` would detach HEAD and would not put you on `main`. Goto prefers the
  branch that tracks trunk to one that only shares its name, so a local trunk branch under another
  name still works.
- **Copy commit hash**, in the right-click menu beside Goto, copies the full forty-character sha,
  which a row has no room to print. It works on every row, and while a rebase is stopped. **Copy
  branch name** is under it, with one entry per branch on the commit.
- The local trunk branch always has a place on the graph. While the branch is at the same commit as
  the trunk ref, the trunk row shows its pill. Once a fetch moves the ref ahead, the branch gets a
  row of its own on trunk, so "You are here" stays visible while you are on the branch.
- **Pull** fetches and fast-forwards the branch that you are on. It never merges and never rebases.
  Pull collects work that already happened elsewhere, and a merge or a rebase is a history decision
  that you should make, not a Pull button. Pull refuses and changes nothing on a detached HEAD, a
  branch that tracks no remote, a dirty working copy, or a branch that has diverged. For a diverged
  branch, Pull reports both counts and names the right-click menu's rebase onto trunk, which moves
  the whole stack.

## Refreshing the state

- The panel reads the repository again on its own whenever the repository can have changed:
  - A file is saved, added, deleted, or renamed.
  - A git command moves HEAD, a ref, or the index.
  - A command finishes in a terminal.
  - The window regains focus.
  - You return to the panel's tab.

  The panel runs at most one of those reads per quarter second, so a formatter run over forty files
  costs two reads, not forty. A panel that is off screen reads nothing, because returning to it
  triggers a read.
- **Refresh** repeats the read for both halves of what the panel shows, local state first. The local
  half is the branches, the commits, and the working copy. It takes a few local commands, and covers
  the case that no event reports: another program changed the repository while you were looking at
  the panel. The pull request half refreshes the cached pull request data, which the cache otherwise
  keeps for a minute. It updates the number, the CI status, and the review decision. The query names
  the branches on screen, and searches for each one by name and by tip commit. So the query stays
  inside GitHub's time budget on a large repository, and still finds pull requests pushed under a
  different branch name. *Git Stack: Refresh* in the command palette runs the same Refresh.
- The header reports how the last refresh went: how long ago it succeeded, or that it failed and how
  stale the badges are as a result. A failed refresh keeps the previous badges, so the age tells you
  how much to trust them.

## Activity

- The slot beside **Refresh** names the operation that runs and the step it is on, such as
  `Submit stack 3/8 · push b`, followed by `+2` while two more run. Hover over it for the whole
  list. While nothing runs, it shows how the last pull request refresh went.
- Submit stack, the pull request fetch, a rebase onto trunk, Take GitHub's version, Link stack,
  and Absorb report each step. Every other operation reports its start and its end.
- Operations that change the repository or GitHub run one at a time, in the order you started them.
  A second one waits, and the slot counts it as `+1`, so two rewrites never interleave. Reads run
  beside them.
- **Activity**, in the top bar or with `l`, opens the Activity panel under the tree. Clicking the
  slot opens it too. The panel lists the running and queued operations, then each finished one,
  newest first: its outcome, how long it took, the messages it raised, and its commands. A failed
  operation keeps the commands it ran, and **Copy** copies the whole entry. The panel is closed
  until you open it, and keeps the last hundred entries.
- A thin bar moves along the top bar's lower edge for as long as anything runs. The bar is the only
  indication of work that is too short to name, such as the read after a file save. The slot names a
  background read once the read has run for a second.
- A stack shows no status until the first pull request fetch returns, because a status computed
  without the pull requests can be wrong.

## Messages

Each action reports its outcome in a box at the bottom of the panel.

- **An error stays until you click its ✕.** No timer hides it, and no later message or refresh
  replaces it. Several errors share the box. The box shows one at a time, with a counter and two
  arrows, such as `‹ 2 / 3 ›`. An error that repeats adds no second entry.
- **A success shows for four seconds**, on its own line above the errors, and stays for as long
  as the pointer is on it.
- **Copy** is on every message and copies its whole text. For a `git` or `gh` command that
  failed, the text is the command with its output under it.

## Editing the stack

[DESIGN_NOTES.md](DESIGN_NOTES.md) explains why each of the following edits is free of conflicts and
leaves your working copy alone, except where noted:

- **Commit** the changes that you tick in the working-copy row, with the message written inline. The
  rest stay uncommitted, so one dirty tree can become several commits.
- The commit form's **Branch** field starts a branch for the commit, and suggests a name from the
  summary. Leave the field empty to add the commit to the branch that you are on, which is what
  building a stack does. On trunk, or on a detached HEAD, the form requires a name. Without one, the
  commit moves `main` itself, and a remote that protects `main` then refuses the push.
- **Choose lines** of a file from the **±** on its row. The **±** opens the file's change in the
  overlay with a box beside every changed line, as Sapling's selection does. Every line starts
  chosen. Untick the lines that stay behind, shift-click to set a range, and use a hunk's box or the
  file's box for all of its lines at once. The overlay's footer commits the chosen lines, or amends
  them into HEAD or any commit under it. The choice holds after the overlay closes, so the sidebar's
  buttons send the same lines, and the row reads "3 of 4 lines". When a file is edited on disk after
  its lines were chosen, the choice goes back to the whole file, because the line numbers in the
  choice now point at other lines. Deletions, renames, copies, symbolic links, submodules, and
  folded directories always go in whole.
- **Amend into** folds the ticked changes into a commit that already exists, and keeps its message.
  For a target below HEAD, Amend into rewrites that commit and re-parents its descendants, so the
  branches in a stack follow. A later commit that edited the same file keeps its own lines. Amend
  into refuses a change to one of those lines, and names the commit that the change belongs in. The
  target must be a commit that HEAD descends from. Amend into refuses a commit on another branch,
  because that commit would then hold a change that the working copy still shows.
- **Amend** a commit's message from the sidebar, at any depth in the stack.
- **Amend working changes** into HEAD (`git add -A && git commit --amend --no-edit`).
- **Absorb** folds each uncommitted change into the commit whose lines it touches, and previews the
  placement first. Absorb carries the change through every commit above that one, so no later commit
  undoes it. A change that Absorb cannot place confidently stays in the working copy, and so does a
  change that a later commit also edits.
- **Discard** throws away one file's uncommitted change, from the ✕ on its row. Source Control puts
  the same control in the same place. A tracked file goes back to the version in the commit that you
  are on, and a file that no commit holds yet is deleted. The card names which of the two will
  happen. Every other change stays. Discard rewrites files, and Undo cannot restore them, so Discard
  asks first.
- **Split** separates a commit into two, and you choose per hunk which changes go first.
- **Fold** combines a commit with the one below, keeping both messages.
- **Rebase** a commit *and its descendants* onto the trunk tip, the stack's own fork base, or the
  checked-out commit, as Sapling's menu does. The menu also rebases the checked-out commit and its
  descendants onto the commit that you clicked. Every branch pointer in the moving set follows,
  including the ones in the middle of a chain. An entry that cannot run stays dimmed and gives the
  reason: the destination would move too, or the commits are already on it. A rebase onto a commit
  further down the same stack skips the commits between. A skipped commit that no branch reaches
  disappears from the tree until you Undo.
- **Undo** reverses the last edit by restoring the refs it moved.
- **A conflict** is the one case that changes files. The rebase stops in place and shows a banner
  that lists the unmerged files, with **Open merge tool** for your configured merge tool, **Continue
  rebase**, and **Abort**.

## Working with GitHub

- **Submit** pushes the selected commit's branch and makes its pull request match the commit
  message. The subject becomes the title and the rest becomes the body, on every submit. A force
  push does not carry the message, so only Submit keeps a pull request's description current.
  [DESIGN_NOTES.md](DESIGN_NOTES.md) gives the reason. A stacked branch targets the branch below it
  and not trunk, so its pull request shows only its own commit. Where the base would widen the diff
  anyway, the message says whether to submit the base too or to rebase onto it. Submit refuses to
  open a pull request onto a base that was never pushed, and pushes nothing, because GitHub has no
  branch to base the pull request on.
- **A closed pull request stays closed.** Submit refuses a branch whose newest pull request is
  closed, and pushes nothing. Reopen the pull request on GitHub to keep using it, or choose
  **Submit as new pull request** in the commit's right-click menu to open a new one beside it. A
  merged pull request needs neither, because Submit opens a new one for the next round of work.
- **Submit pushes over GitHub's restack.** When a pull request in a stack merges, GitHub rebases the
  branches above it on the server. Submit fetches each branch that GitHub moved, and pushes your
  version over GitHub's when every commit there is a copy of one of yours. Submit stops the push at
  a commit that only GitHub has, such as a teammate's push, a suggestion committed on a review, or a
  bot's fix. Submit names the commit and its author, and you can choose **Take GitHub's version** or
  rebase onto GitHub's branch.
- **Submit stack** submits every branch from the bottom of the stack up to the selected one, bottom
  first, so each pull request has its base on GitHub by the time it opens. It stops at a branch
  whose pull request is closed, after submitting the branches below it.
- **Draft pull request**, the toggle above Submit, sets whether Submit opens the branch's pull
  request as a draft. A branch with no choice of its own uses **New pull requests** in **Config**.
  The toggle shows only while the branch has no open pull request. Submit never changes the state of
  a pull request that is already open, so you mark it ready, or convert it to a draft, on GitHub.
  The repository's git config stores the choice, as `branch.<name>.gsm-draft`, so `git branch -m`
  moves it with the branch and `git branch -D` removes it.

### How `gh stack` fits in

Git does the history work: commits, amends, and rebases, whether you or an agent runs them.
[`gh stack`](https://github.com/github/gh-stack) does one job here, which is to link a stack's pull
requests on
[GitHub](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/managing-stacked-pull-requests),
so that GitHub shows them as one stack and restacks the rest when one merges. The extension keeps no
record of a stack. The stack is the line of branches that the tree draws, and the link is whatever
GitHub reports.

- A branch whose pull request GitHub links shows its place in the stack on its pill, such as `2/3`.
  The same request that reads pull request status returns the place.
- A stack of two branches or more shows one status for the whole stack, as a badge on its top row
  and as a sentence above Submit in the commit panel. The branches in it show no sync badge of their
  own. The status names which side moved and what to click: *in sync*, *not on GitHub*, *to submit*,
  *GitHub is newer*, *both changed*, *GitHub moved*, *not linked*, or *pull request closed*. A count
  of commits cannot tell those states apart, because a rebased branch is ahead and behind in the
  same way as a branch that a teammate pushed to. So the status compares three commits per branch:
  the local tip, the commit that the last fetch left on the remote-tracking ref, and the pull
  request's head on GitHub. The comparison needs no fetch.
- After GitHub restacks a stack and you rebase it, the status still reads *to submit*, because
  GitHub's commits are copies of yours, and Submit stack pushes over them. The status reads *both
  changed* only for a commit that only GitHub has. *GitHub moved* means that GitHub changed a branch
  since the last fetch. The branch's new commits are not in this checkout to compare yet, so Submit
  stack fetches them first.
- **Submit stack** pushes every branch up to the selected one, opens or updates each pull
  request, and then links them.
- **Link stack**, in the right-click menu's `gh stack` section, links the stack's open pull requests
  in the tree's order and pushes no code. It then sets each pull request's title and body from its
  commit message. Use it when the code is already on GitHub, such as after an agent pushed it. Link
  stack passes pull request numbers to `gh stack link`, because that command pushes a branch that it
  is given by name. GitHub only appends to a stack. So Link stack adds new pull requests on top in
  place, and for any other change it dissolves the stack and links it again. `gh stack link` also
  points each pull request's base at the branch below it.
- **Unstack #*N*** dissolves the stack on GitHub. The pull requests stay open.
- **Take GitHub's version** points every branch of a stack at the commit that its remote branch is
  on, after GitHub restacked the stack because a lower pull request merged. It pushes nothing, and
  refuses a branch with local work that the remote does not have.

Every stack is based on trunk. For another base, or anything else `gh stack` offers, run it in a
terminal.

## Opening it

The smartlog is a full editor tab and not a sidebar view, because the tree needs 440 pixels and the
commit panel 340, and a primary sidebar is narrower than their sum. The following three routes open
it. Each reads the first workspace folder, so open a git repository first:

- The **Git Stack** icon in the activity bar. One click opens the tab. VS Code has no "activity bar
  button that runs a command", so the icon's view is the trigger. Once that view becomes visible,
  the extension opens the editor tab and closes the sidebar again.
- The **Source Control** title bar button.
- *Git Stack: Open Smartlog* in the command palette.

## Keyboard

`?` opens the same list inside the app, in **Help**, beside the legend. That list comes from the
same table that the key handler reads, so the list and the keys always match.

| Key       | Action                                                  |
| --------- | ------------------------------------------------------- |
| `↑` / `k` | Select the commit above                                 |
| `↓` / `j` | Select the commit below                                 |
| `Enter`   | Goto the selected commit                                |
| `a`       | Absorb the working-copy changes                         |
| `u`       | Undo the last history edit                              |
| `r`       | Refresh local state and pull request status             |
| `l`       | Show or hide the Activity panel                         |
| `?`       | Show or hide the help                                   |
| `Escape`  | Close the open diff, then the panel, then the selection |

Navigation skips the trunk tip, bases, and ellipsis rows, since only commits have actions. The key
handler ignores keys while a text field has focus, so the message editor still works normally.
While a button has focus, `Enter` presses that button and does not run Goto, so you can tab to
**Submit as pull request** and press `Enter` to submit. `↑` and `↓` take the focus off the
button, so the next `Enter` runs Goto again.

Drag the divider on the left of the commit panel to resize the panel, between 340 and 640 pixels. In
a window that is too narrow for that, the tree gets 440 pixels and the panel gets the rest. The app
stores the width in `localStorage` under `gsm.sidebarWidth`. Tab to the divider, and `←` / `→` move
it 16 pixels at a time, while `Home` restores the default. Those three keys act only while the
divider itself has focus, so `←` / `→` never conflict with row navigation.

Drag either edge of the changes overlay to resize it, from 520 pixels wide up to 48 pixels short of
each window edge, which keeps the tree visible on both sides. The overlay stays centred, so dragging
one edge moves the other edge too, and the width changes by twice the distance dragged. Tab to an
edge for the same `←` / `→` and `Home`. Every diff shares that width, stored under
`gsm.changesWidth`, because the width is how wide you want to read code, and does not depend on the
commit that you are reading.

Both description boxes keep the height that you drag their bottom-right corner to. The app stores it
under `gsm.descriptionHeight` for the commit panel's box and `gsm.commitBodyHeight` for the working
copy's box. The height holds when you select another commit, and when you reopen the editor. In a
window that is too short for a stored height, the box shrinks, so the buttons below the box stay on
screen.

## Settings

- `gsm.trunk` names the trunk ref. When it is empty, the extension detects `origin/HEAD`, then
  `origin/main`, `origin/master`, `main`, `master`.

Every other preference is in the **Config** drawer, where both hosts can set it.

## Requirements

- **git 2.45+**. Two commands set this floor: `rebase --update-refs`, which is how one rebase
  carries a whole stack, and `for-each-ref --include-root-refs`, which lets the batched read include
  HEAD. An older git rejects the second command, which would leave a graph with no branch pills, no
  sync badges, and no detected trunk. So the read reports the git version instead of drawing that
  graph.
- **Node 24+**, for subpath imports, the ES2022 output, `node:test`, and stripping types without a
  flag. The unit suite imports the webview's `.mts` modules as source, and 24 is the oldest release
  line where every release can do that. `.nvmrc` holds the version and `just init-repo` installs it.
  Only the web server and the suites use your Node. The extension runs on the Node that VS Code
  bundles.
- **VS Code 1.146+**, for the extension host API. Web mode does not need it.
- **`gh`**, any version, optional. It supplies the pull request badges and the `gh stack` actions.

## Known limits

- Drag-and-drop rebase, as Sapling has, is not built yet. It is a candidate for a later version.
- Absorb does not follow renames across the stack, which Sapling's absorb does, and offers no way to
  reassign a hunk by hand.
- Split works per hunk and not per line. To split a hunk that mixes changes that you want to
  separate, edit the file first.
- Choosing lines takes or leaves each changed line as it is. This extension does not offer Sapling's
  free-form mode, which edits the text that goes in.
- The tree does not draw local work committed straight onto `main`, because the workflow assumes
  branch-per-commit.
- Web mode binds to 127.0.0.1 with no auth token. Anything that can reach loopback on that port can
  rewrite history in the served repository, so treat a port-forward as granting write access.
  [SECURITY.md](SECURITY.md) states the whole boundary.
- Undo lasts for the session and restores refs only. It does not restore the working copy, and it
  cannot undo an edit from before a restart. So a discarded change cannot be recovered, which is why
  Discard asks for confirmation and no other action does.
- Submit handles one branch per click and changes no other branch. Where the base branch widens the
  diff, Submit reports it and leaves the fix to you. **Submit stack** covers the branches below, and
  stops at the first one that fails or has a closed pull request.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers the build, the task recipes, and the snapshot workflow.
[DESIGN_NOTES.md](DESIGN_NOTES.md) explains why the history edits work the way they do, and
[LEARNINGS.md](LEARNINGS.md) records the cross-cutting traps found while building the webview.
Report a vulnerability through [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
