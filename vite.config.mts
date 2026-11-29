/**
 * Vite build for the webview bundle.
 *
 * The webview is the one part of this repository that runs in a browser and not in Node,
 * so it gets its own build. `tsc -p .` still compiles `src/` to CommonJS for the extension
 * host and the web server, and this file compiles `src/webview/` to a single browser bundle.
 * The two builds never share output.
 */
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  // No React plugin. Vite compiles JSX itself, from `jsx: react-jsx` in the webview's
  // tsconfig. The plugin adds hot reload to a dev server, and this project only ever builds.
  plugins: [tailwindcss()],
  /**
   * This build has no alias for the `#git/*` specifiers, on purpose.
   *
   * Every import that the webview takes from the Node side is `import type`. TypeScript erases
   * those imports, so the bundler never sees one and an alias here would resolve nothing. Vite
   * would not need an alias even for an import that TypeScript kept, because Vite reads the
   * `imports` field of `package.json` itself.
   *
   * The alias that used to be here had one effect, and it was harmful. It silently redirected
   * an accidental value import from `out/*.js` to the TypeScript source, so a dropped `type`
   * keyword was harder to notice. An import that puts 11kB of `child_process` into a browser
   * bundle should be easy to notice.
   *
   * The `paths` block of `tsconfig.webview.json` resolves the types. That block is the one
   * copy of this mapping that the project needs.
   */
  build: {
    outDir: "media/dist",
    emptyOutDir: true,
    // The webview is Chromium, and its version follows the host's Electron, not the
    // browsers that a `browserslist` default would cover.
    target: "chrome120",
    // Off, because the bundle ships inside a locally built extension, where a smaller bundle
    // gains nothing. A readable bundle also makes the webview debuggable through
    // *Developer: Open Webview Developer Tools*.
    minify: false,
    /**
     * Emit the stylesheet as a file instead of injecting it at runtime.
     *
     * The page's policy requires this. The page ships `default-src 'none'` with no
     * `unsafe-inline`. For an IIFE build, Vite otherwise appends the CSS to the bundle and
     * creates a `<style>` element for it on load. The browser refuses that element, and the
     * smartlog renders completely unstyled. With code splitting off, Vite sends the CSS
     * through `assetFileNames` to `media/dist/app.css`, which the HTML links and the CSP
     * allows.
     */
    cssCodeSplit: false,
    sourcemap: true,
    rolldownOptions: {
      input: resolve(import.meta.dirname, "src/webview/main.tsx"),
      output: {
        /**
         * IIFE and not ES modules. A webview loads over the opaque `vscode-webview://` origin,
         * where module resolution and CORS differ from `http://` enough to be worth avoiding.
         * One self-contained script loads the same way in both hosts.
         */
        format: "iife",
        /**
         * Fixed names and not content hashes. Both hosts reference the bundle by name: the
         * extension through `asWebviewUri`, and the server through a static route. With a
         * hash, each host would have to read a manifest at runtime to find the bundle. Nothing
         * needs cache busting either, because the extension creates a new webview URI on every
         * open and the server sends `no-store`.
         */
        entryFileNames: "app.js",
        assetFileNames: "app.[ext]",
      },
    },
  },
});
