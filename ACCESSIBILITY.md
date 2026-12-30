# Accessibility in Hatch

Hatch runs in a terminal, a [Windows desktop app](docs/desktop.md) and an [Android client](docs/mobile.md). The mobile interface includes labelled controls, resizable message input, light and dark themes and a Back action for sheets. The desktop app offers keyboard navigation, light and dark themes, reduced motion and labelled dialogs. Ctrl+N starts a chat, Ctrl+K opens search and Escape closes a dialog or stops generation. Try `npm run demo:memory` with Node.js 24.12 or later to explore the workflow offline. Streaming answers and long journal records can be hard to follow with speech output. When reporting a barrier, identify the command and whether it occurred during streaming or after the final response.

## Report a barrier

[Open an accessibility report](https://github.com/HatcherLabs/HatchAI/issues/new?template=bug_report.md) or email [contact@hatcher.host](mailto:contact@hatcher.host) with the repository name. Describe what you wanted to accomplish, where you got stuck and what would have helped. Mention assistive technology if relevant. Text alone is enough. Please omit private data.

We welcome fixes that include a reproducible check. We have not verified formal conformance across all supported environments.
