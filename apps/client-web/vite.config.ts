import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { writeManifest } from "./scripts/manifest";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

// Манифест пишется после всех файлов сборки: сервер проверяет его digest'ы.
function manifestPlugin(): Plugin {
  let directory = "";
  return {
    name: "decli-ui-manifest",
    apply: "build",
    configResolved(config) {
      directory = resolve(config.root, config.build.outDir);
    },
    async writeBundle() {
      await writeManifest(directory, pkg.version);
    },
  };
}

export default defineConfig({
  base: "/",
  plugins: [react(), manifestPlugin()],
  build: {
    outDir: "dist",
    assetsDir: "assets",
    emptyOutDir: true,
  },
});
