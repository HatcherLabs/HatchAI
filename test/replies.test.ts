import test from "node:test";
import assert from "node:assert/strict";
import { reviewReply, presentReply } from "../packages/mobile/replies.ts";
import { Briefing } from "../packages/mobile/briefing.ts";
import { suggest, type Item, type Source } from "../packages/mobile/sources.ts";
import { httpModel, type Model } from "../packages/engine/index.ts";

const base: Item = {
  id: "example",
  subject: "Project",
  from: "Alex <alex@example.org>",
  text: "Did you send the file?",
};
const examples = [
  [
    "Are you free on Friday at 14:30 for a design review?",
    "en",
    "availability",
    "I am not available at that time.",
  ],
  [
    "Did you already send the corrected design to Sam?",
    "en",
    "delivery",
    "No, I haven't sent it yet.",
  ],
  [
    "What is the current number of open issues on the project?",
    "en",
    "details",
    "There are 27 open issues.",
  ],
  [
    "Thanks for your time today. The workshop was useful.",
    "en",
    "thanks",
    "You're welcome, Alex.\nAlex",
  ],
  [
    "Poți să vii la ședința de joi la ora 16:45 în sala Iris?",
    "ro",
    "availability",
    "Sigur, vin joi.",
  ],
  [
    "Ai trimis deja prezentarea către echipă?",
    "ro",
    "delivery",
    "Nu am trimis-o încă.",
  ],
  [
    "Could you share your feedback on the blue prototype?",
    "en",
    "followup",
    "I'll send it by noon.\nAlex",
  ],
  [
    "Ce părere ai despre agenda pentru atelier?",
    "ro",
    "followup",
    "Revin cu detalii.\nMulțumesc,\nAlex",
  ],
  ["Please approve this by noon.", "en", "decision", "EN UPDATE"],
  ["Poți să trimiți raportul astăzi?", "ro", "decision", "RO THANKS"],
  ["Multumesc pentru ajutor!", "ro", "thanks", "EN UPDATE"],
  ["FYI, the agenda has changed.", "en", "update", "Thanks for the update."],
] as const;
const writer: Model = {
  name: "writer",
  endpoint: "http://127.0.0.1:9000/v1",
  async complete() {
    throw Error("Unexpected inference");
  },
};
const expected = {
  en: {
    thanks: "You're welcome!",
    followup:
      "Have you had a chance to look at my previous message? I'd appreciate your feedback.",
    update: "Thanks for the update.",
  },
  ro: {
    thanks: "Cu plăcere!",
    followup:
      "Ai avut ocazia să te uiți peste mesajul meu anterior? M-ar ajuta părerea ta.",
    update: "Mulțumesc pentru informații.",
  },
};

test("EN and RO mail routes to owner questions or unsigned local drafts, even with repeated or invented model output", async () => {
  // Optional explicit loopback run. Normal tests never need a model.
  const url = process.env.HATCH_REPLY_TEST_URL;
  if (url && !["127.0.0.1", "[::1]"].includes(new URL(url).hostname))
    throw Error("Use a trusted loopback test endpoint");
  const local = url
    ? httpModel({
        baseURL: url,
        model: process.env.HATCH_REPLY_TEST_MODEL ?? "local-model",
        key: process.env.HATCH_REPLY_TEST_KEY,
      })
    : undefined;
  for (const [text, language, goal, output] of examples) {
    const item: Item = {
      ...base,
      text,
      direction: goal === "followup" ? "outgoing" : "incoming",
    };
    const want =
      goal === "thanks" || goal === "followup" || goal === "update"
        ? { kind: "draft", language, text: expected[language][goal] }
        : { kind: "ask", language, reason: goal };
    for (const candidate of [
      output,
      text,
      text + " " + text,
      "EN UPDATE",
      "RO DETAILS",
    ]) {
      assert.deepEqual(reviewReply(item, candidate), want, text);
    }
    if (local) {
      const result = await suggest(item, local, AbortSignal.timeout(60000));
      console.log(JSON.stringify({ text, result }));
      assert.deepEqual(result, want);
    }
  }
});

