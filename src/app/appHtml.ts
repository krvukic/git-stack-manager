/**
 * Fills in the placeholders of `media/app.html`.
 *
 * Both hosts serve that one document, and each has to substitute the same four values. So
 * this module holds the placeholder names, and the hosts keep no lists of their own that could
 * differ. The values differ by host. The webview needs a fresh nonce and an opaque
 * `vscode-webview://` base for its resources. The dev server is same-origin and needs neither.
 *
 * `renderAppHtml` reads the file on each call, so an edit to `app.html` takes effect on the
 * next reload and needs no restart.
 */
import { readFileSync } from "fs";

export type AppHtmlValues = {
  /** The nonce under which the document's Content-Security-Policy authorises the script. */
  nonce: string;
  /** The origin that the policy names for local resources. */
  cspSource: string;
  /** The address that serves the built bundle, without a trailing slash. */
  baseUri: string;
  /** The version that the top bar prints. Empty when no manifest could be read. */
  version: string;
};

export function renderAppHtml(htmlPath: string, values: AppHtmlValues): string {
  const substitutions: Record<string, string> = {
    __NONCE__: values.nonce,
    __CSP_SOURCE__: values.cspSource,
    __BASE_URI__: values.baseUri,
    __VERSION__: values.version,
  };
  // One pass over the document. An unrecognised placeholder stays in the page as written. A
  // token with no value in this list is a mismatch, and the page should show it, not a blank.
  return readFileSync(htmlPath, "utf8").replace(
    /__[A-Z_]+__/g,
    placeholder => substitutions[placeholder] ?? placeholder
  );
}
