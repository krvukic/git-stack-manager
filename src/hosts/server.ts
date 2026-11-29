/**
 * Standalone web mode: `npm run web [-- /path/to/repo] [--port 6175]`
 * Serves the same UI as the VS Code webview, for use in a browser window.
 * Sapling does the same: `sl web` and its VS Code extension share one UI.
 */
import { spawn } from "child_process";
import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { renderAppHtml } from "#app/appHtml";
import { Repository } from "#app/repository";
import { errorMessage } from "#core/values";
import {
  readStringList,
  requireString,
  toActionPayload,
} from "#ui/actionPayload";
import { ActivityEvent } from "#ui/activity";
import { ActionResult, Controller } from "#ui/controller";

const DEFAULT_PORT = 6175;

/**
 * Parse `[repo] [--port N] [--no-open]`. The parser consumes the value of `--port` by
 * position and does not filter it out by string. So a repository path that looks like the
 * port number (`./6175`) is not mistaken for the port.
 */
function parseArguments(argv: string[]): {
  repo: string;
  port: number;
  open: boolean;
} {
  let port = DEFAULT_PORT;
  let open = true;
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === undefined) {
      continue;
    }
    if (argument === "--port") {
      // A trailing `--port` has no value to read, and `parseInt` returns NaN for it, as it
      // does for `--port abc`. The same message fits both.
      const value = parseInt(argv[++index] ?? "", 10);
      if (Number.isNaN(value)) {
        throw new Error("--port needs a number");
      }
      port = value;
    } else if (argument === "--no-open") {
      open = false;
    } else if (!argument.startsWith("--")) {
      positional.push(argument);
    }
  }
  return { repo: path.resolve(positional[0] ?? process.cwd()), port, open };
}

const {
  repo,
  port: PORT,
  open: shouldOpen,
} = parseArguments(process.argv.slice(2));
/**
 * The pages that listen for what the server is doing, each on one long-lived
 * `GET /api/events`.
 *
 * The server can answer a request only once, when its action ends, so the steps in between
 * need a channel that the server writes to as they happen. Server-sent events are that
 * channel over plain HTTP. The browser reconnects by itself, and nothing here needs a
 * WebSocket library.
 */
const listeners = new Set<http.ServerResponse>();

function broadcast(event: ActivityEvent | { type: "beat" }): void {
  const frame = `data: ${JSON.stringify(event)}\n\n`;
  for (const listener of listeners) {
    listener.write(frame);
  }
}

/**
 * How often the server sends a beat to show that it is still running. The page abandons a
 * request only after the beats stop, so the page does not mistake a Submit stack that runs
 * for a minute for a dead server.
 */
const BEAT_INTERVAL_MILLISECONDS = 5_000;
setInterval(
  () => broadcast({ type: "beat" }),
  BEAT_INTERVAL_MILLISECONDS
).unref();

const controller = new Controller(new Repository(repo), broadcast);
// server.js compiles to out/hosts/, so the repository root that holds media/ is two levels up.
const mediaPath = path.join(__dirname, "..", "..", "media");
const htmlPath = path.join(mediaPath, "app.html");
/** Where Vite writes the webview bundle. Served at `/dist/…` to match the HTML. */
const bundlePath = path.join(mediaPath, "dist");

/**
 * The version that the top bar prints, read once at startup.
 *
 * The extension host takes the version from the manifest that VS Code already parsed for it.
 * Nothing parses a manifest for this server, so `readVersion` reads the file beside `media/`.
 * An unreadable manifest gives an empty version and does not throw. The number only
 * decorates the bar, so a development server must not refuse to start over it.
 */
function readVersion(): string {
  try {
    const { version } = JSON.parse(
      fs.readFileSync(path.join(mediaPath, "..", "package.json"), "utf8")
    ) as { version?: unknown };
    return typeof version === "string" ? version : "";
  } catch {
    return "";
  }
}

const VERSION = readVersion();

/**
 * Content types for the files that make up the bundle, and for nothing else.
 *
 * A browser refuses a stylesheet served as `text/plain` and does not execute a script
 * without a JavaScript type, so the server cannot guess a type. The server refuses an
 * unknown extension and does not send the file under a default type, because a file outside
 * this list is not part of the bundle.
 */
const CONTENT_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const server = http.createServer(
  (request, response) => void handleRequest(request, response)
);

/**
 * Answer one request, and report any throw as a 500. A rejection would go unhandled,
 * because `createServer` ignores what its handler returns.
 */
