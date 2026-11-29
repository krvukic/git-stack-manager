/**
 * The VS Code host: opens the smartlog as an editor tab and bridges the webview.
 *
 * Everything specific to this host is in this file: creating the panel, injecting the nonce
 * and settings into the HTML, and opening a file in a tab. Every git action goes through the
 * shared `Controller`. `hosts/server.ts` is the same bridge over HTTP, so the two hosts
 * behave identically.
 */
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { renderAppHtml } from "#app/appHtml";
import {
  affectsWorkingCopy,
  gitDirectoriesOf,
  RefreshCoalescer,
} from "#app/refresh";
import { Repository } from "#app/repository";
import { imageMediaType } from "#core/media";
import { errorMessage } from "#core/values";
import {
  ActionPayload,
  optionalString,
  readFlag,
  readStringList,
  requireString,
  UIRequest,
} from "#ui/actionPayload";
import { ActionResult, Controller } from "#ui/controller";
import * as vscode from "vscode";

let panel: vscode.WebviewPanel | undefined;
/**
 * The refresh subscriptions of the open panel. They are disposed with the panel and not with
 * the extension. Each open creates its own set, and a set left behind would keep watching
 * for a panel that no longer exists.
 */
let refreshWiring: vscode.Disposable | undefined;

/**
 * Backs the activity bar view with no items. The view never draws anything. It exists only
 * because an activity bar icon must own a view.
 */
const LAUNCHER_PROVIDER: vscode.TreeDataProvider<never> = {
  getTreeItem(element: never): vscode.TreeItem {
    return element;
  },
  getChildren(): never[] {
    return [];
  },
};

/**
 * Turn the activity bar icon into a button that opens the smartlog.
 *
 * VS Code has no "activity bar item that runs a command" contribution. An icon there owns
 * a view container, and a click on the icon reveals that container. So this function uses
 * the icon's view as a trigger and not as a place to draw. When the view becomes visible,
 * the handler opens the editor tab and closes the sidebar again at once, so one click does
 * one thing. The alternative was a pane that held an *Open Smartlog* button. With that pane,
 * the icon took two clicks to reach what the Source Control button reached in one.
 *
 * The sidebar has to close, not only lose focus. An open sidebar would show an empty pane,
 * and the icon would stay lit as though the smartlog were in that pane. Closing the sidebar
 * also resets `visible` to false, so the next click fires the handler again.
 */
function wireActivityBarLauncher(
  context: vscode.ExtensionContext
): vscode.Disposable {
  const view = vscode.window.createTreeView("gsm.launcher", {
    treeDataProvider: LAUNCHER_PROVIDER,
  });
  const opening = view.onDidChangeVisibility(async event => {
    if (!event.visible) {
      return;
    }
    openPanel(context);
    await vscode.commands.executeCommand("workbench.action.closeSidebar");
  });
  return vscode.Disposable.from(view, opening);
}

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    wireActivityBarLauncher(context),
    vscode.commands.registerCommand("gsm.open", () => openPanel(context)),
    vscode.commands.registerCommand("gsm.refresh", () =>
      panel?.webview.postMessage({ type: "refresh", full: true })
    )
  );
}

