# HatchAI architecture

The [engine](../packages/engine/index.ts) binds chat, memory, skills and optional services to an agent journal. [Built-in modules](../packages/agents/index.ts) determine which services an agent can use. The [workspace](agents.md) lets owners customize the view on each device. Hiding a widget leaves module permissions unchanged.

## Local issue protocol

The CLI validates a complete input batch before any executor runs. The core filters non-blockers, groups titles and asks its Store to claim unseen observations. The SQLite implementation uses BEGIN IMMEDIATE so concurrent writers serialize. A unique observation key is stable across input order. Each attempt has its own UUID. An unresolved attempt blocks claims in its own responsibility. Plain runs retain their own independent scope.

[Named responsibilities](responsibilities.md) add a revision and a generation counter. An edit changes both. Each lifecycle transition also increments the generation so an old batch cannot resume after a pause and immediate reactivation. Claim, revision binding, monthly accounting and deduplication share one transaction. Completion checks that the generation, review deadline and source content still permit accepting the result.

The Store commits the running record before network I/O. An Executor receives a copy of the input and an AbortSignal. It returns done, blocked or unknown. The core derives source links itself and persists the outcome before emitting a draft. The local database is the durable result. A crash between commit and printing can be recovered with inspect.

A blocked, uncertain or interrupted step requires a human decision. Skip retains deduplication, retry releases only that attempt's observations. Historical rows survive either choice. The CLI has no authority to send external replies.

## Autonomous execution

The [planner](../packages/execution/plan.ts) accepts bounded instructions from a model or a local file. The [runner](../packages/sqlite/tasks.ts) rechecks permissions, resolves earlier outputs and commits each local step in a separate transaction. Action proposals use the owner inbox. Issue tasks reuse the responsibility's source and usage ledger. A generation counter stops stale callers after another process advances or pauses a task. See [execution and recovery](tasks.md).

## Clients and runtime

The CLI opens a [HatchEngine](../packages/engine/index.ts) per private SQLite journal. It exposes conversations, responsibilities, memory and issue triage. The default issue executor renders deterministic drafts locally.

The [native conversation loop](../packages/conversation/index.ts) depends on a small Model interface and standard JavaScript APIs. Hatch selects context, checks tool calls, invokes allowed functions, supplies their results to the model and reports streamed events to the host. A [direct HTTP transport](../packages/conversation/http.ts) handles inference. The [thread store](../packages/sqlite/conversations.ts) persists claims and complete turns in SQLite, with no transaction held during inference. See [Native conversations](chat.md).

The [tool catalog](../packages/tools/index.ts) validates structured inputs independently of the model. The [permission store](../packages/sqlite/permissions.ts) binds reviewed actions to a profile and a thread policy revision. A model can propose a local effect. Only a separate owner decision and explicit execution can apply it. See [Native tools and permissions](tools.md).

The [memory policy](../packages/memory/index.ts) uses plain TypeScript data and has no Node, SQLite or provider imports. [SQLite storage](../packages/sqlite/memory.ts) handles identity, transactions, approvals, expiration, deletion and draft dependencies. Model providers have no direct access to either component.

The [desktop app](desktop.md) hosts the Node engine in the Electron main process. A sandboxed renderer communicates through a constrained preload bridge. The [Android client](mobile.md) connects to a paired Node host. Its WebView uses a limited JSON API with streaming chat. Model credentials and the live SQLite journal stay on the host. A separate polling loop reads opt-in Gmail and MCP sources and keeps message content in memory. The isolated mail draft request cannot call tools. A copied database carries its original identity. Do not share a live SQLite file between devices.

The [Proactive Intelligence Engine](proactive.md) ranks a read round before allocating alert slots. A revocable Android grant can retrieve a count only. HTTPS hosts can optionally remember one owner device. Host-selected chat, plan and draft routes are independent of alert ranking.

[Personal Server](server.md) owns the default journal, a device registry and an exclusive service lock. The [agent directory](../packages/agents/directory.ts) links enrolled devices to additional agents. Each has a separate journal and a selected model. [Workspace backups](server.md#back-up-and-restore) rebuild the catalog from selected metadata, excluding enrollment and invitation state. Desktop server mode loads the shared UI in a separate sandboxed session. Connected devices observe a change token derived from the running instance, SQLite commits, source refreshes and clock. The regular mobile launcher retains its single-device behavior.

## Skills

[Native skills](skills.md) share the local engine and its memory policy. The client supplies a question and selected IDs. The engine resolves current records, binds a preview to the model and evidence, and performs a cancellable read-only inference. Source reads have an independent host deadline so a stalled connector cannot indefinitely block a briefing round. The briefing adapter accepts configured mail and calendar tools. The separate [MCP client](mcp.md) lets owners discover and approve manual reads from registered servers.

## Planned work

See the [public roadmap](../ROADMAP.md) for workspace recovery, per-agent connections, memory and context limits, mobile sync and proposed extensions.
