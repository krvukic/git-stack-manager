/**
 * Loading, and what the UI does when a read goes wrong.
 *
 * These tests came from unit tests that drove the old imperative renderer through a
 * hand-written DOM shim. They are here and not in a new harness because each one tests a
 * *response* that the UI has to handle. Forging a response needs a transport, and `page.route`
 * already provides one in the browser. No other test covers these paths: the fixture always
 * sends a well-formed response, so the failure paths would otherwise go untested.
 */
import { expect, reopen, test } from "./fixtures/demoRepo.mjs";

/**
 * Pull request status costs a `gh` round trip of about one second. So the first paint uses the
 * cached status, and the UI fetches once afterwards, in a separate request. A second fetch
 * doubles the cost of opening the panel.
 *
 * The test counts requests at the endpoint, because the stand-in `gh`'s own call log cannot
 * show a duplicate. The server caches the result for a minute, so it serves a duplicate request
 * from that cache and spawns no subprocess. Counting `gh` calls reported one call either way,
 * so that count measures the cache and not the UI.
 */
test("pull request status is fetched once per load, and once more per Refresh", async ({
  smartlog,
}) => {
  let fetches = 0;
  smartlog.on("request", request => {
    if (request.url().endsWith("/api/pullRequests")) {
      fetches++;
    }
  });
  await reopen(smartlog);
  // The fixture stubs the poll out, so nothing else can start a fetch. Give the separate
  // request time to arrive before counting.
  await smartlog.waitForTimeout(500);
  expect(fetches).toBe(1);

  // This half is the one that catches the bug. *Refresh* reads local git state again, which
  // adopts a new model, and then asks for pull request status itself. A UI that fetched on
  // every model adoption, and not only on the first one, would fetch here as well and spend a
  // second round trip on every refresh. Counting only the first load cannot show that, because
  // the first load fetches once either way.
  await smartlog.locator("#btn-refresh").click();
  await expect(smartlog.locator("#btn-refresh")).toHaveText("Refresh");
  await smartlog.waitForTimeout(500);
  expect(fetches).toBe(2);
});

/**
 * Pull request status only adds to the tree, so a malformed response has to leave the screen
 * as it is. A UI that adopted the response unchecked would blank the tree: every row would
 * disappear seconds after a correct first paint, with no error to explain why.
 */
test("a malformed pull request response leaves the rendered tree intact", async ({
  smartlog,
}) => {
  const rowsBefore = await smartlog.locator("#tree .row").count();
  expect(rowsBefore).toBeGreaterThan(0);

  await smartlog.route("**/api/pullRequests", async route => {
    await route.fulfill({
      contentType: "application/json",
      // Only `rows` is wrong. `uncommitted` has to be a real array, because the selection
      // reconcile reads it *before* the UI adopts the model. A payload without it throws
      // there, and the tree stays for the wrong reason. This test asserted exactly that at
      // first, and passed with the guard deleted.
      body: JSON.stringify({
        ok: true,
        data: { uncommitted: [], rows: "not an array" },
      }),
    });
  });
  await smartlog.locator("#btn-refresh").click();
  await expect(smartlog.locator("#btn-refresh")).toBeEnabled();

  expect(await smartlog.locator("#tree .row").count()).toBe(rowsBefore);
});

/**
 * A failed first load has to show its error where the rows would be. The placeholder reads
 * "Loading…", so a failure with no message looks the same as a slow read. The reader then
 * waits instead of fixing the cause that the message would have named.
 */
test("a failed first load reports the error instead of staying on Loading…", async ({
  smartlog,
}) => {
  await smartlog.route("**/api/model", async route => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: false,
        error: "fatal: not a git repository",
      }),
    });
  });
  await smartlog.reload();

  await expect(smartlog.locator("#empty")).toContainText(
    "fatal: not a git repository"
  );
  await expect(smartlog.locator("#empty")).not.toContainText("Loading");
});
