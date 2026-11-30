# Git Stack Manager

Git Stack Manager is a [Sapling ISL-style](https://sapling-scm.com/docs/addons/isl/) smartlog for
plain Git. It runs as a VS Code extension and as a standalone web app.

![The smartlog: a branch-per-commit stack with sync and pull request badges](media/screenshot.png)

## What it supports

- Editing local commits without a checkout: reword, amend, split, fold, etc. with changes
  propagating through the stack.
- Committing chosen files or individual lines, absorbing changes throughout the stack.
- Splitting and folding commits.
- Rebasing commits and their descendants.
- Previewing changes without checking out commits.
- Submitting and updating pull requests and linking them into GitHub stacks.

![Absorb previews the commit that each change goes into](media/absorb-preview.png)

## Running

The app builds from source, and needs the following:

- **git 2.45+**
- **[just](https://github.com/casey/just)**, which runs every recipe below
- **VS Code 1.146+**, for the extension only
- **Node 24+** and **Bun**. `just init-repo` installs Bun, and installs Node when
  [fnm](https://github.com/Schniz/fnm) is present.
- **[GitHub CLI](https://cli.github.com/)** and [gh-stack](https://github.com/github/gh-stack),
  both optional, for the pull request badges and the `gh stack` actions. Install the second with
  `gh extension install github/gh-stack`.

Clone the repository and prepare it once:

```bash
git clone https://github.com/krvukic/git-stack-manager.git
cd git-stack-manager
just init-repo    # install Bun and Node, and check the git version
```

Then pick one of the following:

```bash
just demo                      # try it: generate a sample repository and open it in a browser
just install                   # build the extension and install it into VS Code
just web /path/to/repo 6175    # serve the UI for a repository in a browser
```

- **After `just install`**, reload the VS Code window and open a git repository. The **Git Stack**
  icon in the activity bar opens the smartlog, and so do the **Source Control** title bar button and
  *Git Stack: Open Smartlog* in the command palette.
- **`just web`** defaults to this repository on port 6175.
  - `just web-bg` runs the app in the background,
  - `just web-bg-stop` stops the running app
  - Note: Web mode binds to 127.0.0.1 with no auth token, so anything that reaches that port can
  rewrite history in the served repository. [SECURITY.md](SECURITY.md) has more details.
- **`gsm.trunk`** is the VS Code setting which specifies the trunk reference. When empty,
  the extension falls back to one of: `origin/HEAD`, `origin/main`, `origin/master`, `main`, `master`.

## Actions

Aside from the following list, hovering over any UI element displays its description.
[UX_OVERVIEW.md](docs/UX_OVERVIEW.md) describes these regions and actions in more detail.

### Working copy

| Action       | What it does                                                                |
| ------------ | --------------------------------------------------------------------------- |
| Commit       | Commits the ticked files, on the current branch or on a new one             |
| Choose lines | Picks the lines of one file that a commit or an amend takes                 |
| Amend into   | Folds the ticked changes into HEAD or a commit below it                     |
| Absorb       | Folds each change into the commit whose lines it touches, after a preview   |
| Discard      | Throws away one file's change, after asking, because Undo cannot restore it |

### A commit

| Action                | What it does                                                             |
| --------------------- | ------------------------------------------------------------------------ |
| Goto                  | Checks out the commit's branch                                           |
| Amend message         | Rewords the commit, at any depth in the stack                            |
| Amend working changes | Folds every uncommitted change into the checked-out commit               |
| Split                 | Separates the commit into two, and you choose the hunks that go first    |
| Fold                  | Combines the commit with the one below, keeping both messages            |
| Rebase                | Moves the commit and its descendants onto trunk, the stack base, or HEAD |
| View changes          | Shows every file's diff for the commit in one view                       |
| Copy                  | Copies the commit hash or a branch name                                  |
| Delete branch         | Deletes one local branch                                                 |

### Top bar

| Action   | What it does                                                             |
| -------- | ------------------------------------------------------------------------ |
| Pull     | Fetches and fast-forwards the current branch. It never merges or rebases |
| Undo     | Reverses the last edit by restoring the refs that it moved               |
| Refresh  | Reads the repository and the pull request status again                   |
| Activity | Lists the running, queued, and finished operations with their commands   |
| Help     | Explains every pill and badge, and lists the keyboard shortcuts          |
| Config   | Sets the per-repository preferences                                      |

### GitHub

| Action                     | What it does                                                                     |
| -------------------------- | -------------------------------------------------------------------------------- |
| Submit                     | Pushes the branch, and opens or updates its pull request from the commit message |
| Submit stack               | Submits every branch up to the selected one, then links the pull requests        |
| Draft pull request         | Sets whether Submit opens the pull request as a draft                            |
| Submit as new pull request | Opens a new pull request beside a closed one                                     |
| Link stack                 | Links the stack's open pull requests on GitHub, and pushes no code               |
| Unstack                    | Dissolves the stack on GitHub. The pull requests stay open                       |
| Take GitHub's version      | Points every branch of the stack at the commit that GitHub has                   |

Git does the history work. [`gh stack`](https://github.com/github/gh-stack) does one job here, which
is to link a stack's pull requests on [GitHub][stacked], so that GitHub shows them as one stack and
restacks the rest when one merges. The extension keeps no record of a stack. A stack of two branches
or more shows one [status](docs/UX_OVERVIEW.md#stack-status) on its top row, which names what to
click next.

[stacked]: https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/managing-stacked-pull-requests

## Keyboard

`?` opens the same list inside the app.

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

## Limits

- Undo restores refs only, and lasts for the session. It cannot restore a discarded change.
- A rebase that stops on a conflict is the one edit that changes files. A banner then offers the
  merge tool, **Continue rebase**, and **Abort**.
- Submit force-pushes, on the assumption that each branch has one author. It stops at a commit that
  only GitHub has, and names the commit and its author.
- Submit refuses a branch whose newest pull request is closed, until you reopen the pull request or
  choose **Submit as new pull request**.
- Every stack is based on trunk, and the tree does not draw local work committed straight onto
  `main`.
- Absorb does not follow renames, and Split works per hunk and not per line.
- Drag-and-drop rebase, as Sapling has, is not built yet.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers the build, the task recipes, and the snapshot workflow.
Report a vulnerability through [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
