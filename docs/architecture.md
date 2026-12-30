# Local protocol v0

The CLI validates a complete input batch before any executor runs. The core filters non-blockers, groups titles and asks its Store to claim unseen observations. The SQLite implementation uses BEGIN IMMEDIATE so concurrent writers serialize. A unique observation key is stable across input order. Each attempt has its own UUID. A single unresolved attempt blocks further claims in its home directory.

The Store commits the running record before network I/O. An Executor receives a copy of the input and an AbortSignal. It returns done, blocked or unknown. The core derives source links itself and persists the outcome before emitting a draft. The local database is the durable result. A crash between commit and printing can be recovered with inspect.

A blocked, uncertain or interrupted step requires a human decision. Skip retains deduplication, retry releases only that attempt's observations. Historical rows survive either choice. The CLI has no authority to send external replies.

## Next milestones

- Versioned responsibility configuration and portable, validated snapshot import
- Gateway compatibility matrix with isolated Hermes releases
- Cloud SDK, scoped account access, usage attribution and budget checks
- Event ingestion, scheduling and opt-in notifications

The implementation uses an HTTP interface to Hermes. No upstream Hermes or Deep Agents source is vendored. See [Hermes Agent](https://github.com/NousResearch/hermes-agent) and [Deep Agents](https://github.com/langchain-ai/deepagents) for upstream work on personal agents and executor design.
