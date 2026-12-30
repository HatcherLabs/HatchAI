# Modular agents

Choose a template when creating an agent. The template supplies a starting set of optional modules. Chat, memory, reviewed custom skills and the local journal are always available. Each agent has its own identity, history, notes, approvals, tasks and connector grants.

## Create and switch agents

Open **My agents** in the Windows sidebar or the Android menu. Use the default Personal Server for cross-device access. Windows 0.5.0 also offers this menu offline with a configured model. Local Windows agents stay in that Windows profile. The single-session mobile preview and dedicated named servers keep their single profile.

1. Choose **Create agent** and pick a specialty. Custom starts with the core features.
2. Enter a unique name of up to 40 characters and select a configured model. Adjust modules as needed. Task execution selects Native tools automatically.
3. Check **Review agent**, then choose **Create agent**. Messages will use the selected model and endpoint. If that model becomes unavailable, restore its configuration on the host. HatchAI does not silently substitute another provider.
4. Open **My agents** to switch back. Finish or stop generation first. Save unsent text or attachments before confirming a switch. Each window selects its own agent.

The original Personal Assistant keeps its connected accounts, notifications, permissions and history. New agents start empty. The Personal briefing and MCP modules do not copy Gmail, Calendar, server tools or account grants. The wizard supports up to 32 agents per home. CLI-created profiles stay outside this menu.

### Link another device

Pair both devices with the same default Personal Server first. **Pairing gives access to the default profile.** Only pair devices you trust with that profile.

On the device that already has the agent open, choose **My agents → Link this agent to another device**. On the second device, select **My agents → Enter an agent code**. Enter the code, choose **Link agent**, then open the agent. This grants access to the full agent, including its conversations and memory. Codes expire in five minutes. Each works once and a new code replaces the previous one.

Links belong to a device enrollment. After logout, expiry or revocation, pair again and request a new link. If no linked device remains, the host operator can find the ID with `node packages/cli/index.ts agent list --home PATH` using the server home. Run `node server/start.mjs agent-code ID` with that same `HATCH_SERVER_HOME` and no `HATCH_AGENT`. Share the temporary code privately. Revoking a device blocks access to all its agents and invalidates codes it issued.

## Try two agents offline

Use Node.js 24.12 or later from the repository root. No account or model is needed for these steps.

~~~sh
node packages/cli/index.ts agent templates
node packages/cli/index.ts agent create nova media
node packages/cli/index.ts agent create atlas crypto.solana
node packages/cli/index.ts agent list
node packages/cli/index.ts skills list --agent nova
node packages/cli/index.ts skills list --agent atlas
~~~

Nova can draft a storyboard. Atlas can review supplied Solana records. Both include Search memory. The two skill lists should differ even when the agents share a parent directory.

| Template | Starting modules | What to try |
| --- | --- | --- |
| `personal` | personal, tasks, tools | Prioritize selected messages and plan work |
| `crypto.solana` | solana, tools | Compare reported token transfers and fees in saved notes |
| `media` | media | Turn a saved creative brief into a shot list |
| `developer` | developer, issues, tasks, tools | Prepare a test plan or triage a local issue file |
| `custom` | None | Add only the modules you need |

The three specialist skills use selected notes, a local model and an explicit review. They do not connect to wallets, sign transactions, generate media or run code. Never enter private keys or seed phrases. A template grants no account access.

## Change a profile

~~~sh
node packages/cli/index.ts module list
node packages/cli/index.ts agent show nova
node packages/cli/index.ts module enable nova tasks 1
node packages/cli/index.ts module disable nova tasks 2
node packages/cli/index.ts module disable nova tools 3
~~~

Use the current revision printed by `agent show`. Enabling tasks adds its tools dependency. Disabling a dependency requires removing its dependents first. Removing tasks leaves tools available until explicitly disabled. No module is fetched or installed from the internet.

Stop the named runtime before changing modules. One runtime can hold a named profile at a time. Different agents can run simultaneously. On disable, tasks and responsibilities pause, tool approvals and policies are revoked, and corresponding connector permissions or feeds are turned off. Disabling a specialty removes its instructions and skill. Existing notes and chat history are retained. Start a new thread to exclude previous conversation context.

## Storage and models

Use `--home PATH` for the parent directory (default `.hatch`). Named profiles live under `agents/ID`. Use lowercase identifiers such as `studio-2`. Omitting `--agent` selects the original journal in the parent directory. There is no global switch. An unknown ID fails without creating a fallback profile.

The CLI uses the model environment for the current invocation. To run a skill, follow the [review flow](skills.md) with `--agent nova` on each command and the skill ID `storyboard`. Other specialist IDs are `solana-activity` and `test-plan`. MCP requires enabling the module and supplying a private `config.json` in the agent directory with [connector definitions](mcp.md). Named agents ignore the default MCP configuration.

## Connect a named agent to Windows or Android

A dedicated named server serves one profile per process. For Nova from the CLI example, place this example in `.hatch/agents/nova/config.json`, replacing the model and URL with your own local endpoint.

~~~json
{"models":[{"model":"your-model","baseURL":"http://127.0.0.1:8080/v1"}]}
~~~

~~~powershell
$env:HATCH_SERVER_HOME = (Resolve-Path .hatch).Path
$env:HATCH_AGENT = "nova"
$env:HATCH_SERVER_PORT = "58217"
node server/start.mjs
~~~

Use the same home and agent environment when running `node server/start.mjs pair Studio` in another shell. Connect to the matching origin following [server setup](server.md). Check **Settings → Agent profile**. The welcome screen and menus follow active modules. Use the host CLI for subsequent module changes. A device cannot select an unrelated agent by changing a request parameter.

For a second instance use a distinct port, private origin and device enrollment. Keep Google grants in the corresponding agent directory as `google-grant.json` and model credentials in the host environment referenced by `keyEnv`. Named servers ignore the default model, account and connector settings. An MCP feed requires both personal and MCP. Enabling a module still requires the appropriate source or tool approvals.

The existing default server continues to use its original profile and settings. Profile isolation is an application boundary for one owner. Use separate OS accounts and directories for mutually untrusted operators. Secure each profile directory, including its configuration and lock files.

## Backup and recovery

The default journal backup excludes wizard agents. Protect each agent directory separately. The private file `agent-directory.sqlite` in the parent directory maps wizard names, model choices, journal identities and device links. Keep it separate from portable journal exports. A restored journal alone does not recreate a wizard entry or grant device access.

The agent manifest travels with the journal. [Backup and restore checks](reliability.md) preserve it and pause the recovered agent. Use a separate backup root for each profile. The default server timer covers its own journal only. When using the vault CLI for a named profile, set its `HATCH_SERVER_HOME` to the actual profile directory containing the journal. Pairing data, model credentials and provider configuration are separate. Reconnect trusted devices and review permissions before resuming.
