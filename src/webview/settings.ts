/**
 * What the host gives the webview at load. The webview reads it from the document, and no
 * host substitutes it into the script.
 *
 * The script is a separately built bundle, and no host can rewrite it before serving it. So
 * each host sets a `data-` attribute on `<body>`, and `readHostSettings` reads it. The value
 * flows one way and costs no round trip on startup. A missing attribute also falls back to the
 * documented default, where a missing token would leave the literal placeholder in a
 * comparison.
 */
export type HostSettings = {
  /**
   * The extension's version, which the top bar prints. The webview cannot read
   * `package.json` itself. It is a browser bundle, and the Vite config deliberately does not
   * hide an import of a value from outside `src/webview/`. Empty when no host filled it in,
   * and the bar then prints nothing and not a bare `v`.
   */
  version: string;
};

export function readHostSettings(root: HTMLElement): HostSettings {
  return {
    version: root.dataset.version ?? "",
  };
}
