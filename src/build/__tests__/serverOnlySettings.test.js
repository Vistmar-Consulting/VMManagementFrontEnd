// @vitest-environment node
// Runs real Vite builds of a tiny page, with dummy values only.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "vite";

import { serverOnlySettings } from "../serverOnlySettings.js";
import viteConfig from "../../../vite.config.js";

let dir;
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), "server-only-"))); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function buildPage(code, config = {}, files = {}) {
  writeFileSync(join(dir, "index.html"), '<script type="module" src="/main.js"></script>');
  writeFileSync(join(dir, "main.js"), code);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, ".env"), "VITE_FIREFLIES_KEY=dummy-value\nFIREFLIES_API_KEY=dummy-server-value\nVITE_FF=dummy-server-value\nVITE_OTHER=fine\n");
  return build({ root: dir, configFile: false, logLevel: "silent", build: { write: false }, plugins: [serverOnlySettings()], ...config });
}

describe("serverOnlySettings", () => {
  it.each([
    ["by name", "console.log(import.meta.env.VITE_FIREFLIES_KEY)"],
    ["under another name", "console.log(import.meta.env.VITE_MY_FIREFLIES_TOKEN)"],
    ["through the whole settings object", "const e = import.meta.env; console.log(e)"],
  ])("fails the build when the page reads a Fireflies setting %s", async (_, code) => {
    const err = await buildPage(code).then(() => null, (e) => e);
    expect(err?.message).toMatch(/Fireflies setting/);
    expect(err.message).not.toContain("dummy-value");
  });

  const worker = { "worker.js": "postMessage(import.meta.env.VITE_FIREFLIES_KEY)" };
  it.each([
    ["inside a web worker", 'new Worker(new URL("./worker.js", import.meta.url), { type: "module" })', {}, worker],
    ["inside a ?worker import", 'import W from "./worker.js?worker"; new W()', {}, worker],
    ["inside an inlined worker", 'import W from "./worker.js?worker&inline"; new W()', { worker: viteConfig({ mode: "test" }).worker }, worker],
    ["through define", "console.log(__FF__)", { define: { __FF__: JSON.stringify("dummy-value") } }],
    ["through a wider envPrefix", "console.log(import.meta.env.FIREFLIES_API_KEY)", { envPrefix: ["VITE_", "FIREFLIES_"] }],
    ["copied to a setting with another name", "console.log(import.meta.env.VITE_FF)", {}],
  ])("fails the build when a Fireflies value reaches the output %s", async (_, code, config, files) => {
    const err = await buildPage(code, config, files).then(() => null, (e) => e);
    expect(err?.message).toMatch(/Fireflies setting/);
    expect(err.message).not.toMatch(/dummy-/);
  });

  it("allows other settings", async () => {
    await expect(buildPage("console.log(import.meta.env.VITE_OTHER)")).resolves.toBeTruthy();
  });

  it("is switched on in the app's own build", () => {
    const names = viteConfig({ mode: "test" }).plugins.flat(Infinity).map((p) => p?.name);
    expect(names).toContain("server-only-settings");
  });
});
