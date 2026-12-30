# Build HatchAI with us

You can help by reproducing a bug, writing a test, improving a guide, reviewing a pull request or implementing one part of the [roadmap](ROADMAP.md). The [offline demo](https://github.com/HatcherLabs/HatchAI/issues/8) is a good way to get started without an account or a model.

## Pick work

| Label | How to contribute |
|---|---|
| [good first issue](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) | A small, self-contained change with local verification steps. |
| [ready to start](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22ready%20to%20start%22) | Check the issue and [open PRs](https://github.com/HatcherLabs/HatchAI/pulls), then leave a comment describing what you will cover. |
| [design first](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22design%20first%22) | Propose a use case, trade-offs and the smallest testable change. Agree on the approach with maintainers before implementing it. |
| [maintainer led](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22maintainer%20led%22) | Maintainers coordinate integration. Test cases, reviews and documentation are welcome. |

Maintainers use the same list. If someone is already working on a change, offer to test it on a different platform or take a separate part. If you need to step away, leave a note so someone else can continue.

## Start a fork

Fork [HatcherLabs/HatchAI](https://github.com/HatcherLabs/HatchAI), clone your fork and create a branch from the latest upstream `main`. Use Node.js 24.12 or later and npm. The core suite uses temporary data and local test servers. Install OpenSSL on your PATH for tests that create disposable certificates.

~~~sh
npm run demo:resilience
npm ci --ignore-scripts
npm run check
npm test
npm run build
~~~

For a documentation-only change, verify the links and run the examples you changed. For behavior changes, add a regression test, run the focused checks below as appropriate, then run the core suite above. Use isolated profiles and synthetic fixtures. Avoid tests that require paid services or a real inbox.

| Area | Focused checks |
|---|---|
| Agents and modules | `node --test test/agents.test.ts test/wizard.test.ts` |
| Memory and conversations | `node --test test/memory.test.ts test/intelligence.test.ts test/chat.test.ts` |
| Recovery and backups | `node --test test/resilience.test.ts test/reliability.test.ts test/vault.test.ts` |
| Briefings and MCP | `node --test test/proactive.test.ts test/mcp.test.ts` and `node server/start.mjs evaluate` |
| Client changes | Follow the setup for [Windows](docs/desktop.md), [Android and mobile web](docs/mobile.md) or [cross-device checks](docs/server.md). Identify the client you actually tested. |

## Submit a pull request

Open a focused PR from your branch to `HatcherLabs/HatchAI:main`. Use `Closes #123` if it completes the issue or `Refs #123` for a partial change. Explain the effect on existing profiles and list commands, results and any checks you skipped. For UI work, include synthetic screenshots or a short walkthrough and note keyboard or accessibility impacts.

Discuss changes to permissions, memory, costs and execution behavior before coding. Explain what happens on interruption or rollback. Include attribution and license details for adapted material. Keep private prompts, personal paths, credentials, real messages and journals out of public reports. Follow [SECURITY.md](SECURITY.md) for private reporting.

## How review works

1. Maintainers compare the change with the issue and check behavior, tests, compatibility and documentation. Other contributors can review the diff or report results from an isolated checkout.
2. Reviewers leave specific questions or requested changes on the PR. Keep follow-up commits on the same branch and update test results when behavior changes.
3. Maintainers run the relevant checks and merge changes that meet the agreed criteria. The project uses its own CI to verify published revisions on `main`. Include your local results even when GitHub shows no Actions run.

## License and forks

The [Apache License 2.0](LICENSE) permits forks, modifications and redistribution, including commercial use. When redistributing, include the license, mark changed files and retain the applicable notices as described in section 4. Use your own branding for an independent release. The package's `private` flag prevents accidental npm publication. Contributions are accepted under Apache-2.0.
