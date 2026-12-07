import { defineConfig } from "vite";
import fs from "node:fs";
import path from "node:path";

export default defineConfig(({ mode }) => {
  const target = mode === "firefox" ? "firefox" : "chromium";
  const outDir = path.resolve(__dirname, "dist", target);

  return {
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
      target: "es2021",
      rollupOptions: {
        input: {
          background: path.resolve(__dirname, "src/background.ts"),
          content: path.resolve(__dirname, "src/content.ts"),
          popup: path.resolve(__dirname, "src/popup.ts"),
          options: path.resolve(__dirname, "src/options.ts"),
        },
        output: {
          entryFileNames: "[name].js",
          chunkFileNames: "chunks/[name].js",
          format: "es",
        },
      },
    },
    plugins: [
      {
        name: "copy-mv3-assets",
        closeBundle() {
          const manifestSrc = path.resolve(
            __dirname,
            "manifests",
            `manifest.${target}.json`
          );
          fs.copyFileSync(manifestSrc, path.join(outDir, "manifest.json"));
          fs.copyFileSync(
            path.resolve(__dirname, "src/popup.html"),
            path.join(outDir, "popup.html")
          );
          fs.copyFileSync(
            path.resolve(__dirname, "src/options.html"),
            path.join(outDir, "options.html")
          );

          const iconsOut = path.join(outDir, "icons");
          fs.mkdirSync(iconsOut, { recursive: true });
          for (const file of fs.readdirSync(path.resolve(__dirname, "icons"))) {
            fs.copyFileSync(
              path.resolve(__dirname, "icons", file),
              path.join(iconsOut, file)
            );
          }
        },
      },
    ],
  };
});