function repositoryCwd(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function openPanel(context: vscode.ExtensionContext) {
  const cwd = repositoryCwd();
  if (!cwd) {
    vscode.window.showErrorMessage(
      "Git Stack Manager: open a folder that contains a git repository first."
    );
    return;
  }
  if (panel) {
    panel.reveal();
    return;
  }

  const configuration = vscode.workspace.getConfiguration("gsm");
  const trunk = configuration.get<string>("trunk") || undefined;
  const repository = new Repository(cwd, trunk);
  const controller = new Controller(
    repository,
    event => void panel?.webview.postMessage({ type: "activity", event })
  );
  const blobProvider = registerBlobProvider(repository);

  panel = vscode.window.createWebviewPanel(
    "gsmSmartlog",
    "Git Stack",
    vscode.ViewColumn.One,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
    }
  );
  /*
   * The provider is disposed with the panel, not with the extension. A scheme takes one
   * provider, and this provider closes over the repository that the panel was opened
   * against. While the provider stayed registered, the second *Open Smartlog* threw before a
   * panel existed, and the activity bar icon then did nothing at all.
   */
  panel.onDidDispose(
    () => {
      blobProvider.dispose();
      refreshWiring?.dispose();
      refreshWiring = undefined;
      panel = undefined;
    },
    null,
    context.subscriptions
  );

  // The bundle and stylesheet are files on disk, and a webview cannot load a plain path.
  // The webview's document has an opaque `vscode-webview://` origin, so every local resource
  // needs a URI on that origin. `media/dist` is under the extension root, which
  // `localResourceRoots` covers by default, so no extra option is needed.
  const baseUri = panel.webview.asWebviewUri(
    vscode.Uri.joinPath(context.extensionUri, "media", "dist")
  );
  /*
   * The version that the top bar prints, taken from the manifest that VS Code has already
   * parsed. That needs no file read, and keeps no second copy of the number that could
   * drift. `packageJSON` is typed `any`, so the code narrows the field and does not trust it.
   */
  const { version } = context.extension.packageJSON as { version?: unknown };
  panel.webview.html = renderAppHtml(
    path.join(context.extensionPath, "media", "app.html"),
    {
      nonce: crypto.randomBytes(16).toString("hex"),
      cspSource: panel.webview.cspSource,
      baseUri: baseUri.toString(),
      version: typeof version === "string" ? version : "",
    }
  );

  panel.webview.onDidReceiveMessage(async (raw: unknown) => {
    /**
     * The one place where the bridge's untyped side becomes typed. Only the webview can post
     * here, and every message that it sends comes from `rpc()` in `webview/rpc.ts`, so the
     * envelope is a `UIRequest`. The payload's own fields stay `unknown`, because the UI
     * filled them in, and the `actionPayload` narrowers read them.
     */
    const { id, action, payload } = raw as UIRequest;
    /*
     * Every call gets a reply, including the calls that throw.
     * `Controller.handle` already converts a throw into a refusal, but the host actions
     * below run outside it. A throw there used to leave the webview's promise unsettled
     * forever. Clicking a `.png` opened nothing and reported nothing, because
     * `openTextDocument` refused the bytes and nothing handled the rejection.
     */
    let result: ActionResult;
    try {
      result = await runHostAction(repository, controller, action, payload);
    } catch (error: unknown) {
      result = { ok: false, error: errorMessage(error) };
    }
    panel?.webview.postMessage({ id, ...result });
  });

  refreshWiring = wireRefresh(panel, cwd);
}

/**
 * Keep the panel's tree current. Every VS Code event that can mean the repository changed
 * goes through one coalescer.
 *
 * The ref watcher used to be the only signal, and it sees only git's own writes. So a
 * commit, a checkout, and a rebase refreshed the tree, and a plain file save did not. The
 * uncommitted list then showed what it had held when the panel was last acted on, and that
 * list is the one thing a smartlog must get right.
 *
 * The signals are deliberately broader than "a file changed", because no watcher covers
 * every writer: a formatter run in the integrated terminal, a `git` command in another
 * window, or an editor outside VS Code. A return to the panel catches those. The coalescer
 * limits the number of reads that result, and skips them entirely while the panel is off
 * screen.
 */
function wireRefresh(
  panel: vscode.WebviewPanel,
  cwd: string
): vscode.Disposable {
  const refresh = new RefreshCoalescer(() => {
    void panel.webview.postMessage({ type: "refresh" });
  });
  const signal = () => refresh.signal();
  const signalPath = (uri: vscode.Uri) => {
    if (affectsWorkingCopy(cwd, uri.fsPath)) {
      refresh.signal();
    }
  };
  // git's own writes: HEAD moves, refs update, and the index changes. The watchers are
  // narrow by design. A recursive watcher over the working tree would fire once per file
  // that a build writes, and the events below already cover every edit that VS Code makes.
  const { gitDirectory, commonDirectory } = gitDirectoriesOf(cwd);
  const watchers = [
    new vscode.RelativePattern(gitDirectory, "{HEAD,index}"),
    new vscode.RelativePattern(commonDirectory, "refs/**"),
  ].map(pattern => vscode.workspace.createFileSystemWatcher(pattern));
  return vscode.Disposable.from(
    ...watchers.flatMap(watcher => [
      watcher,
      watcher.onDidChange(signal),
      watcher.onDidCreate(signal),
      watcher.onDidDelete(signal),
    ]),
    // A save, not a keystroke. git reads the file on disk, so an unsaved buffer is not a
    // change yet, and reporting it would put a line in the tree that no action could commit.
    vscode.workspace.onDidSaveTextDocument(document =>
      signalPath(document.uri)
    ),
    vscode.workspace.onDidCreateFiles(event => event.files.forEach(signalPath)),
    vscode.workspace.onDidDeleteFiles(event => event.files.forEach(signalPath)),
    vscode.workspace.onDidRenameFiles(event => {
      for (const { oldUri, newUri } of event.files) {
        signalPath(oldUri);
        signalPath(newUri);
      }
    }),
    // A command finishing in a terminal, which is how this extension's own users change a
    // repository: `just format`, a script, `gh pr checkout`. The path is unknown, so the
    // signal is unconditional, and the coalescer keeps an `ls` from costing anything.
    vscode.window.onDidEndTerminalShellExecution(signal),
    // Focus returning to the window, for everything written while VS Code was not the
    // program in front: another editor, another terminal, a colleague's script.
    vscode.window.onDidChangeWindowState(state => {
      if (state.focused) {
        refresh.signal();
      }
    }),
    panel.onDidChangeViewState(event =>
      refresh.observe({
        visible: event.webviewPanel.visible,
        active: event.webviewPanel.active,
      })
    ),
    new vscode.Disposable(() => refresh.dispose())
  );
}

