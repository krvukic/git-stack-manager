/**
 * Prettier configuration. Prettier owns layout and import order, so neither is a review
 * topic. `docs/STYLE_GUIDE.md` covers what a formatter cannot settle.
 *
 * The Tailwind class sorter runs on the webview, which holds all the Tailwind classes. The
 * sorter must stay last in `plugins`, because it rewrites the class strings that the other
 * plugins have already formatted. Earlier in the list, its output would depend on the order
 * in which the plugins ran.
 *
 * @type {import("prettier").Config}
 */
module.exports = {
  arrowParens: "avoid",
  trailingComma: "es5",
  plugins: [
    require.resolve("@ianvs/prettier-plugin-sort-imports"),
    require.resolve("prettier-plugin-tailwindcss"),
  ],
  /**
   * The stylesheet from which the sorter reads this project's classes.
   *
   * Without it, the plugin sorts against stock Tailwind. The plugin then does not recognise
   * any token that `theme.css` defines (`bg-card`, `text-muted`, the `@custom-variant`s), and
   * leaves those classes unsorted. `format:check` passed, because the sorter silently did
   * nothing to the very classes that needed sorting.
   */
  tailwindStylesheet: "./src/webview/styles.css",
  importOrder: ["<THIRD_PARTY_MODULES>", "^[./]"],
  // A feature gate, not a pin. The sorter turns on each newer import syntax once this version
  // reaches the TypeScript release that introduced the syntax, and the sorter's highest gate
  // is 5.0.0. Raise this version only when the plugin adds a gate above 5.0.0.
  importOrderTypeScriptVersion: "5.0.2",
  importOrderParserPlugins: ["typescript", "jsx", "decorators-legacy"],
};
