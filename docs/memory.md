# Persistent memory

Run `npm run demo:memory` to see a preference survive a restart and an approved rule filter a false positive. This example uses a temporary home. The commands below use the default `.hatch` directory and persist until you change or forget their entries.

## What Hatch remembers

The local engine creates a stable owner and agent ID inside each new journal. A home is a private, single-user database. Separate agents should use separate `--home PATH` directories. IDs label the data and provide no operating system access control. Use a private path and keep the database and exports out of source control.

Create a JSON file with a key and value. Omit `repo` for a profile preference, or set it to an exact repository. An optional `expiresAt` uses UTC with whole seconds.

~~~json
{
  "repo": "example/atlas",
  "key": "reply.style",
  "value": "brief",
  "expiresAt": "2030-01-01T00:00:00Z"
}
~~~

| Key | Values | Use |
|---|---|---|
| `reply.language` | `en`, `ro` | Set the language for chat and offline drafts |
| `reply.style` | `standard`, `brief` | Control the offline introduction and request concise chat replies |
| `ignore.issue.42` | `ignore` | Skip issue 42 before execution in the specified repository |
| `note.release` | One line up to 1,000 characters | Searchable local note. Replace `release` with a lowercase label. |

Only confirmed entries are eligible. Explicit owner choices and confirmed owner corrections outrank suggestions. At equal priority a repository preference wins over a profile preference. A project rule applies to every responsibility and ad hoc run for that repository in this home. It can only narrow the input. It cannot change a monthly cap, activate a contract, grant tools or send anything.

## Memory Intelligence

On Android or Windows connected to a host, choose **+ → Chat with memory** or send `/memory` as a separate message. In the standalone Windows app built from this source, open **Tools → Chat with memory**. The mode stays visible in the composer. Opening a new chat resets it. Choose **Standard chat** or turn memory off to exclude memory-mode exchanges from new requests. A plain chat can still use confirmed language and style settings.

1. Try “Remember that the Atlas meeting is on Tuesday.” Open **Review suggestion** to review the suggested note. Confirm or reject it. Pending suggestions are stored for review and do not enter cross-chat retrieval. A prompt remains part of its own conversation.
2. Open a new conversation in memory mode. Ask “When is the Atlas meeting?” Open **Context** under the reply to inspect the supplied notes, versions and any earlier excerpts. This describes model input, not a guarantee of factual accuracy.
3. Open **Memory** to forget a note. This withdraws dependent replies, including those based on summaries. Prompts stay visible in history until you delete the thread. Deleting the original thread removes its pending suggestions. Confirmed notes survive until you explicitly forget them or they expire.

For the CLI configure a [local model](chat.md) and use the same private home throughout. Use the actual ID and version printed by the first commands.

~~~sh
npm start -- chat --memory --repo example/atlas --json "Remember that the Atlas meeting is Tuesday."
npm start -- memory why ID
npm start -- memory confirm ID 1
npm start -- chat --memory --repo example/atlas --json "When is the Atlas meeting?"
npm start -- threads show THREAD_ID
~~~

Memory mode releases the answer after checking that its sources are still valid. Ordinary chat streams as before.

### Retrieval and privacy

