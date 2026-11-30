/**
 * Shared git-fixture primitives. Both the integration test and the demo generator build a
 * bare "origin" plus a work clone from these. The primitives are in this file, so the demo
 * can grow a richer topology without touching the test's deterministic assertions.
 */
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * @typedef {object} CommitIdentity
 * @property {string} GIT_AUTHOR_NAME
 * @property {string} GIT_AUTHOR_EMAIL
 * @property {string} [GIT_COMMITTER_DATE]
 */

/**
 * The two identities a fixture commits under.
 *
 * The *Other authors' commits* setting compares against `ME`, so the two identities have to
 * differ in the email and not only in the name. Both use `example.com`, which RFC 2606
 * reserves, so no fixture can address mail to a real person.
 */
export const ME = {
  GIT_AUTHOR_NAME: "Test Dev",
  GIT_AUTHOR_EMAIL: "dev@example.com",
};
export const OTHER = {
  GIT_AUTHOR_NAME: "Other Dev",
  GIT_AUTHOR_EMAIL: "other@example.com",
};

/**
 * Two images, for the code paths that no text fixture reaches: a viewer that draws a commit's
 * blobs instead of diffing them, and the note that the viewer shows when it cannot draw them.
 *
 * The images are base64 constants and not the output of a generator, because a PNG encoder
 * in a fixture is more code than the two files it produces. Each image is 64×48 and one solid
 * colour, so a snapshot shows clearly which version is on which side. The two colours differ,
 * so a preview cannot pass by drawing the same blob twice.
 */
export const TEAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAYAAAChS3wfAAAAU0lEQVR42u3QMQEAAAQAMGmU1U4herBjBRZZPZ+FAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQcM8CAcQZw4GTDHQAAAAASUVORK5CYII=",
  "base64"
);
export const AMBER_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAYAAAChS3wfAAAAU0lEQVR42u3QMQEAAAQAMI1klUsoerBjBRZdOZ+FAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQcM8CGjt5w+3i898AAAAASUVORK5CYII=",
  "base64"
);

// A monotonic clock for commit timestamps. Real branches are authored seconds apart, so the
// smartlog orders siblings by author date. A whole fixture committed within one wall-clock
// second would tie every date, and a later reword, which changes the committer date, could
// then reorder the tree. Distinct, rising timestamps keep sibling order stable and the build
// reproducible. The clock starts at a fixed epoch and adds one minute per commit.
let commitClock = 1_700_000_000;
function nextCommitDate() {
  commitClock += 60;
  return `${commitClock} +0000`;
}

/**
 * Run a command with a fixed author and committer identity, so that history is reproducible.
 *
 * @param {string} cwd
 * @param {string} command
 * @param {string[]} args
 * @param {CommitIdentity} [identity]
 * @returns {string}
 */
export function run(cwd, command, args, identity = ME) {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      ...identity,
      GIT_COMMITTER_NAME: identity.GIT_AUTHOR_NAME,
      GIT_COMMITTER_EMAIL: identity.GIT_AUTHOR_EMAIL,
    },
  }).trim();
}

/**
 * Write a file, creating its parent directories, and commit it as `identity`.
 *
 * Both dates come from the rising clock and not the wall clock, including the committer's
 * date. `git commit` would otherwise stamp the committer's date itself, which would give the
 * same fixture a different sha on every run.
 *
 * @param {string} repo
 * @param {string} name
 * @param {string | Uint8Array} content Bytes for the image fixtures, because a PNG is not text.
 * @param {string} message
 * @param {CommitIdentity} identity
 * @param {string[]} extraArgs
 */
function writeAndCommit(repo, name, content, message, identity, extraArgs) {
  const fullPath = join(repo, name);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
  run(repo, "git", ["add", "-A"], identity);
  const date = nextCommitDate();
  run(repo, "git", ["commit", ...extraArgs, "-m", message, `--date=${date}`], {
    ...identity,
    GIT_COMMITTER_DATE: date,
  });
}

/**
 * @param {string} repo
 * @param {string} name
 * @param {string | Uint8Array} content
 * @param {string} message
 * @param {CommitIdentity} [identity]
 */
export function commitFile(repo, name, content, message, identity = ME) {
  writeAndCommit(repo, name, content, message, identity, []);
}

/**
 * Rewrite the tip commit in place. Its new date is the next one on the same clock, so the
 * amended commit still sorts after the commits made before it, and sibling order does not
 * change.
 *
 * @param {string} repo
 * @param {string} name
 * @param {string} content
 * @param {string} message
 * @param {CommitIdentity} [identity]
 */
export function amendFile(repo, name, content, message, identity = ME) {
  writeAndCommit(repo, name, content, message, identity, ["--amend"]);
}

/**
 * Initialize a bare "origin.git" and a work clone under `root`, and set the remote and the
 * committer identity. Returns their absolute paths.
 *
 * @param {string} root
 * @param {{ workName?: string, identity?: CommitIdentity }} [options]
 */
export function initRepoWithOrigin(
  root,
  { workName = "work", identity = ME } = {}
) {
  const origin = join(root, "origin.git");
  const repo = join(root, workName);
  run(root, "git", ["init", "--bare", "-b", "main", "origin.git"]);
  run(root, "git", ["init", "-b", "main", workName]);
  run(repo, "git", ["config", "user.name", identity.GIT_AUTHOR_NAME]);
  run(repo, "git", ["config", "user.email", identity.GIT_AUTHOR_EMAIL]);
  run(repo, "git", ["remote", "add", "origin", origin]);
  return { origin, repo };
}
