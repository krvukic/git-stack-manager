/**
 * Pull request badges: asserted, never photographed.
 *
 * A badge packs four independent facts into eleven pixels of monospace: number, state, CI
 * rollup, and review decision. A picture proves only that something small and coloured
 * appeared. The colour is the whole signal. These tests guard against a green tick where a red
 * cross belongs, and that defect is a class name, not a shape.
 *
 * The stand-in `gh` in the `fakeGitHub` fixture supplies the data, and its comment records why
 * each pull request looks the way it does. Read the two together: the fixture records what
 * GitHub answered, and these tests record what the tree drew.
 */
import { expect, reopen, test } from "./fixtures/demoRepo.mjs";
import {
  descriptionOf,
  expectMessage,
  selectCommit,
} from "./fixtures/interactions.mjs";

/**
 * @typedef {object} PullRequestBadge
 * @property {string} number
 * @property {string} state
 * @property {string | null} checks
 * @property {string | null} checksGlyph
 * @property {string | null} reviewGlyph
 * @property {string} url
 * @property {string} title
 */

/**
 * Map each branch pill in the tree to the pull request badge beside it.
 *
 * `BranchPills` emits a pill and its badges as flat siblings, so a branch owns every badge
 * between its own pill and the next one. That rule keeps a row with two branches unambiguous.
 * The function reads every badge in one page call and not through locators, because every
 * assertion below checks a class or a glyph, and a protocol round trip for each would turn one
 * read into thirty.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} [root]
 * @returns {Promise<Record<string, PullRequestBadge>>}
 */
async function pullRequestBadges(page, root = "#tree") {
  return page.evaluate(selector => {
    /** @type {Record<string, PullRequestBadge>} */
    const found = {};
    for (const pill of Array.from(
      document.querySelectorAll(selector + " .pill")
    )) {
      /** @type {HTMLElement | null} */
      let badge = null;
      for (
        let sibling = pill.nextElementSibling;
        sibling && !sibling.classList.contains("pill");
        sibling = sibling.nextElementSibling
      ) {
        if (sibling.classList.contains("prbadge")) {
          badge = /** @type {HTMLElement} */ (sibling);
        }
      }
      if (!badge) {
        continue;
      }
      const checks = /** @type {HTMLElement} */ (badge.querySelector(".ci"));
      const review = /** @type {HTMLElement} */ (
        badge.querySelector(".review")
      );
      // The `data-` reads fall back to empty strings. A badge that rendered without an
      // attribute is a real failure, and `""` fails the assertion that names the expected
      // value, where `undefined` would fail the property read instead.
      found[pill.textContent ?? ""] = {
        // The badge's text starts with the number, and the glyphs follow it.
        number: (badge.textContent ?? "").trim().split(/\s+/)[0] ?? "",
        // Read from `data-`, not from the class list. The state used to be inferred as
        // "whichever class is not `prbadge`", which stopped meaning anything once the
        // styling moved into utility classes on the same element.
        state: badge.dataset.prState ?? "",
        checks: checks ? (checks.dataset.ciState ?? null) : null,
        checksGlyph: checks ? checks.textContent : null,
        reviewGlyph: review ? review.textContent : null,
        url: badge.dataset.prUrl ?? "",
        title: badge.title,
      };
    }
    return found;
  }, root);
}

/**
 * Returns the badge beside `branch`. Without one, throws an error that lists the branches that
 * do have a badge.
 *
 * A missing entry has two causes that need opposite responses: the badge did not render, or
 * the demo generator no longer produces that branch. Reading the key directly reports both as
 * "cannot read property of undefined". The generator is edited far more often than the badge
 * code, so the list of drawn badges makes a renamed branch a one-line diagnosis.
 *
 * @param {Record<string, PullRequestBadge>} badges
 * @param {string} branch
 */
function badgeFor(badges, branch) {
  const badge = badges[branch];
  if (!badge) {
    throw new Error(
      `No pull request badge beside a "${branch}" pill. Branches drawn with one: ` +
        `${Object.keys(badges).join(", ") || "none"}. If the demo generator no longer ` +
        `creates ${branch}, retarget this assertion — the canned pull requests in ` +
        `fixtures/demoRepo.mjs are keyed by branch name.`
    );
  }
  return badge;
}

