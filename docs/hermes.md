# Test the Hermes gateway locally

The optional [integration test](../test/hermes_gateway.py) starts the upstream Hermes API server and agent runtime on loopback. A local HTTP fixture stands in for the language model. Hatch sends a batch of synthetic issues over HTTP through the same CLI and adapter you use with a configured gateway.

## Reproduce the test

From the HatchAI checkout, use Node.js 24.12+, Git and uv. Use a fresh sibling directory for Hermes. The initial download and dependency installation need network access. The test needs no account or model keys.

~~~sh
git clone --depth 1 --branch v1.1.2 https://github.com/NousResearch/hermes-agent.git ../hermes-hatch-test
git -C ../hermes-hatch-test rev-parse HEAD
uv sync --directory ../hermes-hatch-test --frozen --no-dev --python 3.14 --no-install-project
~~~

The tested Hermes revision is [d8778557](https://github.com/NousResearch/hermes-agent/commit/d8778557d325ba4ad5c7da02ec9717c7e7b72e66). Run the script with that checkout's Python environment.

**PowerShell**

~~~powershell
& ..\hermes-hatch-test\.venv\Scripts\python.exe -X utf8 test/hermes_gateway.py ../hermes-hatch-test
~~~

**POSIX shell**

~~~sh
../hermes-hatch-test/.venv/bin/python -X utf8 test/hermes_gateway.py ../hermes-hatch-test
~~~

## Expected result

- The model fixture receives the issue text and draft instructions in one request with zero tools.
- The test creates and activates revision 1 of a temporary Hermes responsibility. The first run returns `done`, the canned draft and links to issues 42 and 43.
- A second CLI process reopens the same journal and returns `duplicate`. The total stays at one model request.

Hermes uses a temporary profile, an ephemeral gateway key, disabled memory and an empty API server toolset. The test also sets `auxiliary.title_generation.enabled` to `false`. With title generation enabled we observed a second model request for a single draft. Measure actual provider calls when evaluating costs.

The test checks transport and replay behavior with this configuration. It cannot establish model quality, production isolation, cancellation at an external provider or credit accounting. Use synthetic data and a dedicated gateway. A client sending `tool_choice: "none"` cannot enforce the server's tool policy.
