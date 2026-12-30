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

Hatch stores plaintext locally. Never store credentials or customer secrets in notes. Search reads the current entries directly. No external index or model session receives note text. Chat and the built-in renderer use only effective language and style preferences. Withdrawing one also clears dependent chat answers and excludes those turns from future context. User prompts remain until thread deletion. [Model-backed issue drafts](chat.md) receive eligible issue fields only.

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
  app.memory.remember({ key: "reply.language", value: "ro" });
  const result = await app.run([
    { repo: "example/atlas", number: 42, title: "CSV export freezes", blocker: true },
  ]);
  console.log(result.results);
} finally {
  app.close();
}
~~~

The local host requires Node.js 24.12+ and built-in SQLite. Use the same host interface from a CLI or a local desktop service. The memory contracts in `packages/memory` are portable TypeScript. No server, mobile application or model installation is required to exercise the local workflow.
