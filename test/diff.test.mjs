/**
 * Reading a commit's diff.
 *
 * The parser reads git's own unified output, so the tests that matter cover the following
 * shapes, which a naive line walk gets wrong:
 *
 * - A body line that looks like a diff header.
 * - A rename.
 * - A binary file.
 * - A deletion.
 * - The root commit, which has no parent to diff against.
 */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseUnifiedDiff } from "#git/diff";
import { commitFile, run, TEAL_PNG } from "../scripts/git-fixture.mjs";
import { present } from "./present.mjs";
import { shaOf, trunkRepository } from "./repoFixture.mjs";

/**
 * @param {import("node:test").TestContext} t
 * @param {string} prefix
 */
const buildFixture = (t, prefix) =>
  trunkRepository(t, prefix, { content: "one\ntwo\nthree\n" });

test("a modification reads as hunks with both line numberings", async t => {
  const { repo, repository } = buildFixture(t, "gsm-diff-mod-");
  commitFile(repo, "base.txt", "one\nTWO\nthree\n", "change the second line");

  const diff = await repository.diffForCommit(shaOf(repo, "HEAD"));

  assert.equal(diff.files.length, 1);
  const file = present(diff.files[0], "the only file in the diff");
  assert.equal(file.path, "base.txt");
  assert.equal(file.status, "M");
  assert.equal(file.added, 1);
  assert.equal(file.removed, 1);
  // A context line carries both numbers, a removal only the old number, and an addition only
  // the new one. Those numbers let a viewer print two gutters.
  const hunk = present(file.hunks[0], "the modification hunk");
  const kinds = hunk.lines.map(line => line.kind);
  assert.deepEqual(kinds, ["context", "del", "add", "context"]);
  const removed = present(
    hunk.lines.find(line => line.kind === "del"),
    "the removed line"
  );
  assert.equal(removed.text, "two");
  assert.equal(removed.newNumber, null);
  assert.equal(removed.oldNumber, 2);
  const added = present(
    hunk.lines.find(line => line.kind === "add"),
    "the added line"
  );
  assert.equal(added.newNumber, 2);
  assert.equal(added.oldNumber, null);
});

test("an added file is reported as added, with every line an addition", async t => {
  const { repo, repository } = buildFixture(t, "gsm-diff-add-");
  commitFile(repo, "new.txt", "alpha\nbeta\n", "add a file");

  const diff = await repository.diffForCommit(shaOf(repo, "HEAD"));

  const file = present(
    diff.files.find(candidate => candidate.path === "new.txt"),
    "new.txt"
  );
  assert.equal(file.status, "A");
  assert.equal(file.added, 2);
  assert.equal(file.removed, 0);
});

test("a deleted file is reported, not omitted", async t => {
  const { repo, repository } = buildFixture(t, "gsm-diff-del-");
  run(repo, "git", ["rm", "-q", "base.txt"]);
  run(repo, "git", ["commit", "-qm", "remove the file"]);

  const diff = await repository.diffForCommit(shaOf(repo, "HEAD"));

  // A viewer that dropped deletions would misreport what the commit did, so this reader
  // reports every file and not only the files that can be split.
  const file = present(
    diff.files.find(candidate => candidate.path === "base.txt"),
    "base.txt"
  );
  assert.equal(file.status, "D");
  assert.equal(file.removed, 3);
});

test("a rename reports both paths", async t => {
  const { repo, repository } = buildFixture(t, "gsm-diff-rename-");
  run(repo, "git", ["mv", "base.txt", "moved.txt"]);
  run(repo, "git", ["commit", "-qm", "move the file"]);

  const diff = await repository.diffForCommit(shaOf(repo, "HEAD"));

  const file = present(
    diff.files.find(candidate => candidate.path === "moved.txt"),
    "moved.txt"
  );
  assert.equal(file.status, "R");
  assert.equal(file.oldPath, "base.txt");
  // A pure rename has no hunks. Without the note, the viewer would say "no changes" about a
  // file that git listed as changed.
  assert.match(present(file.note, "the rename note"), /renamed/i);
});

test("a binary file gets a note and no hunks", async t => {
  const { repo, repository } = buildFixture(t, "gsm-diff-binary-");
  writeFileSync(join(repo, "blob.bin"), Buffer.from([0, 1, 2, 0, 255, 3]));
  run(repo, "git", ["add", "-A"]);
  run(repo, "git", ["commit", "-qm", "add a binary file"]);

  const diff = await repository.diffForCommit(shaOf(repo, "HEAD"));

  const file = present(
    diff.files.find(candidate => candidate.path === "blob.bin"),
    "blob.bin"
  );
  assert.match(present(file.note, "the binary note"), /binary/i);
  assert.equal(file.hunks.length, 0);
  // The viewer cannot draw a `.bin`, so the note is all that it has to show.
  assert.equal(file.previewMediaType, null);
});

