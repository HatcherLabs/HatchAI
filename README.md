# Hatch

An open-source personal agent harness from HatcherLabs. Give Hatch a repository to triage, a monthly run limit and a review date. The local alpha groups matching GitHub blockers, prepares reply drafts and remembers its work across restarts.

## Try it in under a minute

Use **Node.js 24.12 or newer** with npm. The demos run from TypeScript source using Node's built-in type stripping and SQLite. No package installation, HATCHER account, GitHub token or model key is needed.

~~~sh
npm run demo
npm run demo:hermes
npm run demo:responsibility
npm test
~~~

The first demo creates a temporary journal, emits one draft linked to #42 and #43, then reopens the journal and prints `duplicate`. The second runs the real HTTP adapter against a **simulated Hermes server** on loopback with a canned response. It never uses your credentials. The HTTP demo and tests require permission to listen on localhost.

The third demo uses a simulated Friday in Bucharest. It activates a responsibility, generates one draft, restarts Hatch and confirms receipt of a weekly digest.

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