test("each pull request state gets its own badge", async ({ smartlog }) => {
  const badges = await pullRequestBadges(smartlog);

  // The state class colours the badge. `draft` is the one state that is not a GitHub state:
  // GitHub calls a draft OPEN and flags it separately. So a badge that read `open` for
  // pad-utils would have lost the flag, not mixed up two colours.
  expect(badgeFor(badges, "trim-utils")).toMatchObject({
    number: "#206",
    state: "open",
  });
  expect(badgeFor(badges, "pad-utils")).toMatchObject({
    number: "#205",
    state: "draft",
  });
  expect(badgeFor(badges, "case-utils")).toMatchObject({
    number: "#198",
    state: "open",
  });
  expect(badgeFor(badges, "local-experiment")).toMatchObject({
    number: "#173",
    state: "closed",
  });
  expect(badgeFor(badges, "fix-slugify-unicode")).toMatchObject({
    number: "#142",
    state: "merged",
  });

  // The tooltip spells the state out, and it is the only place that names a draft in words.
  expect(badgeFor(badges, "pad-utils").title).toContain("open (draft)");
  expect(badgeFor(badges, "fix-slugify-unicode").title).toContain("merged");
  // The demo's fix-slugify-unicode diverged from what merged, so the branch stays. Only the
  // badge beside it gives the reason.
  expect(badgeFor(badges, "fix-slugify-unicode").title).toMatch(
    /The branch stays because it holds commits its pull request never had/
  );
  expect(badgeFor(badges, "fix-slugify-unicode").title).toContain(
    "fix(slugify): strip diacritics so accented input slugifies"
  );
});

test("the badge shows the worst check of the CI rollup", async ({
  smartlog,
}) => {
  const badges = await pullRequestBadges(smartlog);

  // One red job among two green ones. A rollup that took the majority, the first entry, or
  // the last entry would read green here.
  expect(badgeFor(badges, "case-utils")).toMatchObject({
    checks: "failure",
    checksGlyph: "✗",
  });
  expect(badgeFor(badges, "case-utils").title).toContain("checks: failure");

  // The same red badge through the other branch of the rollup code: a legacy commit status
  // has `state`, not `conclusion`, and calls a broken run ERROR.
  expect(badgeFor(badges, "parse-dates")).toMatchObject({
    number: "#191",
    checks: "failure",
  });

  // A queued job beside a green one is not yet a pass, so the badge shows pending and not
  // success.
  expect(badgeFor(badges, "pad-utils")).toMatchObject({
    checks: "pending",
    checksGlyph: "●",
  });
  expect(badgeFor(badges, "pad-utils").title).toContain("checks: pending");

  // Green, despite a skipped job. A workflow that skips most of its jobs must not read as
  // pending forever.
  expect(badgeFor(badges, "trim-utils")).toMatchObject({
    checks: "success",
    checksGlyph: "✓",
  });

  // A cancelled check is the only check here. GitHub's own rollup counts it as a failure, and
  // not as no check having run.
  expect(badgeFor(badges, "local-experiment")).toMatchObject({
    checks: "failure",
    checksGlyph: "✗",
  });
  expect(badgeFor(badges, "local-experiment").title).toContain(
    "checks: failure"
  );
  // And a pull request that GitHub ran no checks for.
  expect(badgeFor(badges, "fix-slugify-unicode").checks).toBeNull();
});

test("the review decision shows beside the checks", async ({ smartlog }) => {
  const badges = await pullRequestBadges(smartlog);

  // Approved and passing both draw a tick, in two elements: `.review` and `.ci`. So an
  // assertion on the glyph alone cannot tell the two apart.
  expect(badgeFor(badges, "trim-utils").reviewGlyph).toBe("✓");
  expect(badgeFor(badges, "trim-utils").title).toContain("review: approved");

  // A distinct glyph, in the same `.review` span as the tick above. A badge that hard-coded
  // one symbol per span would pass the approved case and fail here.
  expect(badgeFor(badges, "case-utils").reviewGlyph).toBe("↻");
  expect(badgeFor(badges, "case-utils").title).toContain(
    "review: changes requested"
  );

  expect(badgeFor(badges, "pad-utils").reviewGlyph).toBe("○");
  expect(badgeFor(badges, "pad-utils").title).toContain(
    "review: review required"
  );

  // GitHub recorded no decision, so the badge has no glyph and no tooltip clause. It has no
  // empty span either.
  expect(badgeFor(badges, "local-experiment").reviewGlyph).toBeNull();
  expect(badgeFor(badges, "local-experiment").title).not.toContain("review:");
});

