import "electron"; // Resolve the pinned runtime before packaging a clean checkout.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import pngToIco from "png-to-ico";

mkdirSync("ui", { recursive: true });
copyFileSync("../packages/ui/agents.css", "ui/agents.css");
for (const f of ["index.html", "style.css", "mark.svg"])
  copyFileSync("src/" + f, "ui/" + f);
for (const subset of ["latin", "latin-ext"])
  copyFileSync(
    "node_modules/@fontsource-variable/inter/files/inter-" +
      subset +
      "-wght-normal.woff2",
    "ui/" + subset + ".woff2",
  );
for (const pkg of [
  "lucide",
  "dompurify",
  "marked",
  "@fontsource-variable/inter",
]) {
  copyFileSync(
    "node_modules/" + pkg + "/LICENSE",
    "ui/" + pkg.split("/").pop() + "-LICENSE.txt",
  );
}
const svg = readFileSync("src/mark.svg", "utf8");
const icons = [16, 32, 48, 64, 128, 256].map((width) =>
  new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng(),
);
writeFileSync("icon.ico", await pngToIco(icons));
await build({
  entryPoints: ["../packages/desktop/index.ts"],
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  outfile: "engine.cjs",
});
await build({
  entryPoints: ["src/app.js"],
  bundle: true,
  platform: "browser",
  target: "chrome140",
  define: {
    HATCH_ENGINE_VERSION: JSON.stringify(
      JSON.parse(readFileSync("../package.json", "utf8")).version,
    ),
  },
  outfile: "ui/app.js",
  legalComments: "eof",
  minify: true,
});
