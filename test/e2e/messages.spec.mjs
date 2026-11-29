/**
 * The message box: errors that stay until dismissed, and a success that a timer clears.
 *
 * Its rules are unit tested through `reduceMessages`. These tests cover what only the page can
 * show: that a real refusal reaches the box and stays there through the actions that follow it,
 * and that the pointer holds a success on screen.
 */
import { expect, reopen, test } from "./fixtures/demoRepo.mjs";
import { expectMessage, selectCommit } from "./fixtures/interactions.mjs";

/** A branch stacked on one that was never pushed, which Submit refuses before it pushes. */
const UNPUSHED_BASE = "feat(redact): add redactEmails on top of mask";

/**
 * Raise Submit's refusal, the one error here that needs no setup.
 *
 * @param {import("@playwright/test").Page} smartlog
 */
async function raiseSubmitRefusal(smartlog) {
  await selectCommit(smartlog, UNPUSHED_BASE);
  await smartlog.locator("#btn-submit").click();
  await expect(smartlog.locator("#message-errors")).toContainText(
    "Submit the stack instead"
  );
}

test("an error stays through a success and a refresh, until its ✕ is clicked", async ({
  smartlog,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await raiseSubmitRefusal(smartlog);

  await smartlog.getByText(UNPUSHED_BASE).click({ button: "right" });
  await smartlog.getByText("Copy commit hash", { exact: true }).click();
  await expect(smartlog.locator("#message-info")).toContainText("Copied");
  await smartlog.locator("#btn-refresh").click();
  await expect(smartlog.locator("#btn-refresh")).toBeEnabled();

  // The success shows above the error, and neither it nor the refresh replaced the error.
  await expect(smartlog.locator("#message-errors")).toContainText(
    "Submit the stack instead"
  );
  // A single error shows no counter.
  await expect(smartlog.locator("#message-count")).toHaveCount(0);

  await smartlog.locator("#message-dismiss").click();
  await expect(smartlog.locator("#message-errors")).toBeEmpty();
});

test("two errors share the box, and the arrows step between them", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "--detach"]);
  await reopen(smartlog);
  await raiseSubmitRefusal(smartlog);
  // The same refusal again adds no entry.
  await smartlog.locator("#btn-submit").click();
  await smartlog.locator("#btn-pull").click();

  const errors = smartlog.locator("#message-errors");
  const count = smartlog.locator("#message-count");
  // The newer error raised the count and left the first one on screen.
  await expect(count).toHaveText("1 / 2");
  await expect(errors).toContainText("Submit the stack instead");
  await expect(errors.getByLabel("Previous error")).toBeDisabled();

  await errors.getByLabel("Next error").click();
  await expect(count).toHaveText("2 / 2");
  await expect(errors).toContainText("HEAD is detached");
  await expect(errors.getByLabel("Next error")).toBeDisabled();

  await smartlog.locator("#message-dismiss").click();
  await expect(errors).toContainText("Submit the stack instead");
  await expect(count).toHaveCount(0);
});

test("a success clears after four seconds, but stays while the pointer is over it", async ({
  smartlog,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Install the clock before the message appears, so the timer that clears the message runs
  // on this clock.
  await smartlog.clock.install();
  await smartlog.getByText(UNPUSHED_BASE).click({ button: "right" });
  await smartlog.getByText("Copy commit hash", { exact: true }).click();
  const info = smartlog.locator("#message-info");
  await expect(info).toContainText("Copied");

  await info.hover();
  await smartlog.clock.fastForward(10_000);
  await expect(info).toContainText("Copied");

  // When the pointer leaves, the four seconds start again in full.
  await smartlog.mouse.move(0, 0);
  await smartlog.clock.fastForward(3_500);
  await expect(info).toContainText("Copied");
  await smartlog.clock.fastForward(1_000);
  await expect(info).toBeEmpty();
});

test("Copy puts a failed command above its output", async ({
  demoRepository,
  smartlog,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Delete the branch while its row is still on screen, so the Goto that follows fails in git.
  await demoRepository.git(["branch", "-D", "escape-html"]);
  const row = smartlog.locator(".row", { hasText: "feat: add escapeHtml" });
  await row.hover();
  await row.locator(".goto-btn").click();
  await expectMessage(smartlog, "escape-html");

  await smartlog
    .locator("#message-errors")
    .getByRole("button", { name: "Copy" })
    .click();
  await expect(
    smartlog
      .locator("#message-errors")
      .getByRole("button", { name: "Copied ✓" })
  ).toBeVisible();
  const copied = await smartlog.evaluate(() => navigator.clipboard.readText());
  const [command, ...output] = copied.split("\n");
  expect(command).toBe("$ git switch escape-html");
  expect(output.join("\n")).toContain("escape-html");
});
