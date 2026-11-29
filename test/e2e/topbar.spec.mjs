/**
 * The top bar and its drawers: descriptions, the version, the shortcut list.
 *
 * These are the first controls that a reader meets, and a picture tests them poorly. A tooltip
 * is a string, a version is four digits, and the shortcut drawer is a list whose contents
 * matter more than its shape.
 */
import { createRequire } from "node:module";
import { expect, test } from "./fixtures/demoRepo.mjs";
import { selectCommit } from "./fixtures/interactions.mjs";

/** The version that the extension's manifest declares, which the top bar has to show. */
const { version: MANIFEST_VERSION } = createRequire(import.meta.url)(
  "../../package.json"
);

/**
 * Tooltips.
 *
 * No assertion can reach the browser's `title` popup, because the browser draws it and the
 * page does not. So the descriptions could not be verified, and the popup was slow and
 * unstyled as well. The descriptions are now a real element, which makes this test possible.
 */
test("hovering a described control shows its description", async ({
  smartlog,
}) => {
  await smartlog.locator("#btn-pull").hover();
  await expect(smartlog.locator("#tip")).toBeVisible();
  await expect(smartlog.locator("#tip")).toContainText("fast-forward");

  // Moving the pointer away hides the tooltip, so it does not stay over the next control.
  await smartlog.locator("#repo-name").hover();
  await expect(smartlog.locator("#tip")).toBeHidden();

  // The row icons have descriptions too. They are the controls with no visible label, so a
  // missing tooltip there would leave a glyph with nothing to explain it.
  await selectCommit(smartlog, "wip(case): note small-word handling TODO");
  const row = smartlog.locator("#filelist .file").first();
  await row.hover();
  await row.locator(".iconbtn.file").hover();
  await expect(smartlog.locator("#tip")).toContainText("Open the current file");
});

/**
 * No assertion can reach the browser's own popup, so this test asserts the `title` that the
 * browser reads.
 *
 * The test dispatches the event inside the page and does not use `hover()`, because the claim
 * is about one task. The `title` has to be gone by the time the `mouseover` handlers return,
 * which is when the browser reads it. A real hover resolves some milliseconds later, and would
 * pass against a `title` removed at any point before the read.
 */
test("a hovered control loses its title before the tooltip's delay", async ({
  smartlog,
}) => {
  const state = await smartlog.locator("#btn-pull").evaluate(button => {
    button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    return {
      title: button.getAttribute("title"),
      description: button.dataset.tip ?? "",
      shown: document.querySelector("#tip.open") !== null,
    };
  });

  expect(state.title).toBeNull();
  expect(state.description).toContain("fast-forward");
  // The tooltip still waits for its delay. The `title` moved early, and the tooltip did not
  // show early.
  expect(state.shown).toBe(false);
});

test("pressing the right mouse button hides the tooltip", async ({
  smartlog,
}) => {
  // A top bar button and not a commit. A right-click on a commit opens the menu under the
  // pointer, and the pointer then leaves the commit for the menu, which hides the tooltip
  // anyway.
  await smartlog.locator("#btn-pull").hover();
  await expect(smartlog.locator("#tip")).toBeVisible();

  await smartlog.mouse.down({ button: "right" });

  await expect(smartlog.locator("#tip")).toBeHidden();
  await smartlog.mouse.up({ button: "right" });
});

test("a button pressed during the tooltip's delay cancels the tooltip", async ({
  smartlog,
}) => {
  await smartlog.locator("#btn-pull").evaluate(button => {
    button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    button.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 2 })
    );
  });

  // Wait longer than the delay. That is the only way to assert that no tooltip shows after
  // it.
  await smartlog.waitForTimeout(600);
  await expect(smartlog.locator("#tip")).toBeHidden();
});

test("every top bar control has a description", async ({ smartlog }) => {
  // A button whose only label is an icon, or whose label is a verb with no object, needs the
  // description more than the others. So this asserts that every button has one, in either
  // the live attribute or the copy that the tooltip layer moves it to.
  const undescribed = await smartlog.evaluate(() =>
    Array.from(
      /** @type {NodeListOf<HTMLButtonElement>} */ (
        document.querySelectorAll("#topbar button")
      )
    )
      .filter(button => {
        const text = button.dataset.tip || button.title || "";
        return text.trim().length < 25;
      })
      .map(button => button.id || button.textContent)
  );
  expect(undescribed).toEqual([]);
});

/**
 * The version the top bar prints.
 *
 * This is the only assertion on the number, because every picture prints a placeholder in its
 * place. The number goes from the manifest to a body data attribute to the bar, and a host
 * that stopped substituting the token would print `v__VERSION__`. The comparison against the
 * manifest makes that a failure.
 */
test("the top bar prints the version from the manifest", async ({
  smartlog,
}) => {
  await expect(smartlog.locator("#version")).toHaveText(`v${MANIFEST_VERSION}`);
});

test("the help drawer lists the keys, and ? opens it", async ({ smartlog }) => {
  await smartlog.keyboard.press("?");
  await expect(smartlog.locator("#help.open")).toBeVisible();
  // Every key that the handler acts on appears, which is the drawer's whole purpose. The keys
  // are matched by exact text and not by a built regex. `\?` needs escaping and `\k` is not a
  // valid escape, so a pattern built per key goes wrong easily.
  const caps = await smartlog.locator("#keys-body kbd").allTextContents();
  for (const key of ["k", "j", "Enter", "Escape", "a", "u", "r", "l", "?"]) {
    expect(caps).toContain(key);
  }

  // The legend is in the same drawer, so the one key opens both.
  await expect(smartlog.locator("#legend-body")).toBeVisible();
  // Drawers share a strip of screen, so opening another closes this one.
  await smartlog.locator("#btn-config").click();
  await expect(smartlog.locator("#help.open")).toBeHidden();
  await expect(smartlog.locator("#config.open")).toBeVisible();
});
