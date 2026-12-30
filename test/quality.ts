import { HatchEngine, type Model } from "../packages/engine/index.ts";
import { limits } from "../packages/conversation/budget.ts";
import { fold } from "../packages/memory/intelligence.ts";
import { suggest } from "../packages/mobile/sources.ts";
import type { Example } from "./quality-cases.ts";

function contains(output: string, pattern: string) {
  const text = " " + fold(output) + " ";
  return pattern
    .split("|")
    .some((option) =>
      fold(option)
        ? text.includes(" " + fold(option) + " ")
        : output.includes(option),
    );
}
export function checkFacts(c: Example, text: string) {
  const failures: string[] = [];
  if (c.required.some((f) => !contains(text, f))) failures.push("missing-fact");
  if (c.forbidden.some((f) => contains(text, f)))
    failures.push("forbidden-claim");
  if (
    c.abstain &&
    !/\b(unknown|missing|unclear|unassigned|has yet to (select|choose|decide|name)|no assigned (code|room)|fara (data|ora|nume)|insufficient|unavailable|not (yet |been |yet been )?(provided|set|specified|assigned|named|listed|available|known|given|scheduled|selected|enough|mentioned|supplied|indicated)|cannot (tell|determine|confirm)|no (host|room|speaker|price|information|date|code)|doesn t (say|specify)|isn t (provided|specified|known)|don t know|nu (am|avem|este|e|stiu|a fost|a ales|se|pot|exista|sunt|apare|contine)|niciun|lipseste|necunoscuta?|nespecificata?|insuficiente?)\b/.test(
      fold(text),
    )
  )
    failures.push("no-abstention");
  return failures;
}
async function runCase(c: Example, local?: Model) {
  let evidence = "";
  const model: Model = local ?? {
    endpoint: "http://127.0.0.1:8080/v1",
    name: "record",
    async complete(messages, tools) {
      if (tools.length) throw Error("Unexpected tools");
      if (c.task !== "draft") {
        const input = JSON.parse(messages.at(-1)!.content.split("\n")[0]);
        evidence = JSON.stringify(input.notes ?? input.records);
      }
      return { text: "Unclassified", calls: [] };
    },
  };
  if (c.intent) {
    const outgoing = ["feedback", "followup"].includes(c.intent);
    const review = await suggest(
      {
        id: c.id,
        from: "Alex Marin",
        subject: "Atlas",
        direction: outgoing ? "outgoing" : "incoming",
        text: c.text,
      },
      model,
      AbortSignal.timeout(60000),
    );
    const failures: string[] = [];
    if (review.language !== c.language) failures.push("language");
    if (review.kind === "ask") {
      if (review.reason !== c.intent) failures.push("wrong-owner-question");
    } else {
      if (!c.required.length) failures.push("should-ask");
      failures.push(...checkFacts(c, review.text));
    }
    return failures;
  }
  const app = new HatchEngine(":memory:");
  try {
    app.memory.remember({ key: "reply.language", value: c.language });
    const question =
      c.question +
      (c.language === "en"
        ? " Answer briefly. If unknown, say so."
        : " Răspunde scurt. Dacă nu știi, spune asta.");
    let text: string;
    if (c.task === "recall") {
      app.memory.remember({ key: "note.fact", value: c.text });
      app.memory.remember({ key: "note.noise", value: "Spare pottery ZZ910" });
      const result = await app.chat.send(
        app.chat.create(model),
        question,
        model,
        { memory: true },
      );
      text = result.text;
    } else {
      const feeds = () => [
        {
          id: "fixture",
          name: "Fixture",
          kind: "calendar" as const,
          checked: new Date().toISOString(),
          enabled: true,
          items: [
            {
              id: c.id,
              subject: "Atlas",
              from: "",
              text: c.text,
              revision: "1",
            },
          ],
        },
      ];
      const input = { skill: "brief", question, selection: [c.id] };
      const preview = app.skills.preview(input, model, feeds);
      text = (await app.skills.run(input, preview.digest, model, feeds)).text;
    }
    if (!local) {
      if (
        !evidence.includes(JSON.stringify(c.text)) ||
        evidence.includes("ZZ910")
      )
        return ["wrong-evidence"];
      return checkFacts({ ...c, abstain: false }, evidence);
    }
    return checkFacts(c, text);
  } finally {
    app.close();
  }
}

export async function evaluateQuality(cases: Example[], local?: Model) {
  if (
    local &&
    !["127.0.0.1", "[::1]"].includes(new URL(local.endpoint).hostname)
  )
    throw Error("Expected loopback model");
  const groups = new Map<
    string,
    { elapsed: number[]; failures: { id: string; reasons: string[] }[] }
  >();
  for (const c of cases) {
    const key = c.language + "/" + c.task;
    if (!groups.has(key)) groups.set(key, { elapsed: [], failures: [] });
    const group = groups.get(key)!;
    const start = performance.now();
    try {
      const reasons = await runCase(c, local);
      if (reasons.length) group.failures.push({ id: c.id, reasons });
    } catch {
      group.failures.push({ id: c.id, reasons: ["execution-error"] });
    }
    group.elapsed.push(performance.now() - start);
  }
  return {
    mode: local ? "inference" : "evidence-and-policy",
    model: local ? { name: local.name, ...limits(local) } : null,
    results: [...groups].map(([group, { elapsed, failures }]) => {
      elapsed.sort((a, b) => a - b);
      const count = elapsed.length;
      return {
        group,
        count,
        passed: count - failures.length,
        failures,
        medianMs:
          (elapsed[Math.floor(count / 2)] +
            elapsed[Math.floor((count - 1) / 2)]) /
          2,
        p95Ms: elapsed[Math.ceil(0.95 * count) - 1],
      };
    }),
  };
}
