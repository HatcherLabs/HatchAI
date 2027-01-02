# HatchAI

**Build a local-first AI assistant for Windows, Android and the CLI.** Choose the modules each agent needs, keep its memory in a separate SQLite journal and review proposed actions before they run. Run the [TypeScript engine](packages/engine/index.ts) locally or connect your devices to a [self-hosted Personal Server](docs/server.md).

[Try the alpha](https://github.com/HatcherLabs/HatchAI/issues/8) · [Roadmap](ROADMAP.md) · [Good first issues](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [Accessibility](ACCESSIBILITY.md)

## Solana Operator for project teams

Check how much native SOL is left in your treasury, rewards and operating accounts. Choose a single balance check or approve a five-minute schedule with per-account minimums, a daily report and optional Android alerts. [Try the watchlist](docs/agents.md#solana-operator) on Windows or Android. Scheduled checks are off by default. The agent cannot sign or move funds.

[Inspect recent transactions](docs/agents.md#solana-transaction-intelligence) to see how much SOL moved and who paid the fee. Track one address per schedule to flag large changes and failures. History needs separate approval.

[Preview an unsigned transaction](docs/agents.md#solana-transaction-preview) on your device before you open a wallet. Try the sample to spot a spending permission alongside a SOL transfer. [Simulate once](docs/agents.md#solana-transaction-simulation) with separate approval to estimate fees and changes to SOL and token balances. Simulation shares the unsigned transaction with the host and Solana RPC. HatchAI never signs or broadcasts it.

For a current wSOL ↔ USDC estimate on Windows or Android, choose **Open SOL watchlist → Live Jupiter quote**. Review the amount and confirm one request. You can [check a price](docs/agents.md#live-jupiter-quotes) without adding a wallet.

[Review a Jupiter swap](docs/agents.md#solana-defi-intelligence) and compare the instruction with a pasted quote. See the route, slippage tolerance, reported price impact and how the simulated amounts compare. Choose **Preview transaction → Try sample swap → Compare sample quote** for an offline example.

[Track SPL Token and Token-2022 holdings](docs/agents.md#solana-token-intelligence) by owner and mint. Inspect individual token accounts and direct transfers, or choose a percentage change that deserves an alert. Token reads are off by default.

[Estimate selected holdings in USD](docs/agents.md#solana-market-and-risk-intelligence) and see which positions lack a usable price. Review pool liquidity, mint and freeze authorities, and the share held by the largest token accounts. Market checks require separate approval. Try **Sample market & risk** in the offline example.

Run `npm run demo:solana` offline with Node.js 24.12+ to compare simulated readings, token holdings and transfers without an account, model or RPC connection.

## What can your agent see?

[Try the browser demo](https://hatcher.host/opensource/hatchai) · [Download the source preview](https://github.com/HatcherLabs/HatchAI/releases/tag/v0.1.0-alpha.1) · [Read the example](examples/skills-demo.ts)

Select a note and run the preview. Forget the note, then retry. The old preview is blocked before a second model call. The browser simulates this with sample data in your tab. Run `npm run demo:skills` in a checkout to test the engine with a simulated model.

[<img src="docs/skills-demo.gif" alt="The selected release note yields r42. Forgetting the note blocks a retry and keeps the model call count at one." width="480">](https://hatcher.host/opensource/hatchai)

## Try it offline

What happens if the connection drops just after an action starts? With **Node.js 24.12 or newer**, run this simulation from a fresh checkout. After cloning, you can run it offline without installing dependencies, downloading a model or creating an account.

~~~sh
git clone https://github.com/HatcherLabs/HatchAI.git
cd HatchAI
npm run demo:resilience
~~~

The simulated read recovers in **two attempts**. The interrupted action runs **once**. Look for `Second submission blocked. Nothing queued. Check the first attempt before retrying.`. [How recovery works](docs/resilience.md) · [More offline demos](#more-offline-demos)

## Build with us

Our next goal is a second assistant that can use just the calendar you choose and recover its workspace on a fresh host. We're also improving long conversations and making reply suggestions more reliable.

| How you can help | Where to start |
|---|---|
| Try the demo and tell us what happened | [Share a test result](https://github.com/HatcherLabs/HatchAI/issues/8) or [report a reproducible problem](https://github.com/HatcherLabs/HatchAI/issues/new?template=bug_report.md) |
| Write a test, improve a guide or fix a small problem | [Good first issues](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) and [ready-to-start work](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22ready%20to%20start%22) |
| Help design the next feature | [Core priorities](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22priority%3A%20core%22) and [open design discussions](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22design%20first%22) |
| Review a change on your platform | [Open pull requests](https://github.com/HatcherLabs/HatchAI/pulls) and [review guide](CONTRIBUTING.md#how-review-works) |

Maintainers and community contributors work from the same [roadmap](ROADMAP.md). Check for an existing PR and leave a comment before starting. Forks are welcome under [Apache-2.0](LICENSE).

## Create a specialized agent

On Windows or Android, open **My agents → Create agent**. Pick Personal Assistant, Solana Operator, Media Creator, Developer or Custom. Choose a name, a configured model and the modules you need. Each agent starts with its own journal, memory and permissions. The [Personal Assistant pack](docs/agents.md#personal-assistant-pack) lets you choose Mail, Calendar and Daily briefing independently.

Open [Workspace](docs/agents.md#customize-the-workspace) to customize widgets, change modules or jump into a specialty. Try saving a creative brief in Storyboard studio and selecting it to draft a shot list.

Use the [Personal Server](docs/agents.md#create-and-switch-agents) to link an agent to another paired device. Windows also supports local agents. To try a media profile offline from the CLI, use Node.js 24.12 or later.

~~~sh
node packages/cli/index.ts agent create nova media
node packages/cli/index.ts skills list --agent nova
~~~

[Explore templates and modules](docs/agents.md) to add capabilities or connect a named agent to Windows and Android. The specialist skills work from selected notes. Live blockchain access and media rendering are outside these starter templates.

New agents start without linked accounts. On the Personal Server, [give one assistant Calendar and another Gmail](docs/agents.md#connect-one-agent). Approve each MCP tool separately and choose which sources can notify your Android device.

## HatchAI Personal Server

Run the assistant on an always-on host and connect Windows, Android and browser clients. Pair devices individually, link selected agents, continue conversations across screens and review suggested replies. A [workspace backup](docs/server.md#back-up-and-restore) includes the default profile and all agents created in My agents. Back up separately hosted CLI profiles individually. [Set up the personal server](docs/server.md) or try `npm run demo:server` without a model or account.

For always-on CPU inference and Windows and Android clients with mutual TLS, see [private server installation](docs/private-server.md).

Check **Settings → Diagnostics** for response times, failed operations, recovered reads and the latest verified backup. [Operational reliability](docs/reliability.md) includes a daily restore drill and a labeled alert evaluation you can run offline with `node server/start.mjs evaluate`.

[Store encrypted backups offsite](docs/encrypted-backups.md) through a PC sync folder. Diagnostics separates the PC receipt from a fresh download and a verified restore. Run an [independent recovery drill](docs/encrypted-backups.md#test-a-separate-download) before relying on remote storage.

## Native skills

Create a skill in **Skills → My skills** or [try a project handoff](docs/skills.md#create-your-own-skill). Compare revisions, explicitly activate one and choose which records it can use for a single run. Importing JSON grants no permissions.

Open **+ → MCP tools** or send `/mcp` to discover registered tools, review their schemas and allow individual reads. [Universal MCP](docs/mcp.md) includes setup, CLI commands and a local time server.

Enable **Chat with memory** in the composer or use `chat --memory` in the CLI with a local model. Hatch finds relevant confirmed notes across chats, suggests new notes for review and links answers to their sources. [Memory Intelligence](docs/memory.md#memory-intelligence) explains limits and deletion.

Run the [bilingual quality checks](docs/reliability.md#bilingual-quality-checks) offline or with a local model. The [memory benchmark](docs/memory.md#lookup-index-and-benchmark) compares search order and latency on up to 10,000 synthetic notes.

Open **Skills** in the shared Windows or Android interface, or type `/skills`. Ask about confirmed notes, prioritize mail, prepare an agenda or plan the day. Review the selected context before running the local model. [See the guide](docs/skills.md) or try `npm run demo:skills` offline.

## HatchAI Desktop

Chat, search previous conversations, inspect plans and approve actions in a Windows desktop app. The interface is in English. Configure an existing local model or a Chat Completions service.

![HatchAI desktop application](docs/desktop.png)

~~~sh
npm ci --prefix desktop --ignore-scripts
npm run desktop
~~~

See [desktop setup and packaging](docs/desktop.md) for model configuration, the Windows installer and window tests.

## HatchAI for Android

Pair a phone with a running host, switch between model providers, search conversations, review plans and approve actions. The [Proactive Intelligence Engine](docs/proactive.md) ranks [Gmail and Google Calendar](docs/proactive.md#google-on-the-personal-server) alongside read-only MCP sources, explains follow-ups and can notify Android in the background. Request a suggested email reply, edit it and copy it. HatchAI does not send mail.

<img src="docs/android.png" width="270" alt="Android chat screen with daily briefing and planning shortcuts">

The Personal Server can [prepare Gmail reply suggestions](docs/proactive.md#suggested-replies) using a local model. Android supports private background alerts for messages and calendar events. Open the digest to review and edit suggestions. If an answer depends on your availability, a delivery or a decision, HatchAI can ask you for the missing fact before you copy a reply.

See [Android setup, model selection and connectors](docs/mobile.md). Run `npm run demo:mobile` and `npm run demo:proactive` to check the host and ranking without an account or model.

## More offline demos

Use **Node.js 24.12 or newer** with npm. The demos run from TypeScript source using Node's built-in type stripping and SQLite. No package installation, HATCHER account, GitHub token or model key is needed.

Try the memory demo from a fresh checkout with [Bash or zsh on Linux or macOS](docs/unix-quickstart.md)
or [PowerShell on Windows](docs/windows-quickstart.md).

| Command | What it demonstrates |
|---|---|
| `npm run demo:memory` | Remember a preference for brief replies, approve a project rule after restart, then forget the preference |
| `npm run demo` | Group two reports, reopen the journal and skip a duplicate |
| `npm run demo:responsibility` | Activate a contract and acknowledge a Friday digest in Bucharest |
| `npm run demo:chat` | Resume a thread, call the calculator and stream an answer with an offline model fixture |
| `npm run demo:tools` | Review a file and an issue message, deny one and verify one-time execution after restart |
| `npm run demo:tasks` | Resume a three-step task after restart and verify the resulting file exactly once |
| `npm run demo:desktop` | Exercise desktop chat, search and deletion through the native host without opening a window |
| `npm test` | Run the offline suite including loopback transport tests |

## Chat with your own model

[Set a context budget](docs/chat.md#model-context-budget) for each model. HatchAI reserves room for the reply, removes older history when needed and checks again after tool calls.

Start a model server that supports streaming Chat Completions. Replace the sample base URL and model identifier with its settings. In PowerShell, run

~~~powershell
$env:HATCH_MODEL_URL = "http://127.0.0.1:8080/v1"
$env:HATCH_MODEL = "local-model"
npm start -- chat
~~~

Type `/exit` to leave. Use `npm start -- threads list` and `npm start -- chat --thread ID` to continue later. Tools are off by default. Add `--tools` to enable the thread’s permitted tools, initially arithmetic and UTC time. Your prompt and recent conversation go to the configured endpoint. The journal stores plaintext locally.

See [Native conversations](docs/chat.md) for POSIX setup, optional API keys, model-backed drafts, cancellation and the application API.

## Run a multi-step task

Hatch can turn a goal into a plan, run an offline JSON plan or group issues under an active responsibility. Progress is saved after every step. Writes require separate approval and execution. See [Autonomous execution](docs/tasks.md) for a walkthrough, limits and recovery.

## Review a proposed action

Hatch can propose a new text file or an issue message for a local outbox. Enable these tools per thread, inspect the exact contents and destination, then decide whether to approve and execute. The model cannot approve its own requests. See [Native tools and permissions](docs/tools.md) for a walkthrough.

## Remember a preference

~~~sh
npm start -- memory remember examples/reply-language.json
npm start -- memory recall
npm start -- run examples/issues.json
~~~

The example selects English for future offline drafts. Replaying a previously processed batch still skips duplicates. Use a fresh home for an independent demo. See [Persistent memory](docs/memory.md) for project rules, corrections, expiry, transfer and deletion.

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

## Batch recovery

Exit code 0 means the batch finished or had no new work. Code 1 signals an input or runtime error. Code 2 means work paused, was busy, or needs attention. A paused or busy batch is not queued. Submit it again when ready.

A crash can leave a running claim. Inspect the journal, confirm the previous process has stopped and check the outcome with your model provider if applicable. Resolve the ID only after review. Use the same state directory throughout.

~~~sh
npm start -- inspect
npm start -- resolve RUN_ID skip
~~~

Use `retry` instead of `skip` to release the claim and then resubmit the original file. A new model request can cost money. A late reply cannot complete the replacement attempt. Pause prevents new claims, and interrupting a client cannot guarantee cancellation at the provider.

## Develop

~~~sh
npm ci --ignore-scripts
npm run check
npm run build
node dist/packages/cli/index.js demo
~~~

The repository is marked private in package.json to avoid accidental npm publication. The source is licensed under [Apache-2.0](LICENSE). See [architecture](docs/architecture.md), [contributing](CONTRIBUTING.md) and [security](SECURITY.md).
