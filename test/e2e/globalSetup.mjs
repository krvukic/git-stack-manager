/**
 * Build the demo repository once, up front, and remove it when the run ends.
 *
 * Each test copies the template and does not regenerate it. The generator spends ~330ms in git
 * subprocesses, but a copy of the 1.2MB result takes single-digit milliseconds. Playwright runs
 * the function that `globalSetup` returns as the teardown, so a run leaves nothing in the temp
 * directory.
 */
import { rmSync } from "node:fs";
import { buildDemoTemplate } from "./fixtures/demoRepo.mjs";

export default async function globalSetup() {
  const template = await buildDemoTemplate();
  process.env.GSM_DEMO_TEMPLATE = template;
  return () => rmSync(template, { recursive: true, force: true });
}
