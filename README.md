# Hatch

Hatch is an open-source local assistant engine from HatcherLabs. It remembers your preferences, applies rules you approve and prepares drafts for review. The first workflow groups related GitHub issues from a local file.

The CLI uses [HatchEngine](packages/engine/index.ts) with SQLite and a built-in English and Romanian draft renderer. Hermes is an optional executor. The native workflow runs without a model, gateway or account. Desktop and mobile clients are [planned](docs/architecture.md#client-roadmap).

**Forks are welcome.** You can modify, redistribute and use Hatch commercially under [Apache-2.0](LICENSE). See [contributing](CONTRIBUTING.md) for a clean start.

## Try it in under a minute

Use **Node.js 24.12 or newer** with npm. The demos run from TypeScript source using Node's built-in type stripping and SQLite. No package installation, HATCHER account, GitHub token or model key is needed.

| Command | What it demonstrates |
|---|---|
| `npm run demo:memory` | Remember Romanian, approve a project rule after restart, then forget the preference |
| `npm run demo` | Group two reports, reopen the journal and skip a duplicate |
| `npm run demo:responsibility` | Activate a contract and acknowledge a Friday digest in Bucharest |
| `npm run demo:hermes` | Exercise the optional HTTP adapter against a simulated loopback gateway |
| `npm test` | Run the offline suite including loopback transport tests |

## Remember a preference

~~~sh
npm start -- memory remember examples/reply-language.json
npm start -- memory recall
npm start -- run examples/issues.json
~~~

The example selects Romanian for future offline drafts. Replaying a previously processed batch still skips duplicates. Use a fresh home for an independent demo. See [Persistent memory](docs/memory.md) for project rules, corrections, expiry, transfer and deletion.

## Give Hatch a responsibility

~~~sh
npm start -- responsibility create atlas examples/responsibility.json
npm start -- responsibility activate atlas 1
npm start -- run examples/issues.json --responsibility atlas
npm start -- responsibility show atlas
~~~

Review the draft contract before activation. Each edit requires confirmation of the new revision. See [Responsibilities](docs/responsibilities.md) for limits, quiet hours, pause, recovery and the weekly digest.

## Keep your own journal

~~~sh
npm start -- init
npm start -- run examples/issues.json
npm start -- inspect
npm start -- pause
npm start -- resume
npm start -- run examples/issues.json
node packages/cli/index.ts export > snapshot.json
~~~

Use `--home PATH` on each command for a separate state directory. The default is `.hatch`. A directory holds multiple named responsibilities alongside an independent unnamed journal for plain `run` calls. Use a private path outside source control for real data. The SQLite database and JSON export contain plaintext contracts, titles and drafts. Export is for inspection only.

Copy [the fixture](examples/issues.json) to try your own batch. Input is a JSON array with up to 100 entries of this shape.

~~~json
[{"repo":"example/atlas","number":42,"title":"CSV export freezes","blocker":true}]
~~~

Hatch trusts the supplied blocker flag. It groups by repository and normalized title within a batch. It remembers issue number, repository, title and blocker identity across batches. Changed titles can trigger another draft. Previously seen identical content is suppressed, even if you switch executors. The links are generated from inputs. No GitHub requests are made. This alpha has no background watcher, publishing, HATCHER billing or automatic scheduling.

## Connect a real Hermes gateway

To try the upstream gateway without a model key, follow the [local Hermes integration test](docs/hermes.md). It exercises the real server and agent runtime with a simulated model and checks the number of model requests across two CLI runs.

Use a **dedicated, isolated, tool-disabled test instance** of the [Hermes API server](https://hermes-agent.com/docs/user-guide/features/api-server). The real gateway can send issue data to its configured model and incur charges. Never point it at a privileged personal assistant. Use only synthetic inputs until isolation has been verified.

Configure the gateway separately with its API server enabled. Supply its gateway key as HERMES_API_KEY via your environment when authentication is required. Never pass a HATCHER account key. Then run the following in a POSIX shell.

~~~sh
export HERMES_URL=http://127.0.0.1:8642
export HATCH_ISOLATED_HERMES=1
npm start -- run examples/issues.json --hermes --home .hatch/hermes
~~~

The isolation flag is your acknowledgment. Hatch cannot enforce isolation inside a third-party gateway. It requests tool_choice none, sends only issue fields to /v1/chat/completions, rejects returned tool calls and expects a JSON string containing a single draft field. Use the origin without /v1. HTTPS is required beyond loopback. The timeout is 60 seconds. A real gateway may return free text or ignore tool preferences. This alpha has been tested with a loopback contract server.

## Recovery

Exit code 0 means the batch finished or had no new work. Code 1 signals an input or runtime error. Code 2 means work paused, was busy, or needs attention. A paused or busy batch is not queued. Submit it again when ready.

A crash can leave a running claim. Inspect the journal, confirm the previous process has stopped and verify the outcome with the gateway. Resolve the ID only after review. Use the same state directory throughout.

~~~sh
npm start -- inspect --home .hatch/hermes
npm start -- resolve RUN_ID skip --home .hatch/hermes
~~~

Use `retry` instead of `skip` to release the claim and then resubmit the original file. A new gateway request can cost money. A late reply cannot complete the replacement attempt. Pause prevents new claims, and interrupting a client cannot guarantee cancellation at the provider.

## Develop

~~~sh
npm ci --ignore-scripts
npm run check
npm run build
node dist/packages/cli/index.js demo
~~~

The repository is marked private in package.json to avoid accidental npm publication. The source is licensed under [Apache-2.0](LICENSE). See [architecture](docs/architecture.md), [contributing](CONTRIBUTING.md) and [security](SECURITY.md).
