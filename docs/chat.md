# Native conversations

Hatch runs the conversation loop. Its model interface accepts messages and returns text or structured function calls. A model server only needs to perform inference. No model weights are bundled. Run `npm run demo:chat` to exercise the loop offline with a deterministic test model.

## Start a session

Use a trusted Chat Completions endpoint. These examples assume a server already listening on port 8080 with a model named `local-model`. Use the API base, including its version path. Hatch appends `/chat/completions`. Plain HTTP is limited to loopback. Remote services require HTTPS. Redirects are rejected. Set `HATCH_MODEL_KEY` privately if your endpoint requires a bearer token. Never use a HATCHER account key.

~~~sh
export HATCH_MODEL_URL=http://127.0.0.1:8080/v1
export HATCH_MODEL=local-model
npm start -- chat --repo example/atlas
~~~

PowerShell users can set the same variables with `$env:HATCH_MODEL_URL = "http://127.0.0.1:8080/v1"` and `$env:HATCH_MODEL = "local-model"`. Override the model per call with `--model NAME`.

Type a message per line. Use `/exit` to leave, or Ctrl+C to interrupt. The CLI writes the thread ID and tool names to stderr and streams reply text to stdout. For scripts, use a single message with `--json` and invoke Node directly to avoid npm banners.

~~~sh
node packages/cli/index.ts chat "My project is Apricot." --json
npm start -- threads list
npm start -- chat "What is my project called?" --thread ID
npm start -- threads show ID
npm start -- chat --thread ID --tools
~~~

Replace ID with the thread UUID. Use the same `--home PATH` on each command for a private profile. A new thread keeps its original project and a fingerprint of its endpoint URL. You can change models on that endpoint. Start a new thread when switching endpoints. The fingerprint cannot detect a change of account or service behind the same URL.

## Context and permissions

- The model gets a system instruction, effective confirmed language and style preferences, recent complete user/assistant pairs and the new message. Ordinary chat skips private notes and memory-mode exchanges. Use [Memory Intelligence](memory.md#memory-intelligence) with a local model to include relevant confirmed notes, summarize older turns and propose notes for review. Chat does not activate responsibilities or grant permissions.
- The storage layer selects up to 20 recent complete pairs within a 24,000 UTF-16 code unit budget including the new message (maximum 12,000). Model context limits may be smaller. The current tool exchange is additional context. The combined answer is limited to 32,768 code units.
- Tools start disabled. `--tools` uses the thread policy. New threads permit UTC time and arithmetic. [File and message proposals](tools.md) need explicit enablement and separate owner decisions. Hatch validates structured calls and returns the results to the same model. Shell commands and JSON in ordinary text are never executed. A turn permits up to three requests and four tool calls, with a default two-minute deadline. There are no automatic retries.
- The HTTP adapter requests streaming, usage reporting and up to 2,048 output tokens per request. It accepts completed SSE streams ending with `[DONE]` or a complete JSON response. A provider must support these request fields and structured calls for tool use. The CLI reports total usage in JSON when available for every round. A remote provider may charge for each request.
- Streamed text is provisional. The journal stores the prompt when the turn starts, then saves completed answers, model names, tool names and reported usage in plaintext. For actions requiring review, the journal stores the exact proposal separately. Time and arithmetic arguments and intermediate results are transient. Only completed turns are replayed. Withdrawing a preference clears dependent answers, including later replies that used them as context. Prompts remain until thread deletion.

## Recovery

One turn can run per thread. If the process crashes, use `threads list` to identify the running turn. After checking that it should stop, run `npm start -- threads cancel ID TURN`. Cancellation blocks late completion and interrupts the local wait. The provider may keep processing. Resend manually if needed. Global pause suspends tools and revokes pending and approved actions. Use thread cancellation to stop a text-only turn.

Use `npm start -- threads delete ID` to remove a local thread and its turns. This cannot recall text from providers, terminals, logs or backups. The batch journal export and portable memory export omit conversations.

## Embed the engine

~~~ts
import { HatchEngine, httpModel } from "./packages/engine/index.ts";

const app = new HatchEngine("journal.sqlite");
try {
  const model = httpModel({
    baseURL: "http://127.0.0.1:8080/v1",
    model: "local-model",
  });
  const thread = app.chat.create(model, "example/atlas");
  const reply = await app.chat.send(thread, "What time is it in UTC?", model, {
    tools: ["current_time"],
    signal: AbortSignal.timeout(30000),
    onEvent(event) {
      if (event.type === "text") process.stdout.write(event.delta);
    },
  });
  console.log(reply.thread, reply.tools, reply.usage);
} finally {
  app.close();
}
~~~

A host can implement [Model](../packages/conversation/index.ts) directly. Give it a stable endpoint identity, honor cancellation, and return the full text matching any streamed chunks. Treat callbacks as synchronous. The start event identifies the turn. The done event follows persistence.

## Issue drafts

`npm start -- run examples/issues.json` still uses offline templates even when chat is configured. Add `--model local-model` for one isolated model request per eligible group. It receives issue fields without chat history, memory preferences or tools. Review the draft before sharing it. A failed request requires manual review.

Named responsibilities must also specify the matching `"executor": "model:local-model"` and be activated. The contract binds the model name. The operator controls the endpoint. On first open, a journal with a retired executor keeps its original revisions and gets a new offline draft requiring explicit activation. Stopped responsibilities remain stopped. No old approval authorizes a new model.
