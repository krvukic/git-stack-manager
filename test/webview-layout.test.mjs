/**
 * Everything that the UI reads back at startup: the config settings, and the three
 * measurements that a reader can drag. Those are the sidebar's width, the changes overlay's
 * width, and a message box's height.
 *
 * All of them come from persisted state, so each can arrive as a value that another version
 * wrote, a hand-edited value, or nothing at all. Every case below is a value that a person
 * could plausibly leave behind. A bad value here does not throw. It renders a tree that
 * nobody can use, or a diff in a 40-pixel column.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHANGES_MIN_WIDTH,
  CHANGES_SIDE_MARGIN,
  clampChangesWidth,
  defaultChangesWidth,
  maxChangesWidth,
} from "../src/webview/model/changesWidth.mts";
import {
  badgeFontFor,
  clamp,
  CONFIG_DEFAULTS,
  parseConfig,
  PILL_MAX_CHARS_RANGE,
  pillMaxWidth,
} from "../src/webview/model/config.mts";
import {
  clampMessageHeight,
  COMMIT_BODY_MIN_HEIGHT,
  DESCRIPTION_MIN_HEIGHT,
  MESSAGE_BOX_MARGIN,
} from "../src/webview/model/messageHeight.mts";
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  TREE_MIN_WIDTH,
} from "../src/webview/model/sidebarWidth.mts";

test("an absent stored config leaves every default in place", () => {
  assert.deepEqual(parseConfig({}), CONFIG_DEFAULTS);
  assert.deepEqual(parseConfig(null), CONFIG_DEFAULTS);
  assert.deepEqual(parseConfig("nonsense"), CONFIG_DEFAULTS);
});

test("a stored config is adopted field by field", () => {
  const config = parseConfig({
    pillSide: "right",
    wrapRows: true,
    fileClick: "diff",
    textFont: 16,
    pillFont: 14,
    pillMaxChars: 20,
    showDate: true,
    showLineCounts: true,
    dimOtherAuthors: true,
    draftByDefault: true,
    deleteMergedBranches: true,
  });
  assert.deepEqual(config, {
    pillSide: "right",
    wrapRows: true,
    fileClick: "diff",
    textFont: 16,
    pillFont: 14,
    pillMaxChars: 20,
    showDate: true,
    showLineCounts: true,
    dimOtherAuthors: true,
    draftByDefault: true,
    deleteMergedBranches: true,
  });
});

/**
 * The reason that the parser reads field by field and does not spread the stored object. A
 * value from a future version, or a hand-edited one, must never make the tree unusable.
 */
test("an unrecognised choice falls back to the default and is not adopted", () => {
  const config = parseConfig({ pillSide: "middle", fileClick: "terminal" });
  assert.equal(config.pillSide, CONFIG_DEFAULTS.pillSide);
  assert.equal(config.fileClick, CONFIG_DEFAULTS.fileClick);
});

test("only a stored true turns on deleting merged branches", () => {
  // The one setting that deletes something, so a hand-edited "true" string or a 1 left by
  // another tool must not count as consent.
  assert.equal(CONFIG_DEFAULTS.deleteMergedBranches, false);
  assert.equal(
    parseConfig({ deleteMergedBranches: "true" }).deleteMergedBranches,
    false
  );
  assert.equal(
    parseConfig({ deleteMergedBranches: 1 }).deleteMergedBranches,
    false
  );
});

test("a stored size outside the slider's range is pulled back into it", () => {
  assert.equal(parseConfig({ textFont: 400 }).textFont, 20);
  assert.equal(parseConfig({ textFont: 1 }).textFont, 10);
  assert.equal(parseConfig({ pillFont: 0 }).pillFont, 8);
  assert.equal(parseConfig({ pillFont: 99 }).pillFont, 18);
});

test("a size that is not a number is ignored, including NaN", () => {
  assert.equal(
    parseConfig({ textFont: "16" }).textFont,
    CONFIG_DEFAULTS.textFont
  );
  assert.equal(
    parseConfig({ textFont: NaN }).textFont,
    CONFIG_DEFAULTS.textFont
  );
  assert.equal(
    parseConfig({ textFont: Infinity }).textFont,
    CONFIG_DEFAULTS.textFont
  );
});

test("a fractional size is rounded, not merely bounded", () => {
  // A font size reaches CSS as whole pixels, so half a pixel of slider travel would
  // otherwise round differently in each browser.
  assert.equal(clamp(13.6, 10, 20), 14);
  assert.equal(clamp(-5, 10, 20), 10);
});

test("badge text tracks the pill size, with a floor of its own", () => {
  assert.equal(badgeFontFor(11), 10, "the ratio the fixed sizes had");
  assert.equal(badgeFontFor(8), 7);
});

test("parseConfig clamps a stored pill length into the slider's range", () => {
  assert.equal(parseConfig({ pillMaxChars: 2 }).pillMaxChars, 12);
  assert.equal(parseConfig({ pillMaxChars: 500 }).pillMaxChars, 48);
  assert.equal(
    parseConfig({ pillMaxChars: "24" }).pillMaxChars,
    CONFIG_DEFAULTS.pillMaxChars
  );
});

