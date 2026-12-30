# Build HatchAI with us

## Start a fork

Fork [HatcherLabs/HatchAI](https://github.com/HatcherLabs/HatchAI), clone your fork and run `npm run demo:memory` with Node.js 24.12 or later. All demos and tests run offline. To run the compiler, install the locked development dependencies with `npm ci --ignore-scripts`.

The [Apache License 2.0](LICENSE) permits forks, modifications and redistribution, including commercial use. When redistributing, include the license, mark changed files and retain the applicable notices as described in section 4. Use your own branding for an independent release. The package's `private` flag prevents accidental npm publication.

## Contribute upstream

We welcome first-time contributors. Start with a synthetic issue batch, the behavior you expect and an example where Hatch should stay quiet. Run the demos in the README and use npm test, npm run check and npm run build before submitting a change.

## Pick a first contribution

- **Test recovery** with `npm run demo:resilience`. Compare the output with [the expected result](docs/resilience.md). A small synthetic example that breaks an assumption is useful even without a patch.
- **Write docs or tests** by picking an [open good first issue](https://github.com/HatcherLabs/HatchAI/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22). Check for an existing pull request and comment with the case you plan to cover.
- **Submit a focused pull request** from a branch on your fork. Link the issue, describe the observed behavior and list the commands you ran. For recovery changes, run `node --test test/resilience.test.ts` before the full suite.

Share only synthetic examples. Leave prompts, account data, keys, personal paths and journal files out of public reports. Follow [SECURITY.md](SECURITY.md) for private reports.

Keep tests independent of paid services. Include a regression test for behavior changes and explain what happens on interruption. For changes to permissions, memory, costs or the executor contract, discuss the design first. Use synthetic data only. Document licenses and provenance for adapted work. Contributions are accepted under Apache-2.0.
