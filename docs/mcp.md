# Universal MCP

HatchAI is a native MCP client. The host owns the connector registry. Paired owners can discover tools, approve individual read contracts, inspect arguments, run a tool and optionally ask a local model about its result. The phone and connected Windows application share one profile. Each invocation is manual. Ordinary chat, memory, plans and proactive feeds have no access to the registry.

## Try it locally

The included [Hatch Time](../server/time.mjs) server runs as a short-lived local process. Set `HATCH_MCP_TIME=1` in the environment of the [Personal Server](server.md) or [mobile host](mobile.md) before starting it. No permissions are granted by this switch. No additional port or cloud account is needed.

1. Choose **+ → MCP tools**, open **Connections → MCP tools** or send `/mcp` as a separate message.
2. Open **Hatch Time → Discover tools**. Inspect `time_now` and its schema. Use **Allow read access** and confirm the account. This allows manual requests from all paired owner devices.
3. Enter `Europe/Bucharest` in the zone field. Leave the model question empty for a direct result. **Review request** shows the destination and arguments. Only **Run tool** sends them.
4. To analyze the result, enter a question before review. Only the result and that question go to the selected loopback model. No chat history, tokens, memory or tools are added. Treat results as untrusted. A local proxy may relay data, so check the provider. There is no automatic follow-up call.
5. Use **Revoke permission** on a tool or revoke all permissions for that connector. The latter also works during an outage. A result already copied or received by a provider cannot be recalled.

## Add a connector

Edit the private JSON file selected by `HATCH_SERVER_CONFIG` or `HATCH_MOBILE_CONFIG`. Keep your existing models, routes and sources. Add an `mcp` array alongside them and restart the host while idle. Each entry needs a unique stable ID, display name and account label. Use separate IDs for separate accounts. Example with two independent connectors:

~~~json
{
  "mcp": [
    {
      "id": "projects",
      "name": "Project search",
      "account": "Work",
      "url": "https://mcp.example.org/mcp",
      "keyEnv": "HATCH_MCP_PROJECTS_KEY"
    },
    {
      "id": "calendar-math",
      "name": "Calendar math",
      "account": "Local",
      "command": "/usr/bin/node",
      "args": ["/absolute/path/to/HatchAI/server/time.mjs"]
    }
  ]
}
~~~

- Replace the placeholders with trusted host paths or a real service. For HTTP set the bearer token through a dedicated host environment variable beginning with `HATCH_MCP_`. Omit `keyEnv` for unauthenticated connectors. Inline keys are rejected. The registry does not implement interactive OAuth or refresh tokens.
- [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) supports JSON and SSE replies, pagination and session cleanup. Use HTTPS or loopback HTTP. Redirects, credentials in URLs, query strings and fragments are rejected. A fresh session initializes with protocol 2025-06-18 and also accepts 2025-03-26 and 2025-11-25.
- For stdio, supply an absolute executable and an array of fixed arguments. Use absolute paths to scripts and data. There is no shell or inherited provider environment. Windows retains SystemRoot. The executable runs with the host's OS privileges and is **not sandboxed**. Only configure trusted, locally installed programs. Discovery starts the process. Do not put credentials in command arguments.
- Each [tool](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) needs `readOnlyHint: true`, no positive destructive hint, supported schemas and explicit permission. Server annotations are vendor claims. Review the provider independently and prefer read-only accounts. Writes, prompts, arbitrary resource reads, server-initiated requests and executable installation are outside this client.
- The broker inspects up to 256 tools across 16 pages. Schemas must describe an object at the root. Supported types are nested objects with named properties, arrays with a single item schema, strings, numbers, integers, booleans and null. Supported constraints include required properties, primitive enums, length, item count and numeric bounds. Input keys must be declared. Use JSON for nested values. Unsupported keywords, including patterns, references and unions, block a tool. Declared output schemas require matching structured results. Other results may use text. Rich media is not rendered.
- The host validates the arguments and rediscovers the current contract in the same session before calling it. Observed changes to tool identity, description, annotations, inputs or outputs and removal invalidate grants. Changes to the configured endpoint, credentials or account also require review. Refresh discovery after an outage. There is no automatic replay.
- Discovery and tool execution share a 15-second deadline. Optional local analysis has an overall limit of 105 seconds including the connector. Individual arguments and results are bounded to 16,000 characters in aggregate per direction. Revocation and pause stop pending operations. Remote processing may already have started. Results are transient. SQLite stores connector and tool names, permission revisions and fingerprints. Server backups exclude these permissions. Each profile is independent.

## CLI and embedding

Set `HATCH_MCP_CONFIG` to a private JSON file with the same `mcp` array. Use a separate CLI home from the running Personal Server. The following example uses the stdio entry above. Supply a JSON file such as `{"zone":"Europe/Bucharest"}` and replace each review value with the one returned by the previous step.

~~~sh
npm start -- mcp list
npm start -- mcp discover calendar-math
npm start -- mcp allow calendar-math time_now REVIEW
npm start -- mcp call calendar-math time_now NEW_REVIEW args.json
npm start -- mcp deny calendar-math time_now NEW_REVIEW
npm start -- mcp revoke calendar-math
~~~

For embedding use `HatchEngine.mcp`. Register trusted connectors at startup. See [the tests](../test/mcp.test.ts) for registration, review, invocation, cancellation and reconnection. Run `node --test test/mcp.test.ts` offline to exercise the loopback fixtures and real local subprocess.

## Offline compatibility matrix

Run `npm run test:mcp` from the repository root. The test starts one local peer per transport using the same synthetic tool definitions. Each row emits a JSON diagnostic with the observed counts after the assertions pass. The ordinary suite includes this matrix. It needs no SDK, hosted service, account or model.

| Transport | Catalog | Approval | Valid read | Abort during read | Changed schema |
| --- | --- | --- | --- | --- | --- |
| Local stdio | 6 tools | Required | 1 result | MCP stopped | New review |
| Loopback HTTP JSON | 6 tools | Required | 1 result | MCP stopped | New review |
| Loopback HTTP SSE | 6 tools | Required | 1 result | MCP stopped | New review |

Each row counts two dispatches. One returned a result and one was deliberately held for cancellation. No other request reached the tool. Cancellation cannot undo work already performed by a peer. Widening the array limit changes the reviewed contract and drops the grant before another invocation.

| Example | Expected result |
| --- | --- |
| Nested object with a required enum and a bounded integer array, `{"filter":{"scope":"day"},"ids":[1,2]}` | Succeeds after approval |
| Missing field, unknown enum, out-of-range integer, too many items or an undeclared key | MCP permission or arguments invalid |
| Object union, pattern, reference or array at the root | Blocked as schema, MCP review required |
| Missing read-only hint | Blocked as write, MCP review required |

[The fixture](../test/mcp-peer.ts) and [the runner](../test/mcp-matrix.test.ts) exercise the real client. The peer negotiates protocol 2025-06-18. These checks cover the listed shapes and transports only.

### Optional SDK comparison

Keep external SDK experiments outside the default suite. In a separate temporary project pin a specific server SDK version, lock its dependencies and register the same six synthetic tools using the fixture contracts. Bind only to loopback or use a local stdio process. In a disposable checkout, point the matrix transport factory at that peer and provide the same ready, hold and changed modes and dispatch counter. Run the same assertions. Record the SDK name and exact version, Node version, OS, protocol, transport, generated schema and any differences in behavior. Report unsupported translations explicitly. No third-party SDK version is certified by the offline results.