/** Covers the `ch` contract `pillMaxWidth` documents, including its off position. */
test("the pill cap reaches CSS as characters, and the top of the range turns it off", () => {
  assert.equal(pillMaxWidth(24), "24ch");
  assert.equal(pillMaxWidth(12), "12ch");
  assert.equal(pillMaxWidth(PILL_MAX_CHARS_RANGE.max), "none");
  // A stored value above the range clamps to the off position rather than to a wide cap,
  // so an upgrade that lowers the ceiling cannot start clipping what was unclipped.
  assert.equal(
    pillMaxWidth(parseConfig({ pillMaxChars: 500 }).pillMaxChars),
    "none"
  );
});

test("a sidebar width inside the bounds is kept", () => {
  assert.equal(clampSidebarWidth(SIDEBAR_DEFAULT_WIDTH, 1400), 380);
});

test("a sidebar width outside the bounds stops at them", () => {
  assert.equal(clampSidebarWidth(10, 1400), SIDEBAR_MIN_WIDTH);
  assert.equal(clampSidebarWidth(5000, 1400), SIDEBAR_MAX_WIDTH);
});

/**
 * The viewport term. Both measured bounds assume a wide window, so a narrow window has to
 * lower the ceiling. Otherwise a 640px panel restored into a 900px window leaves the tree
 * with 260px, well under the 440px that the tree itself needs.
 */
test("a narrow window lowers the ceiling so the tree keeps its minimum", () => {
  const applied = clampSidebarWidth(SIDEBAR_MAX_WIDTH, 900);
  assert.equal(applied, 900 - TREE_MIN_WIDTH);
  assert.ok(applied < SIDEBAR_MAX_WIDTH);
});

/**
 * The floor takes precedence over the viewport clamp. A window too narrow for even the
 * minimum has to leave the panel usable and not collapse it to nothing, because the panel
 * holds the message editor, and nobody can type into a zero-width editor.
 */
test("a window too narrow for either bound keeps the panel at its floor", () => {
  assert.equal(clampSidebarWidth(500, 400), SIDEBAR_MIN_WIDTH);
});

/**
 * The overlay's default is the geometry it had while its width was fixed: a 12% inset on each
 * side, so 76% of the window. Pinned, because a reader who never drags an edge must see no
 * change at all, and because every full-page snapshot records this width.
 */
test("the changes overlay opens at the width its fixed inset gave it", () => {
  assert.equal(defaultChangesWidth(1400), 1064);
  assert.equal(defaultChangesWidth(1000), 760);
});

test("a changes width outside the bounds stops at them", () => {
  assert.equal(clampChangesWidth(80, 1400), CHANGES_MIN_WIDTH);
  assert.equal(clampChangesWidth(9000, 1400), 1400 - 2 * CHANGES_SIDE_MARGIN);
});

/**
 * The margin is the reason that the overlay is inset and not full-screen. The tree behind the
 * overlay shows the reader that the overlay is a step in a flow and not a new place.
 */
test("the widest changes view still leaves the tree visible on both sides", () => {
  assert.equal(maxChangesWidth(1400), 1304);
  assert.ok(1400 - maxChangesWidth(1400) >= 2 * CHANGES_SIDE_MARGIN);
});

/**
 * The floor takes precedence over the margin on a narrow window, as it does for the sidebar.
 * A diff narrower than its own lines wraps more than it shows, which is worse than covering
 * the tree.
 */
test("a window too narrow for the margin keeps the changes view readable", () => {
  assert.equal(maxChangesWidth(560), CHANGES_MIN_WIDTH);
  assert.equal(clampChangesWidth(540, 560), CHANGES_MIN_WIDTH);
  assert.equal(defaultChangesWidth(400), CHANGES_MIN_WIDTH);
});

test("a message height inside the bounds is kept, whichever box asked", () => {
  assert.equal(clampMessageHeight(300, DESCRIPTION_MIN_HEIGHT, 1000), 300);
  assert.equal(clampMessageHeight(300, COMMIT_BODY_MIN_HEIGHT, 1000), 300);
});

/**
 * Each box has its own floor, matching the `min-height` in its own markup: the commit panel's
 * description starts at 110px, and the working copy's draft body at 64px, since a draft body is
 * often left empty.
 */
test("a message height below a box's own floor stops at that floor", () => {
  assert.equal(
    clampMessageHeight(10, DESCRIPTION_MIN_HEIGHT, 1000),
    DESCRIPTION_MIN_HEIGHT
  );
  assert.equal(
    clampMessageHeight(10, COMMIT_BODY_MIN_HEIGHT, 1000),
    COMMIT_BODY_MIN_HEIGHT
  );
});

/**
 * The ceiling keeps room for the heading above the box and the buttons below it, so a height
 * stored on a tall monitor cannot hide the controls on a short one.
 */
test("a height stored on a taller window is cut to fit this one", () => {
  assert.equal(
    clampMessageHeight(2000, DESCRIPTION_MIN_HEIGHT, 900),
    900 - MESSAGE_BOX_MARGIN
  );
  // The floor still takes precedence on a window too short for even the margin.
  assert.equal(
    clampMessageHeight(2000, DESCRIPTION_MIN_HEIGHT, 150),
    DESCRIPTION_MIN_HEIGHT
  );
});

test("a fractional dragged measurement reaches CSS as whole pixels", () => {
  // A drag reports fractional coordinates on a scaled display, and half a pixel of height
  // would round differently in each browser.
  assert.equal(clampMessageHeight(220.4, DESCRIPTION_MIN_HEIGHT, 1000), 220);
  assert.equal(clampChangesWidth(900.6, 1400), 901);
});