/**
 * Serves a file's contents at a commit, so the diff editor has something to read.
 *
 * VS Code's `vscode.diff` command takes two URIs and no content, so a blob that is not on
 * disk has to be reachable by URI. A scheme registered here makes it reachable. Source
 * Control uses the same approach for its own `git:` URIs. With a separate scheme, this
 * extension does not depend on the built-in git extension being enabled.
 *
 * The sha and path travel in the query and not in the path, so a filename that contains a
 * `?` or a `#` cannot corrupt the reference.
 */
const DIFF_SCHEME = "gsm-blob";

/**
 * Registers a filesystem provider and not a text-document provider. The built-in git
 * extension registers a filesystem provider for its own `git:` scheme too.
 *
 * `provideTextDocumentContent` returns a string, and a string cannot carry a PNG. The bytes
 * went through a UTF-8 decode that replaced every byte it could not read, so opening an
 * image from a commit produced a wall of replacement characters and not a picture. A
 * filesystem provider gives VS Code the bytes, and VS Code then picks the editor: the image
 * preview for a `.png`, and the text editor for everything that the old provider already
 * served.
 *
 * The provider is read-only, and every write throws. The blob belongs to a commit, so an
 * edit to it has nowhere to be saved.
 */
function registerBlobProvider(repository: Repository): vscode.Disposable {
  const readBlob = blobReader(repository);
  const provider: vscode.FileSystemProvider = {
    // Nothing under this scheme ever changes, because a commit's blob is immutable. So the
    // event never fires and `watch` has nothing to unsubscribe.
    onDidChangeFile: new vscode.EventEmitter<vscode.FileChangeEvent[]>().event,
    watch: () => new vscode.Disposable(() => {}),
    async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
      const blob = await readBlob(uri);
      return {
        type: vscode.FileType.File,
        ctime: 0,
        mtime: 0,
        size: blob.length,
        permissions: vscode.FilePermission.Readonly,
      };
    },
    readFile(uri: vscode.Uri): Promise<Uint8Array> {
      return readBlob(uri);
    },
    readDirectory: () => [],
    createDirectory() {
      throw vscode.FileSystemError.NoPermissions(DIFF_SCHEME);
    },
    writeFile() {
      throw vscode.FileSystemError.NoPermissions(DIFF_SCHEME);
    },
    delete() {
      throw vscode.FileSystemError.NoPermissions(DIFF_SCHEME);
    },
    rename() {
      throw vscode.FileSystemError.NoPermissions(DIFF_SCHEME);
    },
  };
  return vscode.workspace.registerFileSystemProvider(DIFF_SCHEME, provider, {
    isReadonly: true,
    isCaseSensitive: true,
  });
}

/**
 * The bytes that one `gsm-blob` URI names, empty when that side has no such file.
 *
 * The reader returns no bytes and does not throw `FileNotFound`, because an addition and a
 * deletion each have a missing side: the parent has no version of a new file. With an empty
 * document, the diff shows the whole file as added or removed. A throw here would show an
 * error in place of the content.
 *
 * VS Code stats a URI before it reads it, so the reader memoises the bytes. The bytes are
 * safe to keep for as long as the panel lives, because the reference is a sha and a path,
 * and its content cannot change. The budget limits how much memory a folder of screenshots
 * can hold.
 */
const BLOB_CACHE_BUDGET = 16 * 1024 * 1024;

