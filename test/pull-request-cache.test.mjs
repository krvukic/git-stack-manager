/**
 * The pull request cache: what it returns between fetches, and what a forced fetch does.
 *
 * Both subjects are about timing around `gh`, not about parsing `gh`'s output: a fetch that
 * answers late, and a refresh requested while another is running. So the stand-in `gh`
 * answers from a script, one reply per `api graphql` call. A test can then make the second
 * reply differ from the first, and check which one the caller got.
 *
 * `check-rollup.test.mjs` and `webview-badges.test.mjs` cover the badge fields. No test here
 * asserts a glyph.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PullRequestService } from "#github/pullRequests";
import { present } from "./present.mjs";
import { scratchRoot } from "./repoFixture.mjs";

/** @typedef {import("#github/pullRequests").PullRequestStatus} PullRequestStatus */

/** The branch that every test here asks about, and its tip commit. */
const TIPS = [{ name: "feature-a", sha: "a".repeat(40) }];

/**
 * `c0`'s answer for `TIPS[0]`'s commit, as GitHub's GraphQL API would shape it: the commit's
 * own rollup, and the pull request associated with that exact commit.
 *
 * @param {Partial<Record<string, unknown>>} [fields]
 */
function commitNode(fields = {}) {
  return {
    statusCheckRollup: { state: "SUCCESS" },
    associatedPullRequests: {
      nodes: [
        {
          number: 7,
          state: "OPEN",
          isDraft: false,
          title: "feat: part A",
          url: "https://github.com/example/example/pull/7",
          headRefName: "feature-a",
          headRefOid: TIPS[0].sha,
          reviewDecision: "APPROVED",
        },
      ],
    },
    ...fields,
  };
}

/** `c0`'s answer while GitHub has associated no pull request with this commit yet. */
const NOTHING_FOUND = {
  associatedPullRequests: { nodes: [] },
};

/**
 * Puts a `gh` on PATH that answers `api graphql` from a script, one reply per call.
 *
 * A reply can sleep before it answers, so a test can hold one fetch open while it asks for
 * another. The script writes the call counter before the sleep, so a concurrent second call
 * reads the next reply and does not repeat this one.
 *
 * @param {import("node:test").TestContext} t
 * @param {{ output: unknown, sleepMilliseconds?: number }[]} replies
 */
function installScriptedGh(t, replies) {
  const root = scratchRoot(t, "gsm-pr-cache-");
  const binDirectory = join(root, "fakebin");
  const repliesPath = join(root, "replies.json");
  const counterPath = join(root, "calls");
  mkdirSync(binDirectory, { recursive: true });
  writeFileSync(repliesPath, JSON.stringify(replies));
  writeFileSync(counterPath, "0");
  writeFileSync(
    join(binDirectory, "gh"),
    `#!/usr/bin/env node
const fs = require("fs");
const replies = JSON.parse(fs.readFileSync(${JSON.stringify(repliesPath)}, "utf8"));
const called = Number(fs.readFileSync(${JSON.stringify(counterPath)}, "utf8"));
fs.writeFileSync(${JSON.stringify(counterPath)}, String(called + 1));
const reply = replies[Math.min(called, replies.length - 1)];
process.stdin.resume();
process.stdin.on("end", () => {
  setTimeout(
    () =>
      process.stdout.write(
        JSON.stringify({
          data: { repository: { n0: { nodes: [] }, c0: reply.output } },
        })
      ),
    reply.sleepMilliseconds || 0
  );
});
`,
    { mode: 0o755 }
  );

  const originalPath = process.env.PATH;
  process.env.PATH = `${binDirectory}:${originalPath}`;
  t.after(() => {
    process.env.PATH = originalPath;
  });
  return {
    cwd: root,
    callCount: () => Number(readFileSync(counterPath, "utf8")),
  };
}

/**
 * What submit knows about a pull request that it just opened: a number and the text it wrote,
 * and nothing about checks, which have not run against the new head yet.
 *
 * @returns {PullRequestStatus}
 */
function statusFromSubmit() {
  return {
    number: 7,
    state: "OPEN",
    isDraft: false,
    title: "feat: part A",
    url: "https://github.com/example/example/pull/7",
    headSha: "",
    reviewDecision: null,
    checks: null,
    stack: null,
  };
}

