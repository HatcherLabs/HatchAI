# HatchAI roadmap

**Our next milestone is a second assistant you can trust with just your calendar.** Create it on Windows, link it to Android, choose its calendar and recover it on a fresh host. Your other assistant keeps its own inbox, history and permissions.

HatchAI is in alpha. The [agent wizard](docs/agents.md) already creates separate agents. [Workspace backups](docs/server.md#back-up-and-restore) cover the default profile and wizard agents. [Agent connections](docs/agents.md#connect-one-agent) let the host offer different accounts to each agent. The issues below track the work that remains. Follow each issue for its current status and linked pull requests.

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

- [Personal Assistant pack #34](https://github.com/HatcherLabs/HatchAI/issues/34) with independently selectable mail, calendar and briefing modules.
- [Solana Analyst pack #35](https://github.com/HatcherLabs/HatchAI/issues/35) for opt-in, read-only public data.
- [Media Creator pack #36](https://github.com/HatcherLabs/HatchAI/issues/36) for reviewed generation from a saved brief.
- [Model routing #37](https://github.com/HatcherLabs/HatchAI/issues/37) and [an optional hosted provider adapter #41](https://github.com/HatcherLabs/HatchAI/issues/41) with explicit usage limits.
- [Community module manifests #38](https://github.com/HatcherLabs/HatchAI/issues/38) and [owner-approved sharing between agents #39](https://github.com/HatcherLabs/HatchAI/issues/39). See the [sharing design](docs/sharing.md).
- [Offline Android drafts #40](https://github.com/HatcherLabs/HatchAI/issues/40) with conflict handling on reconnect.

## Get involved

Try the [offline demo](https://github.com/HatcherLabs/HatchAI/issues/8), pick an [open starter task](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) or [review a pull request](https://github.com/HatcherLabs/HatchAI/pulls). Check for existing work and comment with the part you plan to tackle. The [contributing guide](CONTRIBUTING.md) explains how maintainers review, test and integrate changes.
