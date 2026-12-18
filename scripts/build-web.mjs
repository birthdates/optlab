import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "dist", "web");

mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [join(root, "src", "web", "app.ts")],
  bundle: true,
  minify: true,
  sourcemap: true,
  format: "esm",
  target: ["es2022"],
  outfile: join(outDir, "bundle.js"),
});

cpSync(join(root, "src", "web", "index.html"), join(outDir, "index.html"));
cpSync(join(root, "src", "web", "styles.css"), join(outDir, "styles.css"));

console.log("Built web bundle -> dist/web/");
