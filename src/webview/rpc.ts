/**
 * Transport bridge: VS Code webview messages, or plain HTTP.
 *
 * One `rpc(action, payload)` for both hosts, so nothing above this file knows which it is
 * running in. The webview posts a message and waits for the reply carrying its id; the
 * browser posts to `/api/<action>`.
 *
 * Every call resolves — none rejects. A dead server, a dropped SSH tunnel, or a stalled
 * request must not hang the UI or appear as an unhandled rejection, so an HTTP call ends once
 * the server has been silent for `SILENCE_LIMIT`, and `rpc` normalises any network or parse
 * failure to the `{ok: false}` shape the callers already handle. Without that, a rejected
 * fetch left the page on "Loading…" with no hint.
 */
import type { UIRequest } from "#ui/actionPayload";
import type { ActivityEvent } from "#ui/activity";
import type { CommandLog } from "#ui/controller";

/** The reply shape both hosts answer with, mirroring `ActionResult`. */
export type RpcResult<T = unknown> =
  | { ok: true; data?: T; log?: CommandLog }
  | { ok: false; error: string; command?: string; log?: CommandLog };

/**
 * Everything the extension host posts into the webview: a reply carrying the `id` of
 * the call still waiting for it, or an unsolicited poke to re-read.
 *
 * `type` is declared on both arms, absent on a reply, so reading it discriminates them
 * without a `in` test that a stray non-object message would throw on.
 */
type HostMessage =
  | { type: "refresh"; full?: boolean; id?: undefined }
  | { type: "activity"; event: ActivityEvent; id?: undefined }
  | (RpcResult & { type?: undefined; id: number });

/**
 * How long the web host may stay silent before a call still waiting on it is reported as
 * unreachable.
 *
 * Silence, not the call's own age: a Submit stack runs for longer than this, and the server
 * says that it is still there every few seconds on the event stream below.
 */
const SILENCE_LIMIT = 15_000;

type VsCodeApi = {
  postMessage(message: unknown): void;
};

declare function acquireVsCodeApi(): VsCodeApi;

const vscode: VsCodeApi | null =
  typeof acquireVsCodeApi !== "undefined" ? acquireVsCodeApi() : null;

/** True in the VS Code webview, false in a browser. The poll below is browser-only. */
export const inWebview = vscode !== null;

const pendingCalls = new Map<number, (result: RpcResult) => void>();
let sequence = 0;

if (vscode) {
  window.addEventListener("message", event => {
    /**
     * `event.data` is `any`, and this is where the shape is decided for everything
     * below. Only the extension host can post into a webview — the page's CSP admits
     * no other frame, and `postMessage` from elsewhere cannot reach the
     * `vscode-webview://` origin — so the envelope is whatever `hosts/extension.ts`
     * sent, which is one of the two `HostMessage` arms.
     */
    const message = event.data as HostMessage | undefined;
    if (message?.type === "refresh") {
      for (const listener of refreshListeners) {
        listener(message.full === true);
      }
      return;
    }
    if (message?.type === "activity") {
      for (const listener of activityListeners) {
        listener(message.event);
      }
      return;
    }
    if (!message) {
      return;
    }
    const resolve = pendingCalls.get(message.id);
    if (resolve) {
      pendingCalls.delete(message.id);
      resolve(message);
    }
  });
}

/**
 * The host asking the UI to re-read, which the extension sends when git state changes —
 * HEAD moves, refs update, the index changes. Listeners rather than a single callback so
 * a component can subscribe and unsubscribe with its own lifetime.
 *
 * `full` is true for the palette's Refresh, which re-reads pull request status as well, as the
 * top bar's button does. A git state change asks for the local read alone.
 */
const refreshListeners = new Set<(full: boolean) => void>();

export function onHostRefresh(listener: (full: boolean) => void): () => void {
  refreshListeners.add(listener);
  return () => refreshListeners.delete(listener);
}

/**
 * Each operation's start, steps, and end, as `#ui/activity` reports them. Pushed rather than
 * polled, because a step belongs to a call that is still in flight: there is no response to
 * attach it to.
 */
const activityListeners = new Set<(event: ActivityEvent) => void>();

export function onActivity(
  listener: (event: ActivityEvent) => void
): () => void {
  activityListeners.add(listener);
  return () => activityListeners.delete(listener);
}

/** When the web host was last heard from: an event, a beat, or a reply. */
let lastHeardAt = Date.now();

/**
 * The web host's event stream. The extension host posts the same events as messages, so this
 * opens only in a browser. `EventSource` reconnects by itself when the server restarts.
 */
if (!vscode) {
  const events = new EventSource("/api/events");
  events.onmessage = message => {
    lastHeardAt = Date.now();
    // The stream is this page's own server, which writes only these two shapes.
    const event = JSON.parse(String(message.data)) as
      ActivityEvent | { type: "beat" };
    if (event.type === "beat") {
      return;
    }
    for (const listener of activityListeners) {
      listener(event);
    }
  };
}

export function rpc<T = unknown>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<RpcResult<T>> {
  if (vscode) {
    return new Promise(resolve => {
      const id = ++sequence;
      pendingCalls.set(id, resolve as (result: RpcResult) => void);
      const request: UIRequest = { id, action, payload };
      vscode.postMessage(request);
    });
  }
  const abortController = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Checked again each time the limit passes, for as long as the server keeps being heard.
  const watchForSilence = () => {
    timer = setTimeout(() => {
      if (Date.now() - lastHeardAt >= SILENCE_LIMIT) {
        abortController.abort();
      } else {
        watchForSilence();
      }
    }, SILENCE_LIMIT);
  };
  watchForSilence();
  return fetch(`/api/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: abortController.signal,
  })
    .then(response => {
      lastHeardAt = Date.now();
      return response.json() as Promise<RpcResult<T>>;
    })
    .catch((error: unknown): RpcResult<T> => ({
      ok: false,
      error:
        error instanceof Error && error.name === "AbortError"
          ? "Server has been silent for 15s — is `just web` still running?"
          : "Cannot reach the server. It may have stopped; restart `just web` and refresh.",
    }))
    .finally(() => clearTimeout(timer));
}