test("the cache returns a pull request recorded at submit time until the fetch has it", async t => {
  // Right after a submit, GitHub has not finished associating the new pull request with its
  // commit. So the first fetch finds nothing for a branch whose pull request already exists.
  const gh = installScriptedGh(t, [
    { output: NOTHING_FOUND },
    { output: commitNode() },
    { output: NOTHING_FOUND },
  ]);
  const service = new PullRequestService(gh.cwd);

  await service.refresh(TIPS, true);
  assert.equal(service.cached().get("feature-a"), undefined);

  service.remember("feature-a", statusFromSubmit());
  const recorded = present(
    service.cached().get("feature-a"),
    "the recorded pull request for feature-a"
  );
  assert.equal(recorded.number, 7);
  // The record holds only what submit read, and nothing is invented.
  assert.equal(recorded.checks, null);
  assert.equal(recorded.reviewDecision, null);

  // The fetch caught up. Its copy carries the checks and the review decision, which a record
  // taken at submit time cannot have, so the fetched copy must replace the record.
  await service.refresh(TIPS, true);
  const fetched = present(
    service.cached().get("feature-a"),
    "the fetched pull request for feature-a"
  );
  assert.equal(fetched.checks, "success");
  assert.equal(fetched.reviewDecision, "APPROVED");

  // The record is gone after that fetch. A branch whose pull request the fetch no longer
  // reports must stop showing one.
  await service.refresh(TIPS, true);
  assert.equal(service.cached().get("feature-a"), undefined);
});

test("a forced refresh runs its own fetch instead of joining one that is already running", async t => {
  const gh = installScriptedGh(t, [
    { output: NOTHING_FOUND, sleepMilliseconds: 300 },
    { output: commitNode() },
  ]);
  const service = new PullRequestService(gh.cwd);

  // The first paint's fetch is still running when the second caller arrives. This is the
  // submit case: the running fetch started before the pull request existed.
  const background = service.refresh(TIPS);
  const forced = await service.refresh(TIPS, true);
  await background;

  assert.equal(
    present(
      forced.get("feature-a"),
      "the pull request the forced refresh returned"
    ).number,
    7
  );
  assert.equal(gh.callCount(), 2);
});

test("two refreshes that are not forced share one gh invocation", async t => {
  const gh = installScriptedGh(t, [
    { output: commitNode(), sleepMilliseconds: 200 },
  ]);
  const service = new PullRequestService(gh.cwd);

  const [first, second] = await Promise.all([
    service.refresh(TIPS),
    service.refresh(TIPS),
  ]);

  assert.equal(present(first.get("feature-a"), "the first result").number, 7);
  assert.equal(present(second.get("feature-a"), "the second result").number, 7);
  // The file watcher and the first paint can ask at the same moment. Sharing one `gh` call
  // keeps that from doubling the network cost.
  assert.equal(gh.callCount(), 1);
});

test("a fetch's duration and outcome go to the log, not to any command panel", async t => {
  // The command log receives only an action's own git and gh calls. The fetch behind a
  // badge runs on a timer, with no action to attribute it to, so it needs a log of its own.
  const gh = installScriptedGh(t, [{ output: commitNode() }]);
  /** @type {string[]} */
  const lines = [];
  const service = new PullRequestService(gh.cwd, line => lines.push(line));

  await service.refresh(TIPS, true);

  // One process for the whole fetch: `gh` fills in the repository, so nothing asks for it first.
  assert.deepEqual(
    lines.filter(line => line.startsWith("gh ")),
    ["gh api graphql -F owner={owner} -F repo={repo} -F query=@-"]
  );
  assert.equal(lines.filter(line => /→ ok in \d+ms/.test(line)).length, 1);
});

test("a failed fetch logs its cause, because the badge's sentence does not name it", async t => {
  // "GitHub did not answer in time" reads the same whether gh was killed, GitHub returned a
  // 504, or the query itself took too long. Only the log shows the difference.
  const root = scratchRoot(t, "gsm-pr-log-");
  const binDirectory = join(root, "fakebin");
  mkdirSync(binDirectory, { recursive: true });
  writeFileSync(
    join(binDirectory, "gh"),
    `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => {
  process.stderr.write("GraphQL: the query took too long to execute.\\n");
  process.exit(1);
});
`,
    { mode: 0o755 }
  );
  const originalPath = process.env.PATH;
  process.env.PATH = `${binDirectory}:${originalPath}`;
  t.after(() => {
    process.env.PATH = originalPath;
  });

  /** @type {string[]} */
  const lines = [];
  const service = new PullRequestService(root, line => lines.push(line));

  await service.refresh(TIPS, true);

  assert.equal(
    service.availabilityReason(),
    "GitHub did not answer the pull request query in time. Try again in a moment."
  );
  assert.ok(
    lines.some(
      line => line.includes("failed after") && line.includes("unreachable")
    )
  );
});

