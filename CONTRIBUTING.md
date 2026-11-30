# Contributing

Issues and pull requests are welcome. This project asks for no contributor agreement.

## Getting set up

[just](https://github.com/casey/just) runs every task and wraps [Bun](https://bun.sh). Run
`just --list` for the full set, each with a one-line description.

```bash
just init-repo   # install Bun and Node, and check the git floor
just init-e2e    # install the one Chromium build the end-to-end suite drives
just build       # install dependencies, compile
```

Then pick a host to work against:

```bash
just dev                        # VS Code window with the extension loaded
just web /path/to/repo 4000     # serve the UI, defaults to this repo on 6175
just demo                       # generate the "strkit" demo repo and serve its smartlog
just install                    # build a .vsix and install it
```

`just dev` needs no `.vscode/launch.json`, because it passes `--extensionDevelopmentPath`. Press
F5 instead when you want a debugger attached, which does need a launch config. Reload the VS Code
window after `just install`, since the running instance keeps the old copy loaded.

## Before opening a pull request

`just check` runs everything a change has to pass: formatting, types, lint, and both suites. Run one
part on its own while you iterate on it:

```bash
just typecheck                  # tsc --noEmit, across all three projects
just lint                       # ESLint; `just lint-fix` applies what it can
just format                     # Prettier; `just format-check` only reports
just test                       # unit and integration suites, on throwaway repos
just test-e2e                   # drive the real UI, and compare snapshots
just test-e2e-update            # re-record those snapshots; review the diff
just test-e2e-report            # open the report from the last e2e run
```

Every change also bumps `version` in `package.json` and adds a line to
[CHANGELOG.md](CHANGELOG.md). [AGENTS.md](AGENTS.md) states the same rule for coding agents.

## Code layout

`src/` is layered bottom-up through Node subpath imports such as `#git/runner`:

| Directory  | Holds                                            |
| ---------- | ------------------------------------------------ |
| `core/`    | Helpers with no dependencies of their own        |
| `git/`     | Running git, knowing nothing about the UI        |
| `history/` | The history edits                                |
| `github/`  | The `gh` integration                             |
| `ui/`      | Turning a snapshot into rows                     |
| `app/`     | The facade both hosts drive                      |
| `hosts/`   | The two entry points, extension and web server   |
| `webview/` | The React app both hosts load                    |

Each module's header explains its own mechanism. [UX_OVERVIEW.md](docs/UX_OVERVIEW.md) describes
the interface and its behaviours.

## Style

[STYLE_GUIDE.md](docs/STYLE_GUIDE.md) covers commit-message form, TypeScript, naming, styling, and
tests. ESLint enforces the rules that a machine can check, and `eslint.config.mjs` gives the reason
for each of those rules. Prettier owns layout and import order, which keeps both out of review.

A separate guide covers prose. [WRITING.md](docs/WRITING.md) states the rules behind every comment,
CHANGELOG entry, and UI string here. Read it before you write any of the three. Coding agents follow
it without exception.

## End-to-end snapshots

`test/e2e/` drives the whole application, not one module. Playwright loads the real web host against
a copy of the demo repository, clicks through an operation, then photographs the result **and**
asserts the resulting git state. The picture catches a graph that redraws wrong, and the git
assertions catch a rewrite that lands wrong. Those assertions also stop `just test-e2e-update` from
accepting a bad picture.

Snapshots are screenshots because the graph *is* the product. A serialised DOM records that a
badge's class changed. Only a picture shows that the badge now overlaps the branch pill, or that a
rail curves into the wrong lane. A failing test writes the actual and diff images beside the
expected one, so reviewing `test/e2e/snapshots/` *is* the workflow.
`test/e2e/fixtures/snapshot.mjs` documents what each picture captures and what it deliberately
leaves out.

A picture shows that a row moved, not which property moved it. When the cause of a difference is
not obvious, record `getComputedStyle` for the affected elements on the previous build and on the
change, then compare the two. The lines that differ name the property.

Comparison runs through [odiff](https://github.com/dmtrKovalenko/odiff) via `playwright-odiff`. It
tolerates a pixel ratio of 0.0001, which is about 140 pixels at this viewport, or a short word. It
also overrides the library's `threshold` and antialiasing defaults, which are loose enough to read a
picture of the wrong UI as equal. `just test-e2e-update` records with `--update-snapshots=all` and
not the bare flag, because the bare flag corrects only what failed and leaves in place a drift that
is small enough to pass. `test/e2e/fixtures/snapshot.mjs` gives the numbers and what the old ones
cost.

Record the images on Linux. Their path has no `{platform}` segment on purpose. A per-platform
baseline is in practice a per-developer baseline, and the second one goes stale. Text rendering
differs enough between platforms that these tests may exceed the tolerance on macOS. When they do,
`just test` still covers the logic, and a Linux checkout is the place to re-record the images.

CI runs `just check-ci`, which compares no pictures. Symbols such as ↑ and ✎ render in whichever
fallback font the machine has installed, so no CI image reproduces the baselines. Run `just check`
locally before pushing a change to the layout.

`just screenshot` re-records `media/screenshot.png` and `media/absorb-preview.png`, the pictures in
the README, from the same demo repository. It is not part of `just check`, so re-record them when a
change alters the layout.

## Held-back dependencies

`bun outdated` lists this one on purpose:

- **`typescript` 6.0**, while 7.0 is released. `typescript-eslint` 8 requires `typescript <6.1` as a
  peer, and no release of it supports 7 yet. An upgrade silently drops every type-aware lint rule.

`@types/vscode` and `engines.vscode` move together, and both follow the latest VS Code release. The
types set the floor. With the types ahead of `engines.vscode`, code can call an API that an older VS
Code does not have, and nothing fails until someone on that version runs it.

`@vscode/vsce` is a dependency so that the lock file pins it. `just package` used to fetch
whichever release was newest at the time. Its one install script stays blocked, since packaging
does not need it.