function blobReader(
  repository: Repository
): (uri: vscode.Uri) => Promise<Uint8Array> {
  const cache = new Map<string, Uint8Array>();
  let held = 0;
  return async (uri: vscode.Uri) => {
    const parameters = new URLSearchParams(uri.query);
    const sha = parameters.get("sha");
    const filePath = parameters.get("path");
    if (!sha || !filePath) {
      return new Uint8Array();
    }
    const key = `${sha}:${filePath}`;
    const cached = cache.get(key);
    if (cached) {
      return cached;
    }
    const blob =
      (await repository.showFileBytes(sha, filePath)) ?? Buffer.alloc(0);
    cache.set(key, blob);
    held += blob.length;
    // Evict the oldest entries first, which is the order that a Map iterates in, until the
    // total fits again. The entry just added is last, so it stays however large it is.
    // Evicting it would mean reading it again for the next call.
    for (const [staleKey, value] of cache) {
      if (held <= BLOB_CACHE_BUDGET || staleKey === key) {
        break;
      }
      cache.delete(staleKey);
      held -= value.length;
    }
    return blob;
  };
}

function blobUri(sha: string, path: string, label: string): vscode.Uri {
  // VS Code shows the path segment in the tab and uses it to pick a syntax highlighter,
  // so the path segment keeps the real filename, and the query carries the reference.
  return vscode.Uri.parse(
    `${DIFF_SCHEME}:/${path}?sha=${encodeURIComponent(sha)}&path=${encodeURIComponent(path)}&label=${encodeURIComponent(label)}`
  );
}

/**
 * A side with no content, for a file that the working tree no longer holds. `blobReader`
 * returns no bytes when the reference is absent, so a query without the sha and path is all
 * that this side needs. The alternative, `Uri.file` of a path that does not exist, makes the
 * diff editor report a missing file instead of drawing the deletion.
 */
function emptyBlobUri(path: string): vscode.Uri {
  return vscode.Uri.parse(
    `${DIFF_SCHEME}:/${path}?label=${encodeURIComponent(`${path} (deleted)`)}`
  );
}

/**
 * Runs the actions that only this host can perform, and passes the rest to the shared
 * controller.
 *
 * This function is separate from the message listener, so that every action runs inside the
 * listener's single `try`. Each action returns an `ActionResult`, as the controller does,
 * because the webview reads a refusal from the result. A host action that reported failure
 * by showing a notification left the UI treating the action as a success.
 */
async function runHostAction(
  repository: Repository,
  controller: Controller,
  action: string,
  payload: ActionPayload
): Promise<ActionResult> {
  if (action === "openFile") {
    return openFileInTab(repository, {
      filePath: requireString(payload, "path"),
      sha: optionalString(payload, "sha"),
      background: readFlag(payload, "background"),
    });
  }
  if (action === "openFiles") {
    return openEveryFileInTabs(
      repository,
      readStringList(payload, "paths"),
      optionalString(payload, "sha")
    );
  }
  if (action === "openDiff") {
    return openDiffEditor(repository, {
      sha: optionalString(payload, "sha"),
      filePath: optionalString(payload, "path"),
      oldPath: optionalString(payload, "oldPath"),
      background: readFlag(payload, "background"),
    });
  }
  if (action === "openCommitChanges") {
    return openCommitChanges(repository, requireString(payload, "sha"));
  }
  if (action === "openUrl") {
    await vscode.env.openExternal(
      vscode.Uri.parse(requireString(payload, "url"))
    );
    return { ok: true };
  }
  return controller.handle(action, payload);
}

/**
 * Open one file's diff. For a commit, the left side is its parent's version and the right
 * side is the commit's version. With no sha, the diff compares HEAD's version against the
 * file on disk. After a refusal, the caller shows the inline overlay instead.
 *
 * The checked-out commit's right side is the file on disk and not its blob, so the diff stays
 * editable, as the working-copy diff does. The disk holds that commit plus whatever is
 * uncommitted, so an uncommitted edit shows in this diff too. An edit made in this diff goes
 * to the disk in any case, and a blob would hide it.
 *
 * Refuses an image, because the diff editor cannot show one. VS Code draws a `.png` through
 * the *media-preview* extension's custom editor, and a diff editor hosts only text editors.
 * So a picture on each side came out as the placeholder about a file that "is either binary
 * or uses an unsupported text encoding". The overlay draws both versions, so an image
 * belongs in the overlay. Every other binary keeps the placeholder, because the placeholder
 * offers to open the file anyway and the overlay's note does not.
 */