test("a fetch reports progress once per batch, not once per branch", async t => {
  const gh = installScriptedGh(t, [{ output: commitNode() }]);
  /** @type {[number, number][]} */
  const progress = [];
  const service = new PullRequestService(
    gh.cwd,
    () => {},
    (done, total) => progress.push([done, total])
  );

  await service.refresh(TIPS, true);

  // One branch is one batch, so progress fires exactly once, and already reports completion.
  assert.deepEqual(progress, [[1, 1]]);
});

/**
 * Puts a `gh` on PATH that answers `api graphql` by name from `pullRequests`. The stand-in
 * fails any call whose batch asks about a branch named in the file at `failPath`. That file
 * holds a comma-separated list, which a test can rewrite between refreshes to make one
 * specific batch start failing.
 *
 * @param {import("node:test").TestContext} t
 * @param {{
 *   number: number,
 *   state: string,
 *   headRefName: string,
 *   headRefOid: string,
 * }[]} pullRequests
 */
function installBatchFailableGh(t, pullRequests) {
  const root = scratchRoot(t, "gsm-pr-partial-");
  const binDirectory = join(root, "fakebin");
  mkdirSync(binDirectory, { recursive: true });
  const worldPath = join(root, "world.json");
  const failPath = join(root, "fail");
  writeFileSync(worldPath, JSON.stringify(pullRequests));
  writeFileSync(failPath, "");
  writeFileSync(
    join(binDirectory, "gh"),
    `#!/usr/bin/env node
const fs = require("fs");
const pullRequests = JSON.parse(fs.readFileSync(${JSON.stringify(worldPath)}, "utf8"));
let query = "";
process.stdin.on("data", chunk => (query += chunk));
process.stdin.on("end", () => {
  const failing = fs
    .readFileSync(${JSON.stringify(failPath)}, "utf8")
    .split(",")
    .filter(Boolean);
  const names = [...query.matchAll(/headRefName: "([^"]*)"/g)].map(m => m[1]);
  if (names.some(name => failing.includes(name))) {
    process.stderr.write("GraphQL: the query took too long to execute.\\n");
    process.exit(1);
  }
  const repository = {};
  names.forEach((name, index) => {
    const pullRequest = pullRequests.find(p => p.headRefName === name);
    repository["n" + index] = {
      nodes: pullRequest
        ? [
            {
              number: pullRequest.number,
              state: pullRequest.state,
              isDraft: false,
              title: "pull request " + pullRequest.number,
              url: "https://github.com/example/example/pull/" + pullRequest.number,
              headRefName: pullRequest.headRefName,
              headRefOid: pullRequest.headRefOid,
              reviewDecision: null,
              commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
            },
          ]
        : [],
    };
    repository["c" + index] = null;
  });
  process.stdout.write(JSON.stringify({ data: { repository } }));
});
`,
    { mode: 0o755 }
  );
  const originalPath = process.env.PATH;
  process.env.PATH = `${binDirectory}:${originalPath}`;
  t.after(() => {
    process.env.PATH = originalPath;
  });
  return {
    cwd: root,
    /** @param {string[]} names */
    fail: names => writeFileSync(failPath, names.join(",")),
  };
}

test("one batch's failure keeps that batch's branches at their last known answer", async t => {
  // 21 branches split into two batches of 20 and 1, so a failure of the second batch leaves
  // the 20 branches of the first batch to answer normally.
  const branches = Array.from({ length: 21 }, (_, index) => ({
    name: `branch-${String(index).padStart(2, "0")}`,
    sha: index.toString(16).padStart(40, "0"),
  }));
  const gh = installBatchFailableGh(
    t,
    branches.map((branch, index) => ({
      number: 100 + index,
      state: "OPEN",
      headRefName: branch.name,
      headRefOid: branch.sha,
    }))
  );
  const service = new PullRequestService(gh.cwd);

  await service.refresh(branches, true);
  assert.equal(service.cached().size, 21);
  const before = present(
    service.cached().get("branch-20"),
    "branch-20 before the failing refresh"
  );

  gh.fail(["branch-20"]);
  await service.refresh(branches, true);

  // The failed batch's branch keeps its last known answer rather than losing its badge.
  assert.deepEqual(service.cached().get("branch-20"), before);
  // The batch that did not fail still answers.
  assert.equal(
    present(service.cached().get("branch-00"), "branch-00").number,
    100
  );
  // The attempt is reported as failed, not silently as a success.
  assert.equal(service.refreshState().lastAttemptSucceeded, false);
  assert.ok(service.refreshState().lastError);
});
