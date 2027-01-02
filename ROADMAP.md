# HatchAI roadmap

**Our first specialist focus is Solana project operations.** A small team should be able to see what changed across its treasury, rewards and operations accounts and what needs attention. HatchAI remains a modular, open-source engine. Existing assistants keep their modules and permissions.

## Solana Operator

1. **Available in alpha** · [Manual SOL watchlist #35](docs/agents.md#solana-operator). Review up to five addresses, compare finalized balances and distinguish missing or stale data from zero. Run `npm run demo:solana` with synthetic data.
2. **Available in alpha** · [Proactive treasury monitoring](docs/agents.md#proactive-treasury-monitoring) with optional per-account minimums, a daily report, quiet hours, deduplication and a stop control. Next, pilot with small teams and measure repeat use, missed checks and useful alerts.
3. **Available in alpha** · [Solana transaction intelligence](docs/agents.md#solana-transaction-intelligence) explains recent finalized native SOL changes and fees, identifies direct transfers and flags failures and large movements.
4. **Available in alpha** · [Solana token intelligence](docs/agents.md#solana-token-intelligence) groups SPL Token and Token-2022 holdings by owner and mint, checks direct transfers and flags percentage changes. Next, reconcile longer histories against balance snapshots. Keep signing and transaction execution out of this module.
5. **Available in alpha** · [Solana market and risk intelligence](docs/agents.md#solana-market-and-risk-intelligence) estimates selected holdings in USD and flags price moves, pool changes, falling liquidity, authority changes and rising concentration. Measure quote coverage and false alerts during pilots.
6. **Available in alpha** · [On-device transaction preview](docs/agents.md#solana-transaction-preview) reads unsigned legacy and v0 transactions with static accounts.
7. **Available in alpha** · [Transaction simulation](docs/agents.md#solana-transaction-simulation) estimates fees and balance changes with separate approval for each simulation.
8. **Available in alpha** · [Solana DeFi intelligence](docs/agents.md#solana-defi-intelligence) resolves v0 lookup tables with consent and compares supported Jupiter swap instructions, pasted quotes and simulated outcomes. Next, extend coverage for unsupported venues using finalized public examples.
9. **Available in alpha** · [Live Jupiter quotes](docs/agents.md#live-jupiter-quotes) for wSOL and USDC, plus an opt-in mainnet validation script. Next, measure how often public RPCs return complete transaction details.
10. **Hosting pilot** · Evaluate an isolated HatchAI runtime for new Solana agents. Verify resource limits, per-agent storage, permissions, recovery and rollback before offering migration. Existing hosted agents stay on their current runtimes.

## Modular core

HatchAI is in alpha. The [agent wizard](docs/agents.md) already creates separate agents. [Workspace backups](docs/server.md#back-up-and-restore) cover the default profile and wizard agents. [Agent connections](docs/agents.md#connect-one-agent) let the host offer different accounts to each agent. The [Personal Assistant pack](docs/agents.md#personal-assistant-pack) supports separate Calendar, Mail and Daily briefing modules. The issues below include delivered work and open proposals. Follow each issue for its current status and linked pull requests.

[Good first issues](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) · [Ready to start](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22ready%20to%20start%22) · [Design discussions](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22design%20first%22) · [All open issues](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen)

## Core priorities

| Outcome | Work to review |
|---|---|
| Recover the workspace | [Workspace backup and restore #18](https://github.com/HatcherLabs/HatchAI/issues/18) and [independent recovery drill #22](https://github.com/HatcherLabs/HatchAI/issues/22) |
| Keep long conversations usable | [Model context budgets #19](https://github.com/HatcherLabs/HatchAI/issues/19) |
| Give each assistant its own connections | [Gmail, Calendar, MCP and notification grants #20](https://github.com/HatcherLabs/HatchAI/issues/20) |
| Draft a reply without inventing a commitment | [Grounded suggestions #21](https://github.com/HatcherLabs/HatchAI/issues/21) and [bilingual evaluations #24](https://github.com/HatcherLabs/HatchAI/issues/24) |

The first step for each design is a small example and a test. Contributors can work on independent fixtures while maintainers coordinate changes to storage, permissions and release artifacts.

## Reliability and scale

| Area | Work to review |
|---|---|
| Memory | [Older decisions #25](https://github.com/HatcherLabs/HatchAI/issues/25), [indexed lookup #26](https://github.com/HatcherLabs/HatchAI/issues/26) and [incremental sync #27](https://github.com/HatcherLabs/HatchAI/issues/27) |
| Agent lifecycle | [Archive and reopen agents #31](https://github.com/HatcherLabs/HatchAI/issues/31) and [endurance tests #28](https://github.com/HatcherLabs/HatchAI/issues/28) |
| Notifications | [Explain daily limits #23](https://github.com/HatcherLabs/HatchAI/issues/23) and [Android background tests #29](https://github.com/HatcherLabs/HatchAI/issues/29) |
| Integrations | [MCP compatibility matrix #30](https://github.com/HatcherLabs/HatchAI/issues/30) |
| Distribution | [Show client and server versions #32](https://github.com/HatcherLabs/HatchAI/issues/32) and [signed builds and notices #33](https://github.com/HatcherLabs/HatchAI/issues/33) |

## Longer-term proposals

These are open design questions. Scope and order can change as we test the core.

- [Media Creator pack #36](https://github.com/HatcherLabs/HatchAI/issues/36) for reviewed generation from a saved brief.
- [Model routing #37](https://github.com/HatcherLabs/HatchAI/issues/37) and [an optional hosted provider adapter #41](https://github.com/HatcherLabs/HatchAI/issues/41) with explicit usage limits.
- [Community module manifests #38](https://github.com/HatcherLabs/HatchAI/issues/38) and [owner-approved sharing between agents #39](https://github.com/HatcherLabs/HatchAI/issues/39). See the [sharing design](docs/sharing.md).
- [Offline Android drafts #40](https://github.com/HatcherLabs/HatchAI/issues/40) with conflict handling on reconnect.

## Get involved

Try the [offline demo](https://github.com/HatcherLabs/HatchAI/issues/8), pick an [open starter task](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) or [review a pull request](https://github.com/HatcherLabs/HatchAI/pulls). Check for existing work and comment with the part you plan to tackle. The [contributing guide](CONTRIBUTING.md) explains how maintainers review, test and integrate changes.