test("a drawable binary file carries its media type, so the viewer fetches the blobs", async t => {
  const { repo, repository } = buildFixture(t, "gsm-diff-image-");
  writeFileSync(join(repo, "logo.PNG"), TEAL_PNG);
  run(repo, "git", ["add", "-A"]);
  run(repo, "git", ["commit", "-qm", "add an image"]);

  const diff = await repository.diffForCommit(shaOf(repo, "HEAD"));

  const file = present(
    diff.files.find(candidate => candidate.path === "logo.PNG"),
    "logo.PNG"
  );
  // The file still carries the note, because a viewer with no image support falls back to it.
  // The overlay branches on the type, and an upper-case extension is still a PNG.
  assert.equal(file.previewMediaType, "image/png");
  assert.match(present(file.note, "the binary note"), /binary/i);
});

test("the root commit is diffed against the empty tree, and does not read as empty", async t => {
  const { repo, repository } = buildFixture(t, "gsm-diff-root-");
  const rootSha = run(repo, "git", ["rev-list", "--max-parents=0", "HEAD"]);

  const diff = await repository.diffForCommit(rootSha);

  // `sha^` does not resolve here. A reader that took the failure for "no changes" would show
  // the first commit in a repository as having done nothing.
  const file = present(
    diff.files.find(candidate => candidate.path === "base.txt"),
    "base.txt"
  );
  assert.equal(file.status, "A");
  assert.equal(file.added, 3);
});

test("a body line that looks like a diff header does not start a new file", () => {
  // This case is why the parser is a line walk and not a regex sweep. A commit that adds
  // documentation about diffs contains lines that begin "diff --git" and "+++", and only
  // the real boundary may start a file.
  const text = [
    "diff --git a/doc.md b/doc.md",
    "index 111..222 100644",
    "--- a/doc.md",
    "+++ b/doc.md",
    "@@ -1,2 +1,5 @@",
    " intro",
    "+A diff starts like this:",
    "+diff --git a/x b/x",
    "+--- a/x",
    "+++ b/x",
    " outro",
  ].join("\n");

  const files = parseUnifiedDiff(text);

  assert.equal(files.length, 1, "one file, not two");
  const doc = present(files[0], "the single parsed file");
  assert.equal(doc.path, "doc.md");
  assert.equal(doc.added, 4);
  const texts = present(doc.hunks[0], "the documentation hunk")
    .lines.filter(line => line.kind === "add")
    .map(line => line.text);
  // The nested header keeps its own text. Only one leading character separates the content
  // "+diff --git …" from the boundary "diff --git …".
  assert.deepEqual(texts, [
    "A diff starts like this:",
    "diff --git a/x b/x",
    "--- a/x",
    "++ b/x",
  ]);
});

test("a no-newline marker annotates its line, and does not count as a line", () => {
  const text = [
    "diff --git a/f.txt b/f.txt",
    "@@ -1 +1 @@",
    "-old",
    "\\ No newline at end of file",
    "+new",
    "\\ No newline at end of file",
  ].join("\n");

  const files = parseUnifiedDiff(text);

  const file = present(files[0], "the parsed file");
  assert.equal(file.added, 1);
  assert.equal(file.removed, 1);
  const lines = present(file.hunks[0], "the single hunk").lines;
  assert.equal(lines.length, 2);
  // The marker stays on the line that it annotates, because a partial commit rebuilds the
  // file's last line from it.
  assert.deepEqual(
    lines.map(line => line.endsWithoutNewline ?? false),
    [true, true]
  );
});

test("a file's mode is read from whichever header git printed it in", () => {
  const text = [
    "diff --git a/plain.txt b/plain.txt",
    "index 1111111..2222222 100644",
    "diff --git a/run.sh b/run.sh",
    "old mode 100644",
    "new mode 100755",
    "diff --git a/link b/link",
    "new file mode 120000",
    "index 0000000..3333333",
    "diff --git a/gone.txt b/gone.txt",
    "deleted file mode 100644",
    "diff --git a/moved.txt b/renamed.txt",
    "similarity index 100%",
    "rename from moved.txt",
    "rename to renamed.txt",
  ].join("\n");

  const modes = parseUnifiedDiff(text).map(file => file.mode);

  // The rename changed nothing, so git printed no mode for it.
  assert.deepEqual(modes, ["100644", "100755", "120000", "100644", null]);
});

test("several files in one commit are each parsed separately", async t => {
  const { repo, repository } = buildFixture(t, "gsm-diff-many-");
  writeFileSync(join(repo, "base.txt"), "one\ntwo\nCHANGED\n");
  writeFileSync(join(repo, "second.txt"), "new file\n");
  run(repo, "git", ["add", "-A"]);
  run(repo, "git", ["commit", "-qm", "touch two files"]);

  const diff = await repository.diffForCommit(shaOf(repo, "HEAD"));

  assert.deepEqual(diff.files.map(file => file.path).sort(), [
    "base.txt",
    "second.txt",
  ]);
  const second = present(
    diff.files.find(file => file.path === "second.txt"),
    "second.txt"
  );
  const base = present(
    diff.files.find(file => file.path === "base.txt"),
    "base.txt"
  );
  assert.equal(second.status, "A");
  assert.equal(base.status, "M");
});
