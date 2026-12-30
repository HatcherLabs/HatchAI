import { development, evaluation } from "./quality-cases.ts";
import { evaluateQuality } from "./quality.ts";
import { httpModel } from "../packages/engine/index.ts";
const args = process.argv.slice(2);
if (args.some((a) => !["--development", "--local"].includes(a)))
  throw Error("Expected --development or --local");
const dev = args.includes("--development");
const local = args.includes("--local")
  ? httpModel({
      baseURL: process.env.HATCH_QUALITY_URL,
      model: process.env.HATCH_QUALITY_MODEL,
      key: process.env.HATCH_QUALITY_KEY,
      contextTokens: Number(process.env.HATCH_QUALITY_CONTEXT ?? 8192),
      outputTokens: Number(process.env.HATCH_QUALITY_OUTPUT ?? 256),
    })
  : undefined;
const report = await evaluateQuality(dev ? development : evaluation, local);
console.log(
  JSON.stringify(
    { split: dev ? "development" : "evaluation", ...report },
    null,
    2,
  ),
);
if (report.results.some((r) => r.failures.length)) process.exitCode = 1;
