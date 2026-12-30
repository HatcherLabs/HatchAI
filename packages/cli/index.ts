#!/usr/bin/env node
import { mkdirSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { simulator, triage } from "../core/index.ts";
import { Journal } from "../sqlite/index.ts";
import type { Responsibilities } from "../responsibilities/index.ts";
import { HatchEngine } from "../engine/index.ts";
import { memoryCommand, memoryHelp } from "./memory.ts";

const help = `Hatch · local issue triage
  demo                         Replay synthetic issues twice in a temporary directory
  init                         Create the local journal
  run FILE [--responsibility ID] [--hermes]   Prepare drafts
  responsibility create ID FILE              Save a draft contract
  responsibility edit ID REV FILE            Replace the current revision with a draft
  responsibility activate|pause|resume|stop ID REV
  responsibility list | show ID
  responsibility digest ID | ack ID DIGEST_ID
${memoryHelp}
  inspect | export             Print journal as JSON
  pause | resume               Stop or allow new steps
  resolve ID retry|skip        Release or dismiss an unresolved step after review
  --home PATH                  State directory (default .hatch)

Hermes requires HERMES_URL, HATCH_ISOLATED_HERMES=1 and optionally HERMES_API_KEY.
Use an isolated gateway without external tools. A request may incur model charges.`;
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
function manage(engine: Responsibilities, args: string[]) {
  const [action, id, version, file] = args;
  const revision = Number(version);
  if (action === "list" && args.length === 1) return engine.list();
  if (action === "show" && args.length === 2) return engine.show(id);
  if (action === "create" && args.length === 3)
    return engine.save(id, JSON.parse(readFileSync(version, "utf8")));
  if (action === "digest" && args.length === 2) return engine.digest(id);
  if (action === "ack" && args.length === 3) return engine.ack(id, version);
  if (!/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(revision))
    throw Error(help);
  if (action === "edit" && args.length === 4)
    return engine.save(id, JSON.parse(readFileSync(file, "utf8")), revision);
  if (
    (action === "activate" ||
      action === "pause" ||
      action === "resume" ||
      action === "stop") &&
    args.length === 3
  )
    return engine.transition(id, action, revision);
  throw Error(help);
}
const controller = new AbortController();
process.once("SIGINT", () => controller.abort());
process.once("SIGTERM", () => controller.abort());

async function demo() {
  const dir = mkdtempSync(join(tmpdir(), "hatch-demo-"));
  try {
    const fixture = JSON.parse(
      readFileSync(
        new URL("../../examples/issues.json", import.meta.url),
        "utf8",
      ),
    );
    for (const pass of ["first", "afterRestart"]) {
      const store = new Journal(join(dir, "journal.sqlite"));
      try {
        print({ pass, ...(await triage(fixture, store, simulator)) });
      } finally {
        store.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  process.umask(0o077);
  const {
    positionals: [cmd, arg, decision, ...rest],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      home: { type: "string" },
      hermes: { type: "boolean" },
      responsibility: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (!cmd || values.help) {
    console.log(help);
    return;
  }
  if (
    ((values.hermes || values.responsibility !== undefined) && cmd !== "run") ||
    values.responsibility === "" ||
    (cmd !== "responsibility" &&
      cmd !== "memory" &&
      (rest.length > 0 ||
        (cmd === "run"
          ? !arg || decision !== undefined
          : cmd === "resolve"
            ? !arg || !["retry", "skip"].includes(decision)
            : arg !== undefined ||
              ![
                "demo",
                "init",
                "inspect",
                "export",
                "pause",
                "resume",
              ].includes(cmd))))
  )
    throw Error(help);
  if (cmd === "demo") return demo();
  const home = values.home ?? ".hatch";
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const hatch = new HatchEngine(join(home, "journal.sqlite"));
  const db = hatch.journal;
  try {
    const args = [arg, decision, ...rest].filter((x) => x !== undefined);
    switch (cmd) {
      case "memory":
        return print(memoryCommand(hatch.memory, args));
      case "responsibility":
        return print(manage(hatch.responsibilities, args));
      case "init":
        return print({ home, paused: db.paused });
      case "inspect":
      case "export":
        return print(db.snapshot());
      case "pause":
      case "resume":
        db.pause(cmd === "pause");
        return print({ paused: db.paused });
      case "resolve":
        db.resolve(arg, decision === "retry" ? "retry" : "skip");
        return print({ id: arg, decision });
      case "run": {
        let executor;
        if (values.hermes) {
          if (
            process.env.HATCH_ISOLATED_HERMES !== "1" ||
            !process.env.HERMES_URL
          )
            throw Error(
              "Use an isolated, tool-disabled gateway. Set HERMES_URL and HATCH_ISOLATED_HERMES=1.",
            );
          const { hermes } = await import("../hermes/index.ts");
          executor = hermes({
            url: process.env.HERMES_URL,
            key: process.env.HERMES_API_KEY,
          });
        }
        const raw = readFileSync(arg, "utf8");
        let issues: unknown;
        try {
          issues = JSON.parse(raw);
        } catch {
          throw Error("Invalid issues JSON");
        }
        const output = await hatch.run(issues, {
          responsibility: values.responsibility,
          executor,
          signal: controller.signal,
        });
        print({ executor: executor?.name ?? "offline", ...output });
        if (
          output.results.some(
            (row) => !["done", "duplicate", "ignored"].includes(row.status),
          )
        )
          process.exitCode = 2;
      }
    }
  } finally {
    hatch.close();
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Hatch failed");
  process.exitCode = 1;
});
