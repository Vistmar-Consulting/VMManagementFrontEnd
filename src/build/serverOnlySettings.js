// Vite plugin: fails the build if the page reads a Fireflies setting.
// Fireflies calls go through the server (api/ai/_handlers/fireflies.js).
//
// The source is checked for the setting's name, because Vite replaces
// `import.meta.env.VITE_X` with its value. The output is checked for the name
// (a bare `import.meta.env` becomes an object of every VITE_ setting) and for
// the values, which also covers web workers, `define` and renamed settings.

import { loadEnv } from "vite";

const FIREFLIES_SETTING = /VITE_\w*FIREFLIES\w*/i;
const MIN_VALUE_LENGTH = 8; // a shorter value could match unrelated text

const fail = (where, name) =>
  new Error(`${where} contains the Fireflies setting ${name}. Fireflies calls go through the server: use firefliesQuery from src/lib/fireflies.js.`);

export function serverOnlySettings() {
  let values = []; // [name, value] of every Fireflies setting the build can see

  return {
    name: "server-only-settings",
    apply: "build", // not the dev server or Vitest, which also load vite.config.js
    enforce: "pre",
    configResolved(config) {
      values = Object.entries(loadEnv(config.mode, config.envDir || config.root, ""))
        .filter(([name]) => /FIREFLIES/i.test(name))
        .map(([name, value]) => [name, value.trim()])
        .filter(([, value]) => value.length >= MIN_VALUE_LENGTH);
    },
    transform(code, id) {
      if (id.includes("/node_modules/")) return null;
      const hit = code.match(FIREFLIES_SETTING);
      if (hit) throw fail(id, hit[0]);
      return null;
    },
    generateBundle: {
      order: "post", // worker files are added to the bundle late
      handler(_options, bundle) {
        for (const file of Object.values(bundle)) {
          const text = file.type === "chunk" ? file.code : Buffer.from(file.source).toString("utf8");
          const name = text.match(FIREFLIES_SETTING)?.[0] || values.find(([, value]) => text.includes(value))?.[0];
          if (name) throw fail(file.fileName, name);
        }
      },
    },
  };
}
