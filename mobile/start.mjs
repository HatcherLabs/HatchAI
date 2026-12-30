import { configuration, load } from "./config.mjs";
import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { createInterface } from "node:readline";
import { mobile } from "../packages/mobile/index.ts";
import { httpModel } from "../packages/engine/index.ts";
import launcher from "../desktop/local.cjs";

const { models, sources, routing, mcp } = await configuration(
  process.env.HATCH_MOBILE_CONFIG,
);
const runtime = process.env.HATCH_MOBILE_RUNTIME
  ? load(process.env.HATCH_MOBILE_RUNTIME)
  : null;
const path = resolve(
  process.env.HATCH_MOBILE_HOME || runtime?.home || ".hatch/mobile",
);
mkdirSync(path, { recursive: true, mode: 0o700 });
const runner = runtime ? launcher.localModel(runtime, () => {}) : null;
if (runner) models.unshift(httpModel(runner.options));
try {
  await runner?.ready();
  const server = await mobile({
    path: join(path, "journal.sqlite"),
    assets: join(import.meta.dirname, "web"),
    models,
    sources,
    mcp,
    routing,
    port: Number(process.env.HATCH_MOBILE_PORT || 58207),
    origin: process.env.HATCH_MOBILE_ORIGIN,
    onCode: (code) => console.log("Cod de asociere (5 minute) ", code),
  });
  console.log(
    "HatchAI Mobile",
    server.origin,
    "\nScrie pair pentru a revoca sesiunea și a genera alt cod. Scrie exit pentru a opri gazda.",
  );
  const cli = createInterface({ input: process.stdin });
  cli.on("line", (line) => {
    if (line.trim() === "pair") server.pair();
    if (line.trim() === "exit") void close();
  });
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    cli.close();
    process.stdin.destroy();
    runner?.close();
    await server.close();
  }
  for (const evt of ["SIGINT", "SIGTERM"]) process.on(evt, close);
  cli.on("SIGINT", close);
  process.on("exit", () => runner?.close());
} catch (e) {
  runner?.close();
  throw e;
}
