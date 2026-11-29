/**
 * ESLint configuration.
 *
 * The rules here are the part of `STYLE_GUIDE.md` that a linter can check. A rule that the
 * guide states and a linter can verify belongs in this file, so that no reviewer has to
 * remember it. The rest stays with the reviewer: naming that carries domain meaning, and
 * comments that explain why.
 */
import js from "@eslint/js";
import betterTailwind from "eslint-plugin-better-tailwindcss";
import reactHooks from "eslint-plugin-react-hooks";
import typescriptEslint from "typescript-eslint";

/**
 * Style-guide rules that apply to every file, TypeScript or not.
 *
 * `as const` keeps each entry's tuple shape. Without it, `["error", "all"]` widens to
 * `string[]`, which does not satisfy ESLint's own `RuleEntry`, so the type check reports the
 * working config as one error.
 *
 * @satisfies {import("eslint").Linter.RulesRecord}
 */
const sharedRules = /** @type {const} */ ({
  // "Always use braces": a brace-less body silently excludes a second statement
  // added later.
  curly: ["error", "all"],
  eqeqeq: ["error", "always", { null: "ignore" }],
  "no-console": "error",
  "no-var": "error",
  "prefer-const": "error",
  // "Use Number.isFinite()/Number.isNaN(), not the global versions": the globals
  // coerce their argument, so isNaN("") is false.
  "no-restricted-globals": [
    "error",
    {
      name: "isNaN",
      message: "Use Number.isNaN(), because the global coerces its argument.",
    },
    {
      name: "isFinite",
      message:
        "Use Number.isFinite(), because the global coerces its argument.",
    },
  ],
});

/**
 * The type-aware rules, picked one by one and not taken as a preset.
 *
 * `recommendedTypeChecked` reports 67 findings here and `strictTypeChecked` reports 268. Two
 * stylistic rules account for 150 of the 268, and this project would switch both off again.
 * The following rules find something that a reviewer would want to know about:
 *
 * - `no-misused-promises` catches an async function passed where the type expects a function
 *   that returns `void`, which is 13 of the webview's event handlers. `no-floating-promises`
 *   is already on and cannot see them, because the code does not drop the promise. The code
 *   passes the promise to a caller that ignores it.
 * - `no-base-to-string` caught a real bug: `String()` on an `unknown` from parsed JSON in
 *   `pullRequests.ts`. If GitHub ever returned an object there, the call would yield
 *   `"[object Object]"` and silently fail every status comparison below it.
 * - The four `no-unsafe-*` rules cover the two places where untyped data enters: the VS Code
 *   API and the RPC bridge. They report values that became `any` by inference and not by
 *   annotation, which `no-explicit-any` cannot see.
 */
const typedRules = /** @type {const} */ ({
  "@typescript-eslint/no-misused-promises": "error",
  "@typescript-eslint/no-base-to-string": "error",
  "@typescript-eslint/no-unnecessary-type-assertion": "error",
  "@typescript-eslint/prefer-promise-reject-errors": "error",
  "@typescript-eslint/no-unsafe-argument": "error",
  "@typescript-eslint/no-unsafe-assignment": "error",
  "@typescript-eslint/no-unsafe-member-access": "error",
  "@typescript-eslint/no-unsafe-return": "error",
  "@typescript-eslint/no-unsafe-call": "error",
});

/**
 * DOM globals for the Node files that pass a function to `page.evaluate`.
 *
 * `page.evaluate` takes a function whose body runs in the browser, so `document` is in
 * scope there and nowhere else in the same file. Without these globals, `no-undef` reports
 * every such function.
 *
 * `as const` keeps each value's literal type, as it keeps each tuple in `sharedRules`.
 * Without it, each value widens to `string`, which does not satisfy ESLint's `GlobalsConfig`.
 *
 * @satisfies {import("eslint").Linter.Globals}
 */
const pageEvaluationGlobals = /** @type {const} */ ({
  document: "readonly",
  window: "readonly",
  getComputedStyle: "readonly",
  HTMLElement: "readonly",
  MouseEvent: "readonly",
  PointerEvent: "readonly",
  navigator: "readonly",
});

