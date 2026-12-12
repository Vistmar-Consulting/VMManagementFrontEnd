import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";

import { serverOnlySettings } from "./src/build/serverOnlySettings.js";

// /api/* routes are Vercel serverless functions in `api/meetings/*`. In a
// deployed Vercel environment these are same-origin. For local Vite dev,
// set VITE_API_PROXY_TARGET to a preview deploy URL to forward /api/* there
// (otherwise local /api/* requests will 404).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || null;

  const proxy = apiProxyTarget
    ? { "/api": { target: apiProxyTarget, changeOrigin: true, secure: true } }
    : {};

  return {
    plugins: [serverOnlySettings(), react()],
    worker: { plugins: () => [serverOnlySettings()] }, // workers are built separately
    // Build ID sent to /api/liveblocks-auth so the server can turn away tabs
    // running an older bundle (their editor schema may delete newer content).
    define: {
      __BUILD_ID__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA || "dev"),
    },
    // Yjs MUST be a single runtime instance. With multiple packages importing it
    // (@liveblocks/yjs, @tiptap/extension-collaboration, y-prosemirror, our own
    // import), Vite can otherwise bundle two copies — y-prosemirror's ops then run
    // against a Y.Doc from a different instance, instanceof checks fail silently,
    // and document edits never sync (presence still works — it rides Liveblocks
    // awareness, not Yjs internals). Deduping yjs fixes collaborative doc sync.
    resolve: {
      dedupe: ["yjs"],
    },
    server: {
      port: 5173,
      host: true,
      proxy,
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/setupTests.js"],
    },
  };
});
