# Native skills

A skill answers a question from records you choose. The host resolves references from its own profile, shows the exact excerpts, and makes one model call only after review. The result is temporary and separate from chat history. There is no tool execution during this call.

## Windows and Android on Personal Server

Open **Skills** from the menu, select **+ → Skills**, or type `/skills` in the chat composer. Choose a task, enter your question and select one to six records. Use **Verifică selecția** to check the model, question and numbered sources. **Rulează skill-ul** starts inference. **Oprește** cancels it. Closing the sheet during generation also cancels the request.

| Skill | Input | Example |
|---|---|---|
| `recall` | Confirmed notes | Which decisions did we make about the release? |
| `inbox` | Gmail and read-only MCP mail | Which requests have a deadline? |
| `agenda` | Google Calendar and read-only MCP calendar | What do I need to prepare before my meetings? |
| `brief` | Any combination of the above | Suggest a plan for today and mark what needs confirmation. |

The source list shows the records supplied to the model. Compare important claims with those records. A model can misinterpret a date or cite the wrong record. It sees no unselected notes, other chat turns, OAuth credentials or connector configuration. The host applies confirmed language and brevity preferences.

## Data boundaries

- Notes must be effective, confirmed profile or applicable project notes. Use the same project when previewing and running.
- Connected records come from the [briefing](proactive.md) cache. The skill does not start network reads or discover extra MCP tools. Disabled, failed, snoozed, dismissed and stale records are unavailable. The maximum cache age is ten minutes. Excerpts use up to 800 characters of the message or event text.
- Use a trusted model service on `127.0.0.1` or `[::1]`. A local proxy can forward data, so verify your inference setup. Provider logs remain under the operator's control.
- The review digest binds the task, question, evidence, revisions, instructions, preferences and model destination. It detects a changed selection. Device authentication is still required. The host checks context before and during inference and again before returning the answer. Changed input requires a new review. The deadline is 90 seconds.
- The engine does not store prompts or answers from skill runs in SQLite. Closing the result discards it from the view. Copying a result places it on your clipboard.

## CLI

Configure a local endpoint as described in [chat setup](chat.md). Keep the same private home for every command.

~~~sh
npm start -- skills list
npm start -- memory recall - release
~~~

Save a request outside the repository. Replace the sample identifier with one from the preceding command. For a project note include its `repo` in the request.

~~~json
{
  "skill": "recall",
  "question": "What is the release checklist?",
  "selection": ["NOTE_ID"]
}
~~~

~~~sh
npm start -- skills preview request.json
npm start -- skills run request.json REVIEW_DIGEST
~~~

Use the digest printed by the preview after checking the data. The standalone CLI can use local notes. Connected feeds require the running host. Use `npm run demo:skills` for a synthetic example with no credentials, model server or network.

## Development

The [catalog and runner](../packages/skills/index.ts) are part of HatchEngine. Each built-in skill declares its input kinds and instructions. The host supplies a read-only snapshot function. Adding a new input kind requires code review and tests. The engine does not load executable third-party plugins. Run `node --test test/skills.test.ts` and the [mobile smoke test](mobile.md#tests).
