# Build Hatch with us

## Start a fork

Fork [HatcherLabs/HatchAI](https://github.com/HatcherLabs/HatchAI), clone your fork and run `npm run demo:memory` with Node.js 24.12 or later. No private services or gateway are required. To run the compiler, install the locked development dependencies with `npm ci --ignore-scripts`.

The [Apache License 2.0](LICENSE) permits forks, modifications and redistribution, including commercial use. When redistributing, include the license, mark changed files and retain the applicable notices as described in section 4. Use your own branding for an independent release. The package's `private` flag prevents accidental npm publication.

## Contribute upstream

We welcome first-time contributors. Start with a synthetic issue batch, the behavior you expect and an example where Hatch should stay quiet. Run the demos in the README and use npm test, npm run check and npm run build before submitting a change.

## Starter ideas

- Add fixtures covering multilingual titles and whitespace normalization.
- Write a clean-machine quickstart for Windows PowerShell.
- Add an inspect view that explains a skipped event without exposing issue text.
- Propose a versioned import format with tests for damaged snapshots.

Keep tests independent of paid services. Include a regression test for behavior changes and explain what happens on interruption. For changes to permissions, memory, costs or the executor contract, discuss the design first. Use synthetic data only. Document licenses and provenance for adapted work. Contributions are accepted under Apache-2.0.
