/**
 * The Pull button.
 *
 * Each test moves `main` back and reopens. The demo repository makes that cheap: its origin is
 * a local bare clone, so the fetch is real and costs nothing. Pull only fast-forwards, so two
 * of the tests cover a refusal. A refusal has to name a cause that the reader can act on, and
 * must not fail quietly.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, reopen, test } from "./fixtures/demoRepo.mjs";
import { expectMessage } from "./fixtures/interactions.mjs";

test("Pull fast-forwards the branch and reports how many commits arrived", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "main"]);
  await demoRepository.git(["reset", "--hard", "origin/main~2"]);
  await reopen(smartlog);

  await smartlog.locator("#btn-pull").click();
  await expectMessage(smartlog, "Pulled 2 commits into main");

  expect(await demoRepository.git(["rev-parse", "main"])).toBe(
    await demoRepository.git(["rev-parse", "origin/main"])
  );

  // A second pull has nothing to do, and reports that instead of an error. The button ran a
  // fetch either way, so no message would leave the outcome unclear.
  await smartlog.locator("#btn-pull").click();
  await expectMessage(smartlog, "already up to date");
});

test("Pull ignores an untracked file, which no fast-forward can overwrite", async ({
  demoRepository,
  smartlog,
}) => {
  // This is the reported bug, end to end. One scratch file in the working copy, such as a log
  // or an editor's leftover file, made the button refuse. A branch four commits behind then
  // stayed behind, and nothing on screen offered a way forward.
  await demoRepository.git(["checkout", "main"]);
  await demoRepository.git(["reset", "--hard", "origin/main~2"]);
  await writeFile(join(demoRepository.path, "scratch.log"), "noise\n");
  await reopen(smartlog);

  await smartlog.locator("#btn-pull").click();
  await expectMessage(smartlog, "Pulled 2 commits into main");

  expect(await demoRepository.git(["rev-parse", "main"])).toBe(
    await demoRepository.git(["rev-parse", "origin/main"])
  );
  expect(await demoRepository.git(["status", "--porcelain"])).toBe(
    "?? scratch.log"
  );
});

test("Pull refuses a tracked edit and names the edited file", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "main"]);
  await demoRepository.git(["reset", "--hard", "origin/main~2"]);
  await writeFile(
    join(demoRepository.path, "src", "slugify.js"),
    "// half-finished edit\n"
  );
  await reopen(smartlog);

  await smartlog.locator("#btn-pull").click();
  // A refusal that names the path lets the reader act on it. Without the path, the reader
  // has to run `git status` to find which file the message meant.
  await expectMessage(smartlog, "src/slugify.js");
});

test("Pull refuses a diverged branch and changes nothing", async ({
  demoRepository,
  smartlog,
}) => {
  await demoRepository.git(["checkout", "main"]);
  await demoRepository.git(["reset", "--hard", "origin/main~2"]);
  await demoRepository.git(["commit", "--allow-empty", "-m", "my local work"]);
  const before = await demoRepository.git(["rev-parse", "main"]);
  await reopen(smartlog);

  await smartlog.locator("#btn-pull").click();
  // Pull only fast-forwards. A merge commit or a silent rebase changes history, and that
  // choice belongs to the reader and not to a Pull button. So the refusal names the counts
  // and points to Rebase.
  await expectMessage(smartlog, "cannot fast-forward");

  expect(await demoRepository.git(["rev-parse", "main"])).toBe(before);
});
