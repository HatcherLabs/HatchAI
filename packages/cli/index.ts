#!/usr/bin/env node
import { connectors } from "../mcp/config.ts";
import {
  modules,
  templates,
  resolveModules,
  requireModule,
} from "../agents/index.ts";
import { Profiles } from "../agents/profiles.ts";
import { mkdirSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { simulator, triage } from "../core/index.ts";
import { Journal } from "../sqlite/index.ts";
import type { Responsibilities } from "../responsibilities/index.ts";
import { HatchEngine, modelDrafts } from "../engine/index.ts";
import { taskHelp, taskCommand } from "./tasks.ts";
import { chat, threads, configuredModel } from "./chat.ts";
import { permissionsCommand, permissionsHelp } from "./permissions.ts";
import { memoryCommand, memoryHelp } from "./memory.ts";

const help = `Hatch · local assistant
  agent templates | list | show ID | create ID TEMPLATE
  module list | enable ID MODULE REV | disable ID MODULE REV
  --agent ID                   Use one named agent for this command
  chat [MESSAGE] [--thread ID | --repo OWNER/PROJECT] [--model NAME] [--tools | --memory] [--json]
  mcp list | discover ID | revoke ID
  mcp allow|deny ID TOOL REVIEW | call ID TOOL REVIEW FILE
  skills list | preview FILE | run FILE DIGEST
  skills library | show ID | save FILE [REVIEW]
  skills activate ID VERSION REVIEW | disable ID REVIEW
  threads create|create-local [OWNER/PROJECT] | list | show ID | cancel ID TURN | delete ID
${permissionsHelp}
${taskHelp}
  demo                         Replay synthetic issues twice in a temporary directory
  init                         Create the local journal
  run FILE [--responsibility ID] [--model NAME]   Prepare drafts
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

Set HATCH_MODEL_URL (API base including /v1), HATCH_MODEL and optionally HATCH_MODEL_KEY.
Chat streams until /exit. --tools enables the thread policy. New threads allow time and arithmetic only.`;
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
      agent: { type: "string" },
      thread: { type: "string" },
      repo: { type: "string" },
      model: { type: "string" },
      tools: { type: "boolean" },
      memory: { type: "boolean" },
      json: { type: "boolean" },
      responsibility: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (!cmd || values.help) {
    console.log(help);
    return;
  }
  const home = values.home ?? ".hatch";
  const profiles = new Profiles(home);
  if (cmd === "agent" || cmd === "module") {
    if (Object.keys(values).some((key) => key !== "home")) throw Error(help);
    if (cmd === "agent") {
      if (arg === "templates" && !decision && !rest.length)
        return print(
          templates.map((t) => ({ ...t, modules: resolveModules(t.modules) })),
        );
      if (arg === "list" && decision === undefined)
        return print(profiles.list());
      if (arg === "create" && decision && rest.length === 1)
        return print(profiles.create(decision, rest[0]));
      if (arg === "show" && decision && !rest.length)
        return print(profiles.show(decision));
    } else {
      if (arg === "list" && decision === undefined)
        return print(
          modules.map(({ id, name, description, requires }) => ({
            id,
            name,
            description,
            requires,
          })),
        );
      if (
        (arg === "enable" || arg === "disable") &&
        decision &&
        rest.length === 2 &&
        /^[1-9]\d*$/.test(rest[1])
      )
        return print(profiles.change(decision, arg, rest[0], Number(rest[1])));
    }
    throw Error(help);
  }
  if (
    (values.responsibility !== undefined && cmd !== "run") ||
    (values.model !== undefined && !["run", "chat"].includes(cmd)) ||
    (cmd !== "chat" &&
      (values.memory ||
        values.tools ||
        values.json ||
        values.repo !== undefined ||
        values.thread !== undefined)) ||
    (cmd === "chat" &&
      (decision !== undefined || (values.memory && values.tools))) ||
    values.model === "" ||
    values.responsibility === "" ||
    (cmd !== "mcp" &&
      cmd !== "skills" &&
      cmd !== "responsibility" &&
      cmd !== "chat" &&
      cmd !== "threads" &&
      cmd !== "tasks" &&
      cmd !== "actions" &&
      cmd !== "permissions" &&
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
  if (cmd === "demo") {
    if (values.agent !== undefined) throw Error(help);
    return demo();
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const hatch =
    values.agent === undefined
      ? new HatchEngine(join(home, "journal.sqlite"))
      : profiles.open(values.agent);
  const db = hatch.journal;
  try {
    const args = [arg, decision, ...rest].filter((x) => x !== undefined);
    switch (cmd) {
      case "mcp": {
        requireModule(hatch.profile, "mcp");
        const config = hatch.profile
          ? join(
              values.agent === undefined
                ? home
                : profiles.directory(hatch.profile.id),
              "config.json",
            )
          : process.env.HATCH_MCP_CONFIG;
        if (!config) throw Error("Set HATCH_MCP_CONFIG to a private JSON file");
        for (const c of connectors(
          JSON.parse(readFileSync(config, "utf8").replace(/^\uFEFF/, "")).mcp,
        ))
          hatch.mcp.register(c);
        if (arg === "list" && args.length === 1) return print(hatch.mcp.list());
        if (arg === "revoke" && args.length === 2)
          return print(hatch.mcp.revoke(decision));
        if (!decision) throw Error(help);
        const ref = { id: decision, tool: args[2], review: args[3] };
        if (arg === "discover" && args.length === 2)
          return print(await hatch.mcp.discover(decision, controller.signal));
        if (!(
          (["allow", "deny"].includes(arg) && args.length === 4) ||
          (arg === "call" && args.length === 5)
        ))
          throw Error(help);
        await hatch.mcp.discover(decision, controller.signal);
        if (arg === "call")
          return print(
            await hatch.mcp.call(
              ref,
              JSON.parse(readFileSync(args[4], "utf8").replace(/^\uFEFF/, "")),
              controller.signal,
            ),
          );
        return print(hatch.mcp.permit(ref, arg === "allow"));
      }
      case "skills": {
        const library = hatch.skills.library;
        if (arg === "library" && args.length === 1)
          return print(library.list());
        if (arg === "show" && args.length === 2)
          return print(library.view(decision));
        if (arg === "save" && (args.length === 2 || args.length === 3))
          return print(
            library.save(JSON.parse(readFileSync(decision, "utf8")), args[2]),
          );
        if (arg === "activate" && args.length === 4)
          return print(library.select(decision, Number(args[2]), args[3]));
        if (arg === "disable" && args.length === 3)
          return print(library.select(decision, null, args[2]));
        if (arg === "list" && args.length === 1)
          return print(hatch.skills.list());
        if (
          !decision ||
          !(
            (arg === "preview" && args.length === 2) ||
            (arg === "run" && args.length === 3)
          )
        )
          throw Error(help);
        const input = JSON.parse(readFileSync(decision, "utf8"));
        const model = configuredModel();
        return print(
          arg === "preview"
            ? hatch.skills.preview(input, model)
            : await hatch.skills.run(
                input,
                args[2],
                model,
                undefined,
                controller.signal,
              ),
        );
      }
      case "chat":
        return await chat(hatch, values, arg, controller);
      case "tasks":
        return print(await taskCommand(hatch, args, controller.signal));
      case "threads":
        return print(threads(hatch, args));
      case "permissions":
      case "actions":
        return print(permissionsCommand(hatch, cmd, args));
      case "memory":
        return print(memoryCommand(hatch.memory, args));
      case "responsibility":
        return print(manage(hatch.responsibilities, args));
      case "init":
        return print({
          home:
            values.agent === undefined
              ? home
              : profiles.directory(values.agent),
          paused: db.paused,
        });
      case "inspect":
      case "export":
        return print(db.snapshot());
      case "pause":
      case "resume":
        db.pause(cmd === "pause");
        return print({ paused: db.paused });
      case "resolve":
        requireModule(hatch.profile, "issues");
        db.resolve(arg, decision === "retry" ? "retry" : "skip");
        return print({ id: arg, decision });
      case "run": {
        const executor = values.model
          ? modelDrafts(configuredModel(values.model))
          : undefined;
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