async function handleRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse
) {
  try {
    if (
      request.method === "GET" &&
      (request.url === "/" || request.url?.startsWith("/?"))
    ) {
      const html = renderAppHtml(htmlPath, {
        nonce: "dev",
        cspSource: "'self'",
        // Same-origin, so the bundle is reachable by path. The webview host needs an
        // absolute `vscode-webview://` URI here instead.
        baseUri: "/dist",
        version: VERSION,
      });
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end(html);
      return;
    }
    if (request.method === "GET" && request.url?.startsWith("/dist/")) {
      serveBundleFile(request.url, response);
      return;
    }
    if (request.method === "GET" && request.url === "/api/events") {
      response.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
      });
      // The first beat goes out at once, so the page knows the channel is open.
      response.write(`data: ${JSON.stringify({ type: "beat" })}\n\n`);
      listeners.add(response);
      request.on("close", () => listeners.delete(response));
      return;
    }
    if (request.method === "POST" && request.url?.startsWith("/api/")) {
      const action = request.url.slice("/api/".length);
      const body = await readBody(request);
      // The request body is JSON that the UI built, so it decodes to an action payload. Its
      // fields are still unchecked, and the narrowers below check each one.
      const payload = toActionPayload(body ? JSON.parse(body) : {});
      let result: ActionResult;
      if (action === "openFile") {
        // The UI sends `background`, and this host ignores it. The system opener controls
        // what takes focus, and web mode has no tab strip to open a tab behind.
        openWithSystem(path.join(repo, requireString(payload, "path")));
        result = { ok: true };
      } else if (action === "openFiles") {
        const paths = readStringList(payload, "paths");
        for (const filePath of paths) {
          openWithSystem(path.join(repo, filePath));
        }
        result = paths.length
          ? { ok: true }
          : { ok: false, error: "No files to open." };
      } else if (action === "openUrl") {
        openWithSystem(requireString(payload, "url"));
        result = { ok: true };
      } else if (action === "openDiff" || action === "openCommitChanges") {
        // Web mode has no editor to host a diff. The UI treats this refusal as "show it
        // inline" and uses its own overlay, so the button works in both hosts.
        result = { ok: false, error: "No diff editor in web mode." };
      } else {
        result = await controller.handle(action, payload);
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(result));
      return;
    }
    response.writeHead(404);
    response.end("not found");
  } catch (error: unknown) {
    response.writeHead(500, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ ok: false, error: errorMessage(error) }));
  }
}

/**
 * Send one file from the built bundle.
 *
 * This is the only route that maps a URL onto a filesystem path, so it is the only route
 * that a crafted URL could make read another file. Two checks prevent that:
 *
 * - The function resolves the path and then checks that it is inside `media/dist`, which
 *   rejects `..` however it is spelled or encoded.
 * - The extension has to be one that the bundle contains.
 *
 * The response carries `no-store`, because the file changes on every rebuild and its page is
 * a development tool. A stale cached bundle would look like a build that did not run.
 */
function serveBundleFile(url: string, response: http.ServerResponse) {
  // Strip any query or fragment before touching the filesystem: `app.js?v=2` is a
  // request for `app.js`, not for a file whose name contains a question mark.
  const requested = decodeURIComponent(
    new URL(url, "http://localhost").pathname
  );
  const filePath = path.resolve(
    bundlePath,
    "." + requested.slice("/dist".length)
  );
  const contentType = CONTENT_TYPES[path.extname(filePath)];
  if (!filePath.startsWith(bundlePath + path.sep) || !contentType) {
    response.writeHead(404);
    response.end("not found");
    return;
  }
  if (!fs.existsSync(filePath)) {
    // A missing file almost always means a missing build and not a bad URL, and the person
    // who reads this message is the one who just ran the server.
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end(
      `${path.basename(filePath)} is not built. Run \`just build\` (or \`bun run build:webview\`) and reload.`
    );
    return;
  }
  response.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
  });
  response.end(fs.readFileSync(filePath));
}

/**
 * Collect a request body, and refuse one that is larger than any action sends.
 *
 * The largest real payload is a commit message plus a path list, which is kilobytes. Without
 * a limit, a single POST buffers until the process dies, and whoever sees that crash sees a
 * dead development server and not a bad request. `readBody` destroys the socket and does not
 * drain it, because nothing useful follows a body of this size.
 */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

function readBody(request: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    let size = 0;
    request.on("data", (chunk: Buffer | string) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        request.destroy();
        reject(new Error("Request body is too large."));
        return;
      }
      data += chunk;
    });
    request.on("end", () => resolve(data));
  });
}

/** Hand a file or URL to the desktop's default handler. */
function openWithSystem(target: string) {
  const opener = process.platform === "darwin" ? "open" : "xdg-open"; // macOS / Linux
  spawn(opener, [target], { detached: true, stdio: "ignore" }).unref();
}

// Bind to the numeric loopback address, not "localhost": Node resolves a
// hostname and binds the first address it returns, which may be IPv6 (::1).
// The VS Code / SSH port-forward targets 127.0.0.1, so an explicit IPv4 bind
// keeps the tunnel working. The displayed URL uses "localhost" for readability.
server.listen(PORT, "127.0.0.1", () => {
  const url = `http://localhost:${PORT}/`;
  // eslint-disable-next-line no-console -- the URL to open is this program's output
  console.log(`Git Stack Manager web UI: ${url} (repo: ${repo})`);
  if (shouldOpen) {
    openWithSystem(url);
  }
});