async function openDiffEditor(
  repository: Repository,
  {
    sha,
    filePath,
    oldPath,
    background,
  }: {
    sha: string | undefined;
    filePath: string | undefined;
    oldPath: string | undefined;
    background: boolean;
  }
): Promise<ActionResult> {
  if (!filePath) {
    return { ok: false, error: "No file to diff." };
  }
  if (imageMediaType(filePath)) {
    return { ok: false, error: "The diff editor cannot show an image." };
  }
  // A rename's left side is the old path, or the diff would compare against a file that
  // did not exist under this name yet.
  const previousPath = oldPath ?? filePath;
  if (!sha) {
    return openWorkingCopyDiff(repository, {
      filePath,
      previousPath,
      background,
    });
  }
  const short = sha.slice(0, 8);
  const left = blobUri(`${sha}^`, previousPath, `${previousPath} (parent)`);
  const right = commitRightSide(
    repository,
    sha,
    filePath,
    await isCheckedOut(repository, sha)
  );
  await vscode.commands.executeCommand(
    "vscode.diff",
    left,
    right.uri,
    right.editable
      ? `${filePath} — working copy against ${short}'s parent`
      : `${filePath} — ${short} against its parent`,
    { preview: false, preserveFocus: background }
  );
  return { ok: true };
}

/**
 * Opens every file of the checked-out commit in VS Code's multi-file diff editor, the view
 * that Source Control's own "View changes" opens. The right sides are the files on disk, so
 * each one is editable, which the overlay cannot offer.
 *
 * Refuses any other commit, and the caller shows the overlay instead. The files of such a
 * commit exist only as blobs, and the overlay draws blobs as well as this editor does.
 * Refuses an empty commit too. The overlay reports that an empty commit has nothing to show,
 * and this editor would open blank.
 */
async function openCommitChanges(
  repository: Repository,
  sha: string
): Promise<ActionResult> {
  if (!(await isCheckedOut(repository, sha))) {
    return {
      ok: false,
      error: "Only the checked-out commit opens in the multi-diff editor.",
    };
  }
  const files = await repository.filesForCommit(sha);
  if (!files.length) {
    return { ok: false, error: "The commit changes no files." };
  }
  const short = sha.slice(0, 8);
  const resources = files.map(file => {
    const previousPath = file.oldPath ?? file.path;
    return [
      vscode.Uri.file(path.join(repository.git.cwd, file.path)),
      blobUri(`${sha}^`, previousPath, `${previousPath} (parent)`),
      commitRightSide(repository, sha, file.path, true).uri,
    ];
  });
  await vscode.commands.executeCommand(
    "vscode.changes",
    `Changes in ${short} — working copy against its parent`,
    resources
  );
  return { ok: true };
}

/**
 * A commit's side of its diff. The side is the file on disk when the commit is checked out,
 * so the diff is editable, and the commit's blob otherwise. A file that was deleted since the
 * commit has nothing on disk to edit, so its side is the blob.
 */
function commitRightSide(
  repository: Repository,
  sha: string,
  filePath: string,
  checkedOut: boolean
): { uri: vscode.Uri; editable: boolean } {
  const absolutePath = path.join(repository.git.cwd, filePath);
  if (checkedOut && fs.existsSync(absolutePath)) {
    return { uri: vscode.Uri.file(absolutePath), editable: true };
  }
  return {
    uri: blobUri(sha, filePath, `${filePath} (${sha.slice(0, 8)})`),
    editable: false,
  };
}

/**
 * Whether `sha` names the commit that HEAD points at. One `rev-parse` resolves both, so an
 * abbreviated sha is compared by the commit that it names and not by its text.
 */
async function isCheckedOut(
  repository: Repository,
  sha: string
): Promise<boolean> {
  const resolved = await repository.git.tryRun([
    "rev-parse",
    "HEAD",
    `${sha}^{commit}`,
  ]);
  const [head, commit] = resolved?.split("\n") ?? [];
  return Boolean(head) && head === commit;
}

/**
 * Opens one uncommitted change in the diff editor: HEAD's version on the left, and the file
 * itself on the right.
 *
 * The right side is the working file and not a blob, so it stays editable. You can fix a typo
 * in the diff where you notice it, as in Source Control's own change editor. Two cases are
 * special:
 *
 * - Refuses a path that git reports as a whole folder of new files, because the diff editor
 *   takes one file.
 * - Gives a file that the working tree no longer holds an empty right side, so the deletion
 *   shows as every line removed.
 */
