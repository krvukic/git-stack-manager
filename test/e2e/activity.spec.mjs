/**
 * The top bar's slot: what is running, and how far it got.
 *
 * `test/webview-activity.test.mjs` covers what the slot prints for each mix of operations. This
 * file covers the path that the events take to reach the slot: from the host, over the web
 * host's event stream, into the top bar. The action's own request is still waiting while the
 * events arrive.
 */
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./fixtures/demoRepo.mjs";
import { expectMessage, selectCommit } from "./fixtures/interactions.mjs";

test("the slot names a Submit stack and steps through its branches", async ({
  demoRepository,
  smartlog,
}) => {
  // A hook slows each push. The stand-in GitHub answers in milliseconds, which is too fast for
  // the test to read a step off the page.
  const hooks = join(demoRepository.path, ".git", "hooks");
  await mkdir(hooks, { recursive: true });
  await writeFile(join(hooks, "pre-push"), "#!/bin/sh\nsleep 0.5\n");
  await chmod(join(hooks, "pre-push"), 0o755);
  const slot = smartlog.locator("#activity-slot");
  // Nothing runs yet, so the top bar shows the freshness note in place of the slot.
  await expect(slot).toHaveCount(0);
  await expect(smartlog.locator("#pr-freshness")).toHaveCount(1);

  await selectCommit(smartlog, "test(pad): cover padStart (local, unpushed)");
  await smartlog.locator("#btn-submit-stack").click();

  await expect(slot).toContainText("Submit stack 1/3 · push case-utils");
  await expect(slot).toContainText("Submit stack 2/3 · push pad-utils");
  await expect(slot).toContainText("Submit stack 3/3 · push trim-utils");
  // The thin bar moves for as long as anything runs.
  await expect(smartlog.locator("#activity-bar .animate-activity")).toHaveCount(
    1
  );

  await expectMessage(smartlog, "Submitted 3 branches");
  await expect(smartlog.locator("#btn-refresh")).toBeEnabled();
  await expect(slot).toHaveCount(0);
  await expect(smartlog.locator("#activity-bar .animate-activity")).toHaveCount(
    0
  );
});