test("a branch that has had several pull requests shows the open one, or else the newest", async ({
  smartlog,
}) => {
  const badges = await pullRequestBadges(smartlog);

  // case-utils has a closed #204 and an open #198, and GitHub lists the closed one first.
  // fix-slugify-unicode has no open pull request, so the badge shows the newest of its two
  // closed or merged ones, and GitHub lists that one first. Taking the first entry satisfies
  // one of these assertions and fails the other, and so does taking the last.
  expect(badgeFor(badges, "case-utils").number).toBe("#198");
  expect(badgeFor(badges, "case-utils").url).toContain("/pull/198");
  expect(badgeFor(badges, "fix-slugify-unicode").number).toBe("#142");
});

test("a branch with no pull request has no badge", async ({ smartlog }) => {
  const badges = await pullRequestBadges(smartlog);

  // These branches were never submitted, and their sync badge already shows that. A pull
  // request badge here would claim something that GitHub never reported. The loop reads the
  // map directly and not through `badgeFor`, which exists to fail on a missing entry.
  for (const branch of [
    "escape-html",
    "mask-utils",
    "redact-utils",
    "wip-titlecase",
  ]) {
    expect(badges[branch]).toBeUndefined();
  }
  // And the stale record: the stand-in returns a merged pull request for a branch that this
  // repository does not have, and that pull request must not appear anywhere.
  const rendered = await smartlog.locator("#tree").innerHTML();
  expect(rendered).not.toContain("/pull/189");
  expect(rendered).not.toContain("add-words");
});

test("clicking a badge opens that pull request, and the sidebar's badge does too", async ({
  smartlog,
}) => {
  // The test intercepts the request. The server's `openUrl` passes the URL to `xdg-open`, so
  // an unrouted click would launch a real browser on the machine that runs the suite.
  /** @type {string[]} */
  const opened = [];
  await smartlog.route("**/api/openUrl", async route => {
    opened.push(JSON.parse(route.request().postData() ?? "{}").url);
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });

  const badges = await pullRequestBadges(smartlog);
  // The click finds the badge by the URL that the badge beside the case-utils pill has. So
  // the assertion covers the pairing of branch and badge as well as the click: a badge wired
  // to the neighbouring branch's pull request would open #206 or #205 here.
  await smartlog
    .locator(
      `#tree .prbadge[data-pr-url="${badgeFor(badges, "case-utils").url}"]`
    )
    .click();
  await expect
    .poll(() => opened)
    .toEqual(["https://github.com/example/strkit/pull/198"]);

  // The sidebar draws the same badges through its own `BranchPills`, so a click there has to
  // open the same pull request.
  await selectCommit(smartlog, "feat(case): add snakeCase");
  const sidebarBadges = await pullRequestBadges(smartlog, "#sidebar");
  expect(badgeFor(sidebarBadges, "case-utils")).toMatchObject({
    number: "#198",
    state: "open",
  });
  await smartlog.locator("#sidebar .prbadge").click();
  await expect.poll(() => opened).toHaveLength(2);
  expect(opened[1]).toBe("https://github.com/example/strkit/pull/198");
});

test("Submit offers to update the pull request a branch already has", async ({
  smartlog,
}) => {
  // This label and tooltip exist only once a branch has a pull request, and this test is the
  // first to reach them. `submit.spec.mjs` covers the wording for a new pull request. The test
  // clicks nothing: it checks how the sidebar reads the cached status, and pushes nothing.
  await selectCommit(smartlog, "feat(case): add snakeCase");
  await expect(smartlog.locator("#btn-submit")).toHaveText("Submit → #198");
  await expect(smartlog.locator("#btn-submit")).toHaveAttribute(
    "title",
    /Push case-utils and update pull request #198/
  );
});

