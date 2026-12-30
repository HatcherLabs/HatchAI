# Execution resilience

Run `npm run demo:resilience` from the repository root with Node.js 24.12 or newer. It uses synthetic HTTP responses and an in-memory SQLite journal. The executor loses its confirmation and ignores cancellation. The same issue arrives again.

~~~text
Read recovered after 503 · attempts = 2
Outcome unknown · executor calls = 1
Automatic replay blocked
~~~

## What happens under load

A host shares four read slots between briefing sources and interactive MCP sessions. At most three background reads run at once. Interactive requests go first when a slot opens. The waiting list holds up to 64 requests. A second poll skips sources that are still reading.

| Operation | Time limit and recovery |
| --- | --- |
| Briefing | The round allows 22 seconds including queue time. A network read has a 20 second cap. Interactive Gmail sign-in on desktop has a separate 205 second window including the read. |
| MCP request from the user | The session has 15 seconds including queue time and discovery. Optional model analysis has a 105 second overall limit including the session. |
| Reply suggestion | A 60 second limit applies. Starting a chat interrupts automatic suggestions. An explicit draft shares the foreground model with other devices. |
| Issue triage | Each executor step has up to 120 seconds. An interruption leaves an uncertain claim for manual review. |

## Which requests can repeat?

A Gmail or Calendar GET or an HTTP MCP `tools/list` can retry once per logical read across all pages. Eligible responses are HTTP 408, 429, 500, 502, 503 and 504 or selected temporary connection failures. The wait is at least 150 ms. A longer `Retry-After` must fit in the remaining budget. Cancellation stops the wait. The source or catalog shows a recovery note after a successful retry.

Initialization, tool invocation, model requests and writes never enter this retry path. A read-only annotation cannot opt a tool into automatic retries. If a provider ignores cancellation, HatchAI stops waiting locally and discards late results. The remote operation may still finish. Check the actual outcome before [resolving a claim](../README.md#batch-recovery).

Try `node --test test/resilience.test.ts` for the queue, cancellation and simulated failure cases.
