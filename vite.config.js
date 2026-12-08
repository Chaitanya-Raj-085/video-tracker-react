import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

function offlineServiceWorker() {
  return {
    name: "offline-service-worker",
    apply: "build",
    async generateBundle(_, bundle) {
      const precacheUrls = Object.keys(bundle)
        .filter((file) => !file.endsWith(".map"))
        .map((file) => `/${file}`);
      const workerSource = await readFile(
        new URL("./src/sw.js", import.meta.url),
        "utf8",
      );
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: workerSource.replace(
          "__PRECACHE_URLS__",
          JSON.stringify(precacheUrls),
        ),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), offlineServiceWorker()],
});