test("deleting merged branches takes only a branch at the merged commit, and none that Undo restored", async ({
  smartlog,
  demoRepository,
}) => {
  const pill = smartlog.locator("#tree .pill", {
    hasText: /^fix-slugify-unicode$/,
  });
  const exists = async () =>
    (
      await demoRepository.git([
        "for-each-ref",
        "--format=%(refname)",
        "refs/heads/fix-slugify-unicode",
      ])
    ).trim() !== "";

  await smartlog.locator("#btn-config").click();
  await smartlog
    .locator('#seg-deletemerged button[data-deletemerged="on"]')
    .click();
  await smartlog.locator("#btn-config-close").click();

  // #142 merged the commit that was pushed, and the branch was amended afterwards, so it
  // holds work that the pull request never had.
  await reopen(smartlog);
  await expect(pill).toHaveCount(1);
  expect(await exists()).toBe(true);

  // Without the amend, the branch is at exactly the commit that merged.
  await demoRepository.git([
    "branch",
    "-f",
    "fix-slugify-unicode",
    "origin/fix-slugify-unicode",
  ]);
  await reopen(smartlog);
  await expectMessage(smartlog, "Deleted merged branch fix-slugify-unicode");
  await expect(pill).toHaveCount(0);
  expect(await exists()).toBe(false);
  await expect(smartlog.locator("#btn-undo")).toHaveAttribute(
    "title",
    /Delete merged branches/
  );

  await smartlog.locator("#btn-undo").click();
  await expect(pill).toHaveCount(1);
  // The setting is still on and a reload starts the page again, but the branch that Undo
  // restored stays.
  await reopen(smartlog);
  await expect(pill).toHaveCount(1);
  expect(await exists()).toBe(true);
});

/**
 * The stack status, which replaces the sync badge of every branch in a stack.
 *
 * case-utils → pad-utils → trim-utils is the demo's linked stack, and trim-utils has one
 * commit that was never pushed. So the three rows show one badge between them, and the badge
 * changes only when the status of the whole stack changes.
 */
const STATUS_BADGE = '[data-badge]:not([data-badge="stackpos"])';

/**
 * @param {import("@playwright/test").Page} page
 * @param {string} subject
 */
function statusBadgeOn(page, subject) {
  return page.locator("#tree .row", { hasText: subject }).locator(STATUS_BADGE);
}

test("a stack's top row shows one status for the stack, and its other rows show none", async ({
  smartlog,
}) => {
  const top = statusBadgeOn(
    smartlog,
    "test(pad): cover padStart (local, unpushed)"
  );
  await expect(top).toHaveText("to submit");
  expect(await descriptionOf(top)).toBe(
    "Branches have local commits that are not on GitHub. Submit stack pushes them."
  );
  // The branches below the top show no badge of their own, because the stack's badge replaces
  // it.
  await expect(statusBadgeOn(smartlog, "feat(pad): add padStart")).toHaveCount(
    0
  );
  await expect(
    statusBadgeOn(smartlog, "feat(case): add snakeCase")
  ).toHaveCount(0);
  // A branch with nothing stacked on it keeps the badge it always had.
  await expect(statusBadgeOn(smartlog, "feat: add escapeHtml")).toHaveText(
    "not submitted"
  );

  // The sidebar shows the sentence in full on any branch of the stack. The row has room for
  // two words only.
  await selectCommit(smartlog, "feat(pad): add padStart");
  await expect(smartlog.locator("#stack-status")).toHaveText(
    "Branches have local commits that are not on GitHub. Submit stack pushes them."
  );
});

test("submitting the stack changes its status to in sync", async ({
  smartlog,
}) => {
  const subject = "test(pad): cover padStart (local, unpushed)";
  await selectCommit(smartlog, subject);
  await smartlog.locator("#btn-submit-stack").click();
  await expectMessage(smartlog, "Submitted 3 branches");

  await expect(statusBadgeOn(smartlog, subject)).toHaveText("in sync");
  await expect(smartlog.locator("#stack-status")).toHaveText(
    "Every branch matches GitHub. Nothing to do."
  );
});