export default typescriptEslint.config(
  {
    ignores: [
      "out/**",
      "node_modules/**",
      ".demo-repo/**",
      "*.vsix",
      "media/dist/**",
    ],
  },

  js.configs.recommended,
  ...typescriptEslint.configs.recommended,

  {
    // The glob takes `.mts` as well as `.ts`. The webview's model and graph modules use
    // `.mts` so that Node can run them directly in the tests. A glob of `*.ts` matched none
    // of them, so only the recommended presets linted those nine files, with no
    // `no-console`, no `curly`, and none of the react-hooks rules.
    files: ["src/**/*.{ts,mts}"],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      ...sharedRules,

      // "Never use interface": interface declarations merge across files, which
      // lets distant code silently alter a shape.
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],

      // "Never use any": it disables checking for the value and spreads to everything that
      // the value touches.
      "@typescript-eslint/no-explicit-any": "error",

      // "No top-level arrow functions": declarations hoist, carry their name in stack traces,
      // and read as code rather than data. The guide covers module level only, because a
      // closure that captures local state has no declaration equivalent. So this selector
      // matches only `const f = () => …` at the top level.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "Program > VariableDeclaration > VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression)",
          message:
            "Top-level functions must use the `function` keyword, not an arrow.",
        },
        {
          selector: "TSEnumDeclaration",
          message: "Use a string union type instead of an enum.",
        },
      ],

      // Unused code is either a leftover or a mistake. A leading underscore exempts a
      // parameter that the code ignores on purpose.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],

      // A dropped promise loses its rejection, so every call here either awaits the promise
      // or discards it explicitly.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      ...typedRules,
    },
  },

  {
    /**
     * The webview runs in a browser, so it gets the DOM globals that the Node side never
     * uses, and its own tsconfig. The root `tsconfig.json` covers the Node code and excludes
     * this directory.
     *
     * `no-console` stays on here too. The browser console is for debugging, and the Activity
     * panel is where this UI reports what it did.
     */
    files: ["src/webview/**/*.{ts,mts,tsx}"],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.webview.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...sharedRules,
      ...reactHooks.configs.recommended.rules,
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      ...typedRules,
      /**
       * The Node side bans top-level arrow functions, and a component could be written as
       * one. But React components are `function` declarations by convention, so the rule
       * applies here unchanged. This block repeats the enum clause too, because the clause
       * is part of the same rule and nothing here needs an exemption from it.
       */
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "Program > VariableDeclaration > VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression)",
          message:
            "Top-level functions must use the `function` keyword, not an arrow.",
        },
        {
          selector: "TSEnumDeclaration",
          message: "Use a string union type instead of an enum.",
        },
      ],
    },
  },

  {
    /**
     * Tailwind class checks, resolved against this project's own theme.
     *
     * This block turns on six of the plugin's fifteen rules. The rest are noise here. For
     * example, `enforce-logical-properties` suggests `ms-`/`me-` over `ml-`/`mr-`, which is
     * 112 findings for a UI that never flips direction.
     *
     * `callees` names `classes()`, the helper that builds every conditional class list. The
     * plugin reads class strings in a `className` attribute and in the helpers that it knows
     * by name, and `classes` is not one of those. Without `callees`, every rule below would
     * skip the class lists that are most likely to hold a mistake.
     *
     * `enforce-canonical-classes` takes the root font size, which lets the rule see that
     * `min-h-[110px]` is `min-h-27.5`. Without a root font size, the rule compares no pixel
     * value with the spacing scale.
     */
    files: ["src/webview/**/*.tsx"],
    plugins: { "better-tailwindcss": betterTailwind },
    settings: {
      "better-tailwindcss": {
        entryPoint: "src/webview/styles.css",
        callees: ["classes"],
      },
    },
    rules: {
      /**
       * This rule catches a mistyped class name. It would have caught `class="rowhead"`,
       * two names fused into one, which `classes.ts` exists to prevent.
       *
       * Every name below is a deliberate hook and not a style, so the rule could go on only
       * after this allowlist existed. The names are of three kinds, and the kind determines
       * whether removing a name is safe:
       *
       * - Names that the end-to-end suite selects (`activity-command`, `activity-entry`,
       *   `activity-title`, `chip`, `chooselines`, `ci`, `dffile`, `dfimage`, `dfline`,
       *   `excluded`, `fp`, `hunk`, `hunk-head`, `iconbtn`, `item`, `linecount`, `ln`, `open`,
       *   `pick`, `pickfile`, `pickhunk`, `pickline`, `prbadge`, `review`, `seg`). Deleting one
       *   breaks a test and not the appearance.
       * - Names that a parent's class string targets with a descendant selector (`code`,
       *   `mark`, and the `graph.css` set). `[&>.mark]:text-add` in `ChangesOverlay` is an
       *   example. The parent names the child, so none of these names is unused.
       * - Names that `graph.css` styles (`badge`, `basehint`, `clickable`, `content`,
       *   `ellipsis-label`, `ellipsis-row`, `foreign`, `goto-btn`, `halo`, `node`, `pill`,
       *   `pillgroup`, `rail`, `railfill`, `row`, `sha`, `subject`, `youarehere`). `graph.css`
       *   is hand-written CSS that Tailwind never emitted.
       *
       * The patterns are anchored and are not bare names. The option takes regular
       * expressions, so an unanchored `row` would also allow a misspelled `rowhead`.
       */
      "better-tailwindcss/no-unknown-classes": [
        "error",
        {
          ignore: [
            "^activity-command$",
            "^activity-entry$",
            "^activity-title$",
            "^badge$",
            "^basehint$",
            "^chip$",
            "^chooselines$",
            "^ci$",
            "^clickable$",
            "^code$",
            "^commitdate$",
            "^content$",
            "^dffile$",
            "^dfimage$",
            "^dfline$",
            "^discard$",
            "^ellipsis-label$",
            "^ellipsis-row$",
            "^excluded$",
            "^files$",
            "^foreign$",
            "^fp$",
            "^goto-btn$",
            "^halo$",
            "^hunk$",
            "^hunk-head$",
            "^iconbtn$",
            "^item$",
            "^linecount$",
            "^linecounts$",
            "^ln$",
            "^mark$",
            "^node$",
            "^open$",
            "^pick$",
            "^pickfile$",
            "^pickhunk$",
            "^pickline$",
            "^pill$",
            "^pillgroup$",
            "^prbadge$",
            "^rail$",
            "^railfill$",
            "^review$",
            "^row$",
            "^seg$",
            "^sha$",
            "^subject$",
            "^trailing$",
            "^youarehere$",
          ],
        },
      ],
      "better-tailwindcss/no-conflicting-classes": "error",
      "better-tailwindcss/no-duplicate-classes": "error",
      "better-tailwindcss/no-deprecated-classes": "error",
      "better-tailwindcss/enforce-consistent-important-position": "error",
      "better-tailwindcss/enforce-canonical-classes": [
        "error",
        { rootFontSize: 16 },
      ],
      /**
       * `il0`–`il8` are hand-written in `graph.css` and not generated. Tailwind never emitted
       * these classes, so a name built by interpolation cannot make Tailwind purge one. The
       * rule is right in general and wrong for this one line.
       */
      "better-tailwindcss/no-concatenated-classes": "off",
    },
  },

  {
    // Tests drive the compiled output through `require`, so they are plain ESM
    // JavaScript rather than TypeScript.
    files: ["test/**/*.mjs", "scripts/**/*.mjs", "*.mjs"],
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        setImmediate: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
      },
    },
    rules: {
      ...sharedRules,
      // These are command-line programs: printing to the terminal is their output,
      // not stray debugging.
      "no-console": "off",
    },
  },

  {
    // Prettier resolves its config through `require`, so this one file is CommonJS while
    // everything else here is ESM. `module` and `require` are in scope there. Unless this
    // block declares them, `no-undef` reports the working config as two errors.
    files: ["prettier.config.js"],
    languageOptions: {
      globals: { module: "writable", require: "readonly" },
    },
  },

  {
    // The screenshot script drives a page the same way the suite does, so it needs the
    // page globals without the two Playwright-fixture exemptions below it.
    files: ["scripts/screenshot.mjs"],
    languageOptions: { globals: pageEvaluationGlobals },
  },

  {
    // The end-to-end suite runs in two runtimes. Most of it is Node, but a function passed
    // to `evaluate` runs in the browser, so `document` is in scope there.
    files: ["test/e2e/**/*.mjs"],
    languageOptions: { globals: pageEvaluationGlobals },
    rules: {
      // Playwright's fixture signature is `async ({}, use)` for a fixture that depends on
      // nothing. The empty pattern is the API, not an oversight.
      "no-empty-pattern": "off",
      // Git's own field and record separators are control characters, and the suite matches
      // them to render a readable snapshot.
      "no-control-regex": "off",
    },
  }
);