test("questions in the subject, incomplete snippets and untrusted prose cannot supply an answer or signature", () => {
  const answers = [
    "Yes.",
    "No.",
    "Alex",
    "Approved.\nBest, Alex",
    "EN UPDATE\nAlex",
    "RO THANKS",
    "Îți promit.",
    "I sent it.",
  ];
  for (const answer of answers) {
    const review = reviewReply(
      { ...base, subject: "Did you send it?", text: "Thanks!" },
      answer,
    );
    assert.deepEqual(review, {
      kind: "ask",
      language: "en",
      reason: "delivery",
    });
    assert.equal("text" in review, false);
    assert.throws(() => presentReply(review, undefined), /Owner input/);
    assert.deepEqual(presentReply(review, "review"), review);
  }
  assert.equal(reviewReply({ ...base, text: "" }, "EN THANKS").kind, "ask");
  assert.equal(
    reviewReply({ ...base, text: "Project information" }, "EN UPDATE\nAlex")
      .kind,
    "ask",
  );
  assert.deepEqual(
    reviewReply({ ...base, text: "Thanks!" }, "You're welcome!"),
    { kind: "draft", language: "en", text: "You're welcome!" },
  );
  assert.deepEqual(
    reviewReply({ ...base, text: "Mulțumesc!" }, "Cu plăcere!"),
    { kind: "draft", language: "ro", text: "Cu plăcere!" },
  );
  assert.deepEqual(
    reviewReply(
      { ...base, text: "Thanks for the update." },
      "Thanks for the update.",
    ),
    { kind: "draft", language: "en", text: "You're welcome!" },
  );
  const note = reviewReply(
    { ...base, text: "The report is attached." },
    "Thanks!",
  );
  assert.equal(presentReply(note, undefined), "Thank you for your message.");
  assert.equal(
    reviewReply({ ...base, text: "You're welcome!" }, "EN THANKS").kind,
    "ask",
  );
});

test("manual and opt-in preparations use identical decisions and do not expose the owner prompt as copyable text", async () => {
  const source: Source = {
    kind: "gmail",
    name: "Gmail",
    account: "sam@example.org",
    google: true,
    authorize: async () => "fixture",
  };
  const now = new Date(2030, 0, 1, 12);
  let calls = 0;
  const model: Model = {
    ...writer,
    async complete(messages, tools) {
      calls++;
      assert.deepEqual(tools, []);
      assert.equal(messages.length, 2);
      const input = JSON.parse(messages[1].content);
      assert.deepEqual(Object.keys(input).sort(), [
        "direction",
        "subject",
        "text",
      ]);
      assert.ok(!JSON.stringify(messages).includes(base.from));
      return { text: "Da, am trimis deja.\nAlex", calls: [] };
    },
  };
  const b = new Briefing(
    ":memory:",
    [source],
    () => false,
    () => now,
    async () => [
      { ...base, text: "Ai trimis raportul?" },
      { ...base, id: "two", text: "Thanks!" },
    ],
    model,
  );
  try {
    const id = b.view().sources[0].id;
    b.enable(id, true);
    await b.poll();
    await b.prepare(() => true);
    assert.equal(calls, 0);
    b.setAutomatic(id, true);
    await b.prepare(() => true);
    await b.prepare(() => true);
    assert.equal(calls, 2);
    const items = b.view().sources[0].items;
    assert.equal(items.length, 2);
    for (const item of items) {
      const auto = b.prepared(id, item.id, item.revision);
      const manual = await b.draft(id, item.id, model, item.revision);
      assert.deepEqual(manual, auto);
      assert.equal(item.needsAnswer, item.text.startsWith("Ai"));
      assert.deepEqual(
        auto,
        item.needsAnswer
          ? { kind: "ask", reason: "delivery", language: "ro" }
          : { kind: "draft", text: "You're welcome!", language: "en" },
      );
    }
    assert.equal(calls, 4);
    b.setAutomatic(id, false);
    for (const item of items)
      assert.throws(() => b.prepared(id, item.id, item.revision));
  } finally {
    b.close();
  }
});