async function openWorkingCopyDiff(
  repository: Repository,
  {
    filePath,
    previousPath,
    background,
  }: { filePath: string; previousPath: string; background: boolean }
): Promise<ActionResult> {
  if (filePath.endsWith("/")) {
    return {
      ok: false,
      error: `${filePath} is a folder of new files, and the diff editor takes one file.`,
    };
  }
  const absolutePath = path.join(repository.git.cwd, filePath);
  const left = blobUri("HEAD", previousPath, `${previousPath} (HEAD)`);
  const right = fs.existsSync(absolutePath)
    ? vscode.Uri.file(absolutePath)
    : emptyBlobUri(filePath);
  await vscode.commands.executeCommand(
    "vscode.diff",
    left,
    right,
    `${filePath} — working copy against HEAD`,
    { preview: false, preserveFocus: background }
  );
  return { ok: true };
}

/**
 * Open a file the way a double-click in the explorer would.
 *
 * Uses `vscode.open` and not `showTextDocument`, so VS Code chooses the editor: the image
 * preview for a `.png`, the text editor for source, and the "open anyway" placeholder for
 * anything else. Forcing the text editor made a click on a `.png` in the file list do
 * nothing, because `openTextDocument` rejected the bytes and nothing handled the rejection.
 *
 * `background` leaves the smartlog focused, which is what a modifier-click asks for. It maps
 * onto `preserveFocus`, and only the focus differs: the tab still opens, still pinned, and
 * still in the active group.
 */
async function openFileInTab(
  repository: Repository,
  {
    filePath,
    sha,
    background,
  }: { filePath: string; sha: string | undefined; background: boolean }
): Promise<ActionResult> {
  const absolutePath = path.join(repository.git.cwd, filePath);
  if (fs.existsSync(absolutePath)) {
    await vscode.commands.executeCommand(
      "vscode.open",
      vscode.Uri.file(absolutePath),
      { preview: false, preserveFocus: background }
    );
    return { ok: true };
  }
  // The file is no longer in the working tree (deleted or renamed later in the stack), so
  // show the blob from the commit that still has it. The code checks first that the blob
  // exists, because opening the URI anyway would show an empty editor, as though the file
  // were empty.
  if (sha && (await repository.showFileBytes(sha, filePath))) {
    await vscode.commands.executeCommand(
      "vscode.open",
      blobUri(sha, filePath, `${filePath} (${sha.slice(0, 8)})`),
      { preview: false, preserveFocus: background }
    );
    return { ok: true };
  }
  return {
    ok: false,
    error: `${filePath} is not in the working tree, and the commit has no version of it.`,
  };
}

/** How many unopened paths a refusal names before it counts the rest instead. */
const NAMED_FAILURES = 3;

/**
 * Open every file of one commit, each in a tab that keeps focus where it is.
 *
 * The files open one after another and not concurrently, because the tab strip orders tabs
 * by when each editor opened. Opening them together would order the tabs by how fast each
 * file was read, and not as the panel lists them. The function attempts every path even
 * after one fails. A deleted file is a common failure, not a rare one: a commit that renames
 * a file leaves the old path absent from both the working tree and later commits.
 */
async function openEveryFileInTabs(
  repository: Repository,
  paths: string[],
  sha: string | undefined
): Promise<ActionResult> {
  if (!paths.length) {
    return { ok: false, error: "No files to open." };
  }
  const failed: string[] = [];
  for (const filePath of paths) {
    // A throw here means one file that VS Code would not open, and the remaining tabs are
    // still worth opening. An uncaught throw would abandon them and report nothing about
    // either.
    const result = await openFileInTab(repository, {
      filePath,
      sha,
      background: true,
    }).catch((error: unknown) => ({
      ok: false as const,
      error: errorMessage(error),
    }));
    if (!result.ok) {
      failed.push(filePath);
    }
  }
  if (!failed.length) {
    return { ok: true };
  }
  const named = failed.slice(0, NAMED_FAILURES).join(", ");
  const rest =
    failed.length > NAMED_FAILURES
      ? ` and ${failed.length - NAMED_FAILURES} more`
      : "";
  // The message says "Could not open" and does not reuse the single-file wording about the
  // working tree and the commit. A path fails both when neither side holds it and when the
  // editor rejected the bytes, and the tally does not record which of the two happened.
  return {
    ok: false,
    error: `Opened ${paths.length - failed.length} of ${paths.length} files. Could not open ${named}${rest}.`,
  };
}

export function deactivate() {}
