/**
 * Transport bridge: VS Code webview messages, or plain HTTP.
 *
 * Both hosts use one `rpc(action, payload)`, so no code above this file knows which host it
 * runs in. The webview posts a message and waits for the reply that carries its id. The
 * browser posts to `/api/<action>`.
 *
 * Every call resolves, and none rejects. A dead server, a dropped SSH tunnel, or a stalled
 * request must not hang the UI or appear as an unhandled rejection. So an HTTP call ends once
 * the server has been silent for `SILENCE_LIMIT`, and `rpc` turns any network or parse failure
 * into the `{ok: false}` shape that the callers already handle. Without that, a rejected
 * fetch left the page on "Loading…" with no hint.
 */
import type { UIRequest } from "#ui/actionPayload";
import type { ActivityEvent } from "#ui/activity";

/** The reply shape that both hosts return, which mirrors `ActionResult`. */
export type RpcResult<T = unknown> =
  | { ok: true; data?: T; activity?: number }
  | { ok: false; error: string; command?: string; activity?: number };

/**
 * Everything that the extension host posts into the webview: a reply that carries the `id`
 * of the call still waiting for it, an unsolicited request to read again, or an activity
 * event.
 *
 * Every arm declares `type`, and a reply leaves it absent. So reading `type` tells the arms
 * apart without an `in` test, which would throw on a stray message that is not an object.
 */
type HostMessage =
  | { type: "refresh"; full?: boolean; id?: undefined }
  | { type: "activity"; event: ActivityEvent; id?: undefined }
  | (RpcResult & { type?: undefined; id: number });

/**
 * How long the web host may stay silent before `rpc` reports the server as unreachable to a
 * call that still waits on it.
 *
 * The limit measures silence, not the call's own age. A Submit stack runs for longer than
 * this, and the server sends a beat every few seconds on its event stream while it is alive.
 */
const SILENCE_LIMIT = 15_000;

type VsCodeApi = {
  postMessage(message: unknown): void;
};

declare function acquireVsCodeApi(): VsCodeApi;

const vscode: VsCodeApi | null =
  typeof acquireVsCodeApi !== "undefined" ? acquireVsCodeApi() : null;

/** True in the VS Code webview, false in a browser. Only a browser polls, in `useSmartlog`. */
export const inWebview = vscode !== null;

const pendingCalls = new Map<number, (result: RpcResult) => void>();
let sequence = 0;

if (vscode) {
  window.addEventListener("message", event => {
    /**
     * `event.data` is `any`, and this cast sets its shape for the code below. Only the
     * extension host can post into a webview: the page's CSP admits no other frame, and
     * `postMessage` from elsewhere cannot reach the `vscode-webview://` origin. So the
     * envelope is whatever `hosts/extension.ts` sent, which is one of the `HostMessage` arms.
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
 * The host's request for the UI to read again. The extension sends it when git state
 * changes: HEAD moves, refs update, or the index changes. A set of listeners and not a single
 * callback, so a component can subscribe and unsubscribe with its own lifetime.
 *
 * `full` is true for the palette's Refresh, which also reads pull request status again, as
 * the top bar's button does. A git state change asks for the local read alone.
 */
const refreshListeners = new Set<(full: boolean) => void>();

export function onHostRefresh(listener: (full: boolean) => void): () => void {
  refreshListeners.add(listener);
  return () => refreshListeners.delete(listener);
}

/**
 * Each operation's start, steps, and end, as `#ui/activity` reports them. The host pushes
 * them and the webview does not poll, because a step belongs to a call that is still running,
 * and no response exists yet to carry the step.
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
    // The stream comes from this page's own server, which writes only these two shapes.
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
  // Checks again each time the limit passes, for as long as the server keeps sending.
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
          ? "The server has been silent for 15s. Is `just web` still running?"
          : "Cannot reach the server. It may have stopped. Restart `just web` and refresh.",
    }))
    .finally(() => clearTimeout(timer));
}