- Memory mode accepts HTTP(S) inference on 127.0.0.1 or [::1] with tools disabled. Use a trusted local service. A proxy can relay requests elsewhere. Use [Skills](skills.md) to review exact records before inference instead of automatic selection.
- The host resolves confirmed notes in the current profile and project. It ranks up to three notes using accent folding, matching words, phrase overlap and a small shared Romanian and English concept vocabulary. Names, topics and paraphrases outside this vocabulary can be missed. No embedding service or persistent vector index is involved.
- Only short, single-line user statements such as “I prefer …” or “Remember …” can create suggestions after a successful turn. The host skips some obvious sensitive patterns. This filter cannot identify every secret. Avoid typing private credentials in chat.
- Up to 20 recent complete exchanges fit alongside the question and notes within the 24,000 character budget and the [per-model context budget](chat.md#model-context-budget). Memory mode scans earlier completed exchanges in the same thread, including the middle. It keeps at most four pairs of excerpts, each side up to 180 characters. It scores overlapping windows in long messages. This takes time proportional to the text scanned. It can miss paraphrases or split a fact at a window boundary. Source IDs, note versions and excerpt offsets let the client reconstruct the evidence without storing a second copy of the chat text. No extra inference call runs.
- The host records the original prompt and answer, plus links to the notes and turns they depend on. A rejection can withdraw the answer to the original suggestion. Revoking a note stops dependent generation and excludes withdrawn replies from new summaries. External copies, old backups and data already seen by the model are outside this mechanism.

## Review and correct

~~~sh
npm start -- memory remember examples/reply-language.json
npm start -- memory list
npm start -- memory recall example/atlas
npm start -- memory recall example/atlas release
npm start -- memory why ID
~~~

`remember` records a direct owner choice. For a suggestion use `memory propose FILE`. Review the returned ID, version, scope and value. Every decision requires the exact current version. A stale change fails instead of overwriting another decision.

~~~sh
npm start -- memory confirm ID VERSION
npm start -- memory contest ID VERSION
npm start -- memory correct ID VERSION corrected.json
npm start -- memory reject ID VERSION
npm start -- memory forget ID VERSION
~~~

These commands are alternatives. Contest suspends a confirmed entry. Correction replaces the value with a pending proposal under the same key and scope. Confirm or reject the new version. Previous values do not appear in history. `why` reports the source, current state, timestamps and decision history.

## Teach a project rule

After a successful run, use its ID and an issue number from the draft. The project comes from the persisted run.

~~~sh
npm start -- memory explain RUN_ID
npm start -- memory false-positive RUN_ID 42
npm start -- memory confirm MEMORY_ID 1
~~~

`explain` lists the specific preferences and versions used to render the draft. A false-positive report creates a proposal linked to the source run. On confirmation, future batches skip that issue number, even after its title changes. A fully ignored group uses no run slots. Other projects and issues remain eligible. Rejected feedback stays dismissed until explicitly forgotten.

## Deletion and privacy

Hatch stores plaintext locally. Never store credentials or customer secrets in notes. Search ranks the current confirmed values. Ordinary chat and the built-in renderer use effective language and style preferences. Memory mode and skills can pass note text to the local model. Withdrawing one also clears dependent chat answers and excludes those turns from future context. User prompts remain until thread deletion. [Model-backed issue drafts](chat.md) receive eligible issue fields only.

### Lookup index and benchmark

A connection builds an in-memory shortlist on the first eligible search. It indexes bilingual terms and three-character fragments for literal substring searches. SQLite has a regular index on confirmed keys. HatchAI fetches competing values for each candidate key in the selected scopes, resolves owner choices and project overrides, then reranks the original spelling. For example, an exact search for Ștefan can rank the accented spelling above Stefan. Memory chat ranks concepts without that literal bonus. Empty queries, short literal searches broad searches and oversized profiles use the original scan. The cache stops building above two million key and value characters or 150,000 distinct postings lists.

Memory writes invalidate the shortlist, including edits, approvals, expiration and forgetting. A temporary SQLite marker detects transaction rollback. Changes committed through another connection trigger a rebuild on the next search, even if they affected unrelated tables. Reopening an existing or restored journal installs the key index if missing and starts with an empty cache. Temporary postings stay out of backups. Historical backups can still contain the original note.

Run `npm run benchmark:memory` to compare ordered IDs against the full scan on 100, 1,000 and 10,000 synthetic notes. Each query and method gets two warmups and 20 measured samples per path. Output includes median and p95 in milliseconds, first lookup including index construction, first lookup after an edit and first lookup after reopening. The benchmark checks order again after editing and reopening. Cold searches can be slower than a scan. Compare like hardware, versions and workloads. CI tests correctness without timing thresholds.

Expiry is evaluated on access. Forgetting or expiring an entry removes its value, key, repository and source reference, retaining a deletion marker and value-free decision history. When a preference is withdrawn, disputed or corrected, dependent draft text is removed from the local journal and stored digests. Attempt IDs, issue sources, usage and deduplication survive. Late drafts based on stale preferences are withheld for review. Previously printed output and external copies remain outside the journal's control.

## Move structured settings

~~~sh
node packages/cli/index.ts memory export > settings.hatch-memory.json
node packages/cli/index.ts memory preview settings.hatch-memory.json --home .hatch/other
node packages/cli/index.ts memory import settings.hatch-memory.json --home .hatch/other
node packages/cli/index.ts memory list --home .hatch/other
~~~

Use a trusted file. The versioned JSON contains confirmed language, style, issue rules and deletion IDs. Repository names and issue numbers can be private. Free-form notes, identities, run data, model credentials and approvals are excluded. The separate journal `export` command is for inspection and includes run data.

Preview lists proposed entries and imported IDs that would be withdrawn. Import stages new entries for fresh approval in the destination. It applies deletion markers to matching imported entries and records unknown deleted IDs, preventing older exports from restoring them. It preserves locally authored entries and skips IDs already present. A conflicting key under a different ID fails the whole import. This is a manual transfer, with no background sync or automatic reading of other applications’ files.

## Embed the local engine

~~~ts
import { HatchEngine } from "./packages/engine/index.ts";

const app = new HatchEngine(":memory:"); // Pass a private file path for persistence.
try {
  app.memory.remember({ key: "reply.language", value: "en" });
  const result = await app.run([
    { repo: "example/atlas", number: 42, title: "CSV export freezes", blocker: true },
  ]);
  console.log(result.results);
} finally {
  app.close();
}
~~~

The local host requires Node.js 24.12+ and built-in SQLite. Use the same host interface from a CLI or a local desktop service. The memory contracts in `packages/memory` are portable TypeScript. No server, mobile application or model installation is required to exercise the local workflow.
