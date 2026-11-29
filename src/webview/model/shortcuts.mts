/**
 * Every key this view responds to, in one table.
 *
 * The keydown handler dispatches from this list and not from a parallel `switch`. So a key
 * cannot work while it is unlisted, and a listed key cannot stop working. The inline version
 * claimed that and did not do it: `SHORTCUTS` fed only the drawer, and the handler was
 * hand-written beside it. The `action` field joins the two.
 *
 * The groups follow the order in which a reader looks for a key: moving about, then acting,
 * then what is on screen. `keys` holds every key that runs the action, including the display
 * forms. The drawer shows `↑` and the browser reports `ArrowUp`, so both are listed, and
 * `eventKeys` holds the ones that a keyboard can actually produce.
 */

/** The named actions that the handler implements. A new action here forces a new case there. */
export type ShortcutAction =
  | "selectAbove"
  | "selectBelow"
  | "gotoSelected"
  | "closeTopmost"
  | "absorb"
  | "undo"
  | "refresh"
  | "toggleActivity"
  | "toggleHelp";

export type Shortcut = {
  /** Keys that trigger it. A display-only glyph is paired with its `event.key`. */
  keys: string[];
  /** The keys that the browser reports, when they differ from what the drawer shows. */
  eventKeys?: string[];
  what: string;
  action: ShortcutAction;
};

export type ShortcutGroup = {
  heading: string;
  keys: Shortcut[];
  /**
   * Rows that the drawer shows in place of `keys`, for keys that an element handles while it
   * has focus.
   *
   * These keys never reach the document handler, so they have no action to dispatch. They
   * are still listed, because a reader who asks "how do I resize this" looks in the drawer.
   */
  rows?: { keys: string[]; what: string }[];
};

export const SHORTCUTS: ShortcutGroup[] = [
  {
    heading: "Moving around the tree",
    keys: [
      {
        keys: ["↑", "k"],
        eventKeys: ["ArrowUp", "k"],
        what: "Select the commit above",
        action: "selectAbove",
      },
      {
        keys: ["↓", "j"],
        eventKeys: ["ArrowDown", "j"],
        what: "Select the commit below",
        action: "selectBelow",
      },
      {
        keys: ["Enter"],
        what: "Goto the selected commit, which checks out its branch",
        action: "gotoSelected",
      },
      {
        keys: ["Escape"],
        what: "Close whatever is open: a diff, a panel, then the selection",
        action: "closeTopmost",
      },
    ],
  },
  {
    heading: "Acting on the repository",
    keys: [
      {
        keys: ["a"],
        what: "Absorb the working-copy changes into the commits owning those lines",
        action: "absorb",
      },
      {
        keys: ["u"],
        what: "Undo the last history edit, restoring the refs it moved",
        action: "undo",
      },
      {
        keys: ["r"],
        what: "Refresh: re-read local git state, then pull request status",
        action: "refresh",
      },
    ],
  },
  {
    heading: "Changing the view",
    keys: [
      {
        keys: ["l"],
        what: "Show or hide the Activity panel",
        action: "toggleActivity",
      },
      {
        keys: ["?"],
        what: "Show or hide this help",
        action: "toggleHelp",
      },
    ],
  },
  {
    heading: "Resizing the commit panel",
    keys: [],
    rows: [
      {
        keys: ["Tab"],
        what: "Focus the divider between the tree and the panel",
      },
      {
        keys: ["←", "→"],
        what: "Nudge the divider 16 pixels, while it holds focus",
      },
      {
        keys: ["Home"],
        what: "Restore the panel's default width, while the divider holds focus",
      },
    ],
  },
  {
    heading: "Resizing the changes view",
    keys: [],
    rows: [
      { keys: ["Tab"], what: "Focus either edge of the open changes view" },
      {
        keys: ["←", "→"],
        // Twice the travel, because the view is centred: the far edge moves as well.
        what: "Move the focused edge 16 pixels, changing the width by 32",
      },
      {
        keys: ["Home"],
        what: "Restore the view's default width, while an edge holds focus",
      },
    ],
  },
];

/**
 * A map from `event.key` to action, built from the table above.
 *
 * The handler reads one map and no `switch`, so it cannot respond to a key that the drawer
 * does not list. Where a row has `eventKeys`, the map takes those keys, because the browser
 * never reports a display glyph like `↑`.
 */
export function shortcutActionsByKey(): Map<string, ShortcutAction> {
  const byKey = new Map<string, ShortcutAction>();
  for (const group of SHORTCUTS) {
    for (const shortcut of group.keys) {
      for (const key of shortcut.eventKeys ?? shortcut.keys) {
        byKey.set(key, shortcut.action);
      }
    }
  }
  return byKey;
}
