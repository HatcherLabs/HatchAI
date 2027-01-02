# Modular agents

Choose a template when creating an agent. The template supplies a starting set of optional modules. Chat, memory, reviewed custom skills and the local journal are always available. Each agent has its own identity, history, notes, approvals, tasks and connector grants.

## Create and switch agents

Open **My agents** in the Windows sidebar or the Android menu. Use the default Personal Server for cross-device access. Windows 0.5.0 also offers this menu offline with a configured model. Local Windows agents stay in that Windows profile. The single-session mobile preview and dedicated named servers keep their single profile.

1. Choose **Create agent** and pick a specialty. Custom starts with the core features.
2. Enter a unique name of up to 40 characters and select a configured model. Adjust modules as needed. Task execution selects Native tools automatically.
3. Check **Review agent**, then choose **Create agent**. Messages will use the selected model and endpoint. If that model becomes unavailable, restore its configuration on the host. HatchAI does not silently substitute another provider.
4. Open **My agents** to switch back. Finish or stop generation first. Chat drafts stay in the window per agent. Save attachments before switching. Each window selects its own agent.

The original Personal Assistant keeps its connected accounts, notifications, permissions and history. New agents start empty. Modules do not copy Gmail, Calendar, server tools or account grants. The wizard supports up to 32 agents per home. CLI-created profiles stay outside this menu.

### Solana Operator

Create a **Solana Operator** in **My agents** or enable **Solana research** on a named agent. The existing `crypto.solana` template ID and saved notes still work. Open **Workspace → Solana treasury → Open SOL watchlist** in the local Windows app or on a linked device. The host must include this module. Android loads it from the Personal Server.

1. Choose **Try offline example** for simulated treasury, rewards and operations accounts. The host uses no Solana RPC or model. The same example runs in a checkout with `npm run demo:solana`.
2. Choose **Add account**, enter a short label and a public mainnet address, then select **Save account**. Use public keys only. Never enter private keys or seed phrases. Saving up to five accounts makes no RPC request.
3. Choose **Review refresh**. For a single check, choose **Refresh once** to send all listed addresses together to `api.mainnet.solana.com`. The provider can associate the addresses with each other and the host IP. Any linked device with agent access can request a check. A changed list requires a fresh review.
4. **Remove** deletes that entry and its readings from the active journal. Removing the module clears the list. Older backups can still contain these records. Restoring a journal never starts a network check.

The host uses [getMultipleAccounts](https://solana.com/developers/docs/rpc/http/getmultipleaccounts) with finalized commitment and an empty data slice. The [shared mainnet endpoint](https://solana.com/developers/docs/references/clusters) can rate-limit reads. Labels and previous readings are excluded from requests. Linked devices see the same saved data. The separate activity skill uses only the notes you select. Wallet readings are never added to model context automatically.

Readings show the native SOL held at each address including any rent reserve. A reading does not establish spendable funds, ownership, token balances or the reason for a change. The timestamp is the host observation time. The slot is the RPC context. Changes compare consecutive successful readings to one lamport. After five minutes or a failed check, prior readings are marked stale. Missing accounts and unavailable providers never imply zero. There is no signing, trading or wallet connection. Scheduled reads require separate consent.

#### Proactive treasury monitoring

1. From **SOL watchlist**, choose **Set up monitoring**. Enter a positive minimum in SOL per account, with up to nine decimal places. Leave a field blank for reports only. Set the report time and quiet hours in UTC. Equal quiet times allow notifications all day.
2. **Review schedule** lists the exact public addresses and RPC provider. **Start monitoring** approves an immediate read followed by a check about every five minutes while the host is running. The provider can associate these addresses with the host IP. No model or signing key is involved. Linked devices share one schedule per agent.
3. **Reload saved readings** updates the view from the host without an RPC request. **Daily treasury report** shows the first check at or after the selected time each UTC day, including unavailable accounts. It compares with the preceding report where both values are known. Only the latest report is retained. The host skips missed days and can be delayed by sleep, active work or network failures.
4. On Android with a linked Personal Server agent, open **Android alerts** and authorize notifications separately on each device. Android polls for a count on its own schedule, typically every 15 minutes or longer. The lock screen receives no addresses or balances. Quiet hours defer delivery. A low episode begins strictly below the minimum and ends on a successful reading at or above it. Outages do not reset it. A device can claim each active low episode once and the current UTC day's report once. Stale lows, recovered episodes and superseded reports are suppressed. Background notifications are best effort.
5. The local Windows app must stay open for local checks. A Personal Server continues with clients closed. Checks resume on host restart. Pausing an agent or archiving it suspends checks and delivery. **Stop monitoring** clears the schedule, report, thresholds and treasury subscriptions for the agent, preserving saved accounts and their latest readings. Stop before editing the watchlist. Removing the Solana module clears the list too. Restored backups require fresh consent.

#### Solana transaction intelligence

Choose **Try offline example → Sample activity** to inspect a simulated payment and deposit. For a saved address choose **Review activity → Check activity once**. This requests recent finalized transactions for that address only. The one-time result stays out of the journal. Checking balances alone never enables history.

For ongoing checks, use **Set up monitoring → Track transactions**. Optionally select one account per agent and set a positive threshold in SOL. Review the address and threshold before starting. An existing schedule remains balance-only until you stop it and approve a new one. **View tracked activity** reads saved results. Refreshing a tracked schedule also checks activity. Stopping clears tracked history along with the schedule. The host excludes this history from managed backups.

The host requests up to six finalized signatures via [getSignaturesForAddress](https://solana.com/developers/docs/rpc/http/getsignaturesforaddress) and inspects the latest five via [getTransaction](https://solana.com/developers/docs/rpc/http/gettransaction). The sixth signature helps detect gaps. The provider can associate the address, signatures and host IP. The agent stores up to 20 tracked results for linked devices. Busy accounts can have gaps. Missing details are retried while still in the latest five. Check the last successful scan time and each transaction's block time when available.

The host explains native SOL changes locally. A payment of 2 SOL with a 0.000005 SOL fee paid by the sender reduces that sender's balance by 2.000005 SOL. The threshold compares the absolute change excluding fees paid by the tracked address. Only a matching single System transfer names a counterparty. Other changes can involve rent, account closures or multiple instructions. A failed transaction can still cost a fee. The view does not reconstruct all flows, reconcile an entire interval, or cover token holdings.

The first successful scan is silent. New failures and changes at or above the threshold can trigger a count-only **Android alerts** notification per subscribed device. Quiet hours still apply. Alerts expire after 24 hours or when the result leaves saved history.

#### Solana transaction preview

Open **Open SOL watchlist → Preview transaction → Try sample transaction** on Windows or Android. The sample requests a 0.25 SOL transfer and a separate maximum token spending allowance. Compare the recipient and delegate. Expand **All accounts** to see signer and write permissions declared by the message.

To inspect your own transaction, paste a complete Base64 [serialized transaction](https://solana.com/developers/docs/core/transactions/transaction-structure) with empty, zero-filled signature slots and choose **Read instructions**. Never paste recovery words or private keys. The reader works without a saved address. Once the interface loads, decoding runs on the device. Preview keeps the transaction on your device unless you separately approve simulation. The system clipboard and keyboard are outside this control.

* The reader accepts legacy and [version 0](https://solana.com/developers/docs/core/transactions/versioned-transactions) messages, up to 1,232 bytes and 64 top-level instructions. It rejects signed and partially signed transactions and unsupported versions. Address table lookups require a separate review.
* It recognizes direct system SOL transfers and common single-authority SPL Token and Token-2022 instructions for transfers, delegate approval and revocation, basic authority changes and account closure. Checked amounts use the decimals declared in the instruction. Unchecked amounts stay in raw units. Token accounts may belong to a different wallet than expected.
* Unrecognized programs, extra accounts and unsupported instruction layouts leave an incomplete preview. Review every instruction and full address independently. The reader does not simulate execution or establish safety. It cannot verify current account state, network, token extensions, fees, inner calls or final balances.

Run `node --test test/transaction.mjs` to check the decoder offline.

#### Solana transaction simulation

Select **Try sample transaction → Sample simulation** for an offline illustration. The sample payer spends 0.25 SOL plus a 0.000005 SOL fee. The delegate permission deserves review even though the token balance did not change.

1. For a pasted transaction, choose **Review simulation**. Check the fee payer, account list and instructions in the preview first. You can go back without sending anything.
2. **Simulate once** shares the entire unsigned transaction with your HatchAI host and `api.mainnet.solana.com`. This public provider can associate the accounts and instructions with your host IP and may retain the request. HatchAI issues one [simulateTransaction](https://solana.com/developers/docs/rpc/http/simulatetransaction) request with finalized commitment, a replacement blockhash and signature verification disabled. The host checks the unsigned packet again. It does not sign, broadcast, contact a model, save the transaction or schedule retries.
3. Check the reported slot, estimated fee, compute units and account changes. SOL changes are net of fees and can include rent. Token amounts use raw units and decimals for each token account. The view excludes display multipliers and accrued interest. A missing side of a token comparison stays unavailable. Some nodes omit fees or balance arrays. A failed simulation shows the instruction number when available and suppresses projected changes.

A successful simulation cannot guarantee execution, signature validity or safety. Account permissions, token extensions and program effects can matter even when balances stay unchanged. Signed packets and malformed messages are rejected before contacting the provider. Run `node --test test/simulation.test.ts` with synthetic responses.

#### Solana DeFi intelligence

Open **Preview transaction → Try sample swap → Compare sample quote**. The offline example quotes 16 USDC for 0.1 wrapped SOL, with 0.50% slippage tolerance and 0.35% reported price impact. The indicative minimum is 15.92 USDC. A simulated output of 15.96 USDC would be 0.25% below the quoted output. Each percentage answers a different question.

* **Resolve once** lets the host retrieve up to eight v0 address lookup tables in one finalized [getMultipleAccounts](https://solana.com/developers/docs/rpc/http/getmultipleaccounts) read. The host sees table addresses and indexes. The provider sees table addresses and the host IP. The transaction stays on the client. The reader rejects missing, deactivating or recently extended tables at the extension slot, duplicate addresses and out-of-range indexes. It groups writable addresses before read-only ones. A separately approved simulation re-reads the tables and checks the address order before sending the unsigned transaction. Results from older slots or conflicting loaded addresses are discarded.
* **Jupiter swap** recognizes supported exact-input and exact-output V1 and V2 routes of the Jupiter v6 program, including shared-account layouts. It displays the declared amounts, platform fee, slippage tolerance and recognized route legs. See the [program interface](https://github.com/solana-foundation/surfpool/blob/main/crates/core/src/scenarios/protocols/jupiter/v6/idl.json). The reader handles selected venues and up to 32 steps. Unknown variants, token-ledger routes, attested instructions and extra trailing data remain unsupported. Only wrapped SOL and USDC have built-in display decimals. Other amounts stay in raw units. Indicative limits use whole units and may differ by rounding.
* **Review Jupiter quote** reads a pasted [Metis v1 quote](https://developers.jup.ag/docs/swap/v1/get-quote) locally. **Compare Jupiter quote** checks amounts, mints, swap mode, platform fee rate and tolerance against a decoded instruction. A V1 direct exact-input route omits the input mint, so comparison is partial. Price impact comes from the pasted `priceImpactPct` fraction. The quote can be stale or altered. Agreement on these fields does not authenticate the quote, pool accounts, final recipient or route. Pasting a quote makes no network request.
* **Simulate once** compares net token changes against the instruction for a single supported swap with matching account addresses, mints and fixed-side quantity. Multiple instructions, missing token records or ambiguous changes suppress that comparison. The transaction can still have other effects. No wallet is connected.

Run `node --test test/defi.test.ts` for offline address table, quote and swap checks.

#### Live Jupiter quotes

On an active Solana Operator, open **Solana treasury → Open SOL watchlist → Live Jupiter quote**. Enter a wSOL or USDC amount, choose **Review request** and confirm **Get quote once**. Switching direction resets the amount. No saved address is required.

The host sends the input and output mint addresses and exact input amount to [Jupiter Swap v2](https://developers.jup.ag/docs/swap/order-and-execute). Jupiter sees the host IP. There is no taker, wallet address, transaction, API key or automatic refresh. The client shows a timestamped estimate, quoted minimum, tolerance, platform fee and signed price impact when available. It cannot place orders. Prices can change immediately and network costs are excluded. The host rejects unexpected transactions, mismatched amounts and inconsistent thresholds. Wait a few seconds between requests. The public endpoint may rate-limit a shared IP.

For offline checks run `node --test test/live.test.ts`. To contact public providers explicitly, run `npm run validate:solana:live` from source. This separate check runs outside CI with an in-memory watchlist. It sends a [documented public account](https://solana.com/developers/docs/rpc/http/gettokenaccountsbyowner), public transaction identifiers, table addresses and a historical fee payer address to Solana mainnet RPC. It checks balances, token holdings, finalized activity, a supported route, an unsupported instruction and loaded addresses. Historical packets are inspected locally. Only a new unsigned memo goes to simulation. It also checks the wrapped SOL market via DEX Screener and both quote directions via Jupiter.

Public data can change. The script retries missing activity details once and reports coverage. It independently requires a verified fee and balance change on a fixed finalized transaction. Archive pruning, table closures, a depleted example account or provider limits can prevent validation.

#### Solana token intelligence

Open **Try offline example → Sample tokens** for simulated holdings. For a saved wallet, choose **Review tokens → Check tokens once**. This temporary view groups balances by owner, token program and mint. It lists each token account and marks frozen accounts. It uses raw quantities and mint decimals, without trusting display names or rounded UI amounts. Frozen balances are included. Display multipliers, accrued interest, confidential amounts and fiat prices are outside this view.

The host calls [getTokenAccountsByOwner](https://solana.com/developers/docs/rpc/http/gettokenaccountsbyowner) separately for SPL Token and Token-2022 at finalized commitment. Each program has its own slot. Requests are limited to 128 returned accounts and 256 KiB per program. An invalid, oversized, older or unavailable response leaves that program's last good snapshot marked unavailable. An empty successful response means no accounts were returned.

Choose **Review transfers → Inspect transfers once** for one token account. The host rechecks ownership, mint and program before requesting recent signatures for that account. It checks up to three successful transactions from the latest six signatures. A direct transfer requires a matching parsed token instruction and matching pre/post token balances for both accounts. The result shows the quantity debited or credited, the peer token account and any difference. It distinguishes moves between accounts of the same owner. Swaps, new or closed accounts, unparsed instructions and complex transactions may be absent.

For ongoing checks, select one owner in **Set up monitoring → Track token portfolio** and choose a whole percentage from 1 to 100. Existing schedules need to be stopped and reviewed again to add token access. The provider can associate the wallet, token accounts and transaction signatures with your host IP. Linked devices share the saved portfolio. No keys, signing or model calls are involved.

* Each program starts with a silent baseline. **View tracked tokens** shows the last readings and up to 20 changes. Checks run with the five-minute schedule and on manual refresh. A first positive balance appears without an alert. A change at or above the threshold from a previous positive balance is flagged. A previously funded mint that disappears is flagged as no longer listed.
* For up to two flagged mints per check, the host examines one changed token account per mint for direct transfers in the interval. These examples may only explain part of a change. Movements that cancel out between checks can be missed.
* Subscribed Android devices can claim each retained alert once within 24 hours, subject to quiet hours. Stop monitoring to clear token tracking and history. Managed restores require fresh consent.

#### Solana market and risk intelligence

Open **Try offline example → Sample market & risk** for simulated data. For a saved wallet, open a one-time token reading or **View tracked tokens → Review market & risk**. Native SOL is included. Select up to five positive token holdings, then **Review sources**. The host checks ownership again before requesting prices. New mints require a new selection.

* **Check market once** keeps the result in this view. The Solana RPC provider sees the wallet and mint queries. [DEX Screener](https://docs.dexscreener.com/api/reference) sees the host IP and the selected public mint addresses together with wrapped SOL. HatchAI sends it no wallet field, quantities or labels. Both services may be able to associate requests. No signing or model calls are involved.
* **Enable market checks** requires ongoing token tracking. Linked devices share the latest reading and up to 20 changes. Checks run on refresh and roughly every five minutes. The first valid reading for each metric sets a silent baseline. Missing metrics keep their last valid comparison point. **Stop market checks** clears the market history and leaves token monitoring running.
* A whole percentage from 1 to 100 sets the threshold for price moves in either direction and liquidity drops in the same pool. A change of reference pool triggers its own alert. Changes to [mint or freeze authority](https://solana.com/developers/docs/tokens/basics/set-authority) and increases of at least five percentage points in the top ten token accounts’ share also trigger alerts. Android subscribers receive a count subject to quiet hours and the 24-hour delivery window.

**Reading the estimate.** HatchAI uses the highest reported USD liquidity among returned Solana pools with the selected mint as base and USDC or wrapped SOL as quote. Wrapped SOL supplies the reference price for native SOL. The subtotal includes frozen holdings with usable prices. Missing prices and unsupported interest-bearing or scaled amounts are excluded. Check the coverage count. Quotes can be stale or manipulated and do not predict sale proceeds.

**Reading the indicators.** The host compares the [largest token accounts](https://solana.com/developers/docs/rpc/http/gettokenlargestaccounts) with mint supply at finalized slots up to 32 slots apart. Accounts can belong to pools or custodians, and several may share an owner. These signals cover only some token permissions and cannot establish that a token is safe.

Run `node --test test/solana.test.ts test/treasury.test.ts test/activity.test.ts test/tokens.test.ts test/market.test.ts` for offline fixtures. Run `node test/agent-smoke.mjs` with the desktop dependencies and Chromium for the two-device test.

### Personal Assistant pack

In **My agents → Create agent → Personal Assistant**, select the modules you need. For a minimal agenda, keep **Calendar** only. Uncheck Task execution before Native tools. Create another agent with just **Mail** to keep inbox access separate. Configure each account [on the host](#connect-one-agent), confirm the source in **Connections** and link each device separately. Standalone Windows can manage the modules. Account reads require a connected host.

- **Calendar** includes the agenda skill, upcoming events and reminders. **Mail** includes inbox prioritization and reviewed reply suggestions. Neither requires Daily briefing.
- **Daily briefing** adds a combined overview and planning skill. With no source modules, planning uses confirmed notes alone. Custom skills requiring an unavailable source stay hidden.
- A missing registration prompts host setup. A configured source starts off. A successful read with zero items and a failed read have different messages. Use **Settings** for host quiet hours. Android notifications require another opt-in per agent source and device. An enabled source does not automatically enable reply generation.
- **Workspace → Manage modules** changes a linked agent on every device. Removing a source module disables its reads and alerts. Adding it back requires a fresh opt-in. Turning off Daily briefing preserves the source choices.

Existing wizard and CLI profiles with the legacy `personal` module open as all three choices. Opening them does not rewrite the saved module list or grant new access. The next module edit stores the individual choices. CLI `module enable` and `module disable` still accept `personal` as a bundle. When removing a source module offline, older sources whose kind has never been recorded are disconnected conservatively. The original default assistant keeps its existing Personal briefing and grants. Restore preserves the module choices with sources off, no device links and the journal paused.

Run `node --test test/personal.test.ts` offline to exercise the two-agent setup, reminder timing, source removal, old journals and restore. With desktop dependencies and Chromium installed, `node test/agent-smoke.mjs` checks connected Windows and a touch viewport with synthetic accounts.

### Archive and reopen

Switch to another profile. In **My agents**, choose **Archive** beside an agent you manage and review the confirmation. The creating device manages the agent. Older catalogs use the first linked device. Regular links grant use only. The server operator can issue a recovery code. If the manager is missing or revoked, redeeming that operator code assigns management to the new device. Restored backups have no device grants.

Archive pauses access across linked clients and stops scheduled checks for that agent. Open clients learn of the change at their next sync. Pending link codes expire. The journal, approval states, pending tasks, selected model and device links remain in place. **Reopen** restores access for still-authorized devices and resumes configured checks. Review pending actions and their expiry before continuing. Nothing is replayed automatically. Finish in-flight requests first and refresh My agents after a conflicting change.

Idle wizard sessions close after ten minutes, checked once a minute. Hosts keep configured background providers available. Archived agents retain their names and slots in the 32-agent limit. The default profile cannot be archived. This is a client and runtime control. Anyone with direct access to the host files can still read them.

Permanent removal is outside this release. It would free the slot and require a verified recovery copy, separate confirmation, pending-action review and link revocation. Existing backups would still have their own retention periods.

### Link another device

Pair both devices with the same default Personal Server first. **Pairing gives access to the default profile.** Only pair devices you trust with that profile.

On the device that already has the agent open, choose **My agents → Link this agent to another device**. On the second device, select **My agents → Enter an agent code**. Enter the code, choose **Link agent**, then open the agent. This grants access to the full agent, including its conversations and memory. Codes expire in five minutes. Each works once and a new code replaces the previous one.

Links belong to a device enrollment. After logout, expiry or revocation, pair again and request a new link. If no linked device remains, the host operator can find the ID with `node packages/cli/index.ts agent list --home PATH` using the server home. Run `node server/start.mjs agent-code ID` with that same `HATCH_SERVER_HOME` and no `HATCH_AGENT`. Share the temporary code privately. Revoking a device blocks access to all its agents and invalidates codes it issued.

## Connect one agent

On a connected Windows or Android client, open **My agents**, switch to the new agent and choose **Connections**. The host operator registers accounts by agent ID. A linked device then enables each source. All devices linked to that agent can see the available account labels and manage access. Choosing a module grants no reads.

### Try a Calendar-only agent

1. Enable **Calendar**. Copy the agent ID shown under **Connections**, or use `node packages/cli/index.ts agent list --home PATH` on the host. Use the generated ID, even if you have two agents with similar names.
2. On a trusted computer, follow [Google setup](proactive.md#google-on-the-personal-server) for a Desktop OAuth client. For this agent, use the following command and approve only the requested permissions. Keep the output file private and transfer it securely to a path readable by the service user.

   ```sh
   node mobile/gmail/authorize.mjs alice@example.org /private/client.json /private/agenda.json calendar
   ```

   Calendar uses [read access to owned events](https://developers.google.com/workspace/calendar/api/auth) and checks the account's verified email through [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect). It reads upcoming events on the primary calendar. It requests no Gmail scope. For mail, run the command with a separate output file and the final argument `gmail`. A combined grant from the default profile fails the single-service scope check.
3. Add an `agents` object to the existing private file selected by `HATCH_SERVER_CONFIG`. Replace the IDs and paths. Keep your existing models and other host settings. This example registers Calendar for Agenda and Gmail plus one manual MCP connector for a different agent.

   ```json
   {
     "agents": {
       "agent-0123456789abcdef": {
         "calendarGrant": "/private/agenda.json"
       },
       "agent-fedcba9876543210": {
         "gmailGrant": "/private/inbox.json",
         "mcp": [
           {"id":"clock","name":"Clock","account":"Local","command":"/usr/bin/node","args":["/opt/hatchai/current/server/time.mjs"]}
         ]
       }
     }
   }
   ```

4. Restart the Personal Server. In Agenda, select **Connections → Google Calendar · Enable** and confirm the account. Check **Upcoming events** or **Daily briefing**. Gmail and manual tools belong to the other agent. Register both grants under one ID if that agent should offer both choices. Manual [MCP tools](mcp.md) need the MCP module, discovery and separate approval for each read. Periodic [MCP feeds](mobile.md#models-and-connections) use `sources` under the same ID and require MCP and the corresponding Mail or Calendar module.
5. On Android, opt in below an enabled source to receive count-only notifications on that device. The default profile's switch stays in Settings. Each agent ranks its own briefing and observes its own quiet hours. Tap the generic notification to choose a subscribed briefing when several agents are active. For Gmail, automatic suggestions require [separate consent](proactive.md#suggested-replies) and a loopback model. Linked devices share this preference.

### Stop access and upgrade

- **Stop** withdraws periodic reads on all linked devices for this agent. It discards cached items, prepared replies, source notifications and automatic draft consent. Previously saved messages and notes remain. Revoke individual MCP tools in **MCP tools**. Removing a module withdraws its grants. Adding it back requires new approvals.
- Host registrations persist separately. Configured agents resume enabled reads on restart before a device connects. To retire a connection, stop it first, remove the registration and restart the service. Remove private grant files and revoke provider consent when no other installation depends on it. A temporary outage or missing file does not erase consent.
- Existing installations keep the default account and its Android preferences. Existing wizard agents start with no registrations. Standalone Windows agents and dedicated CLI profiles keep their current setup. Restored workspaces require new links and approvals. Protect host configuration and grant files separately from journal backups.
- Run `node --test test/agent-connections.test.ts` with synthetic accounts. With desktop dependencies and Chromium installed, run `node test/agent-smoke.mjs` to test a connected Windows window and touch browser, including a simulated Android notification bridge. Run `node mobile/gmail/check.mjs` after installing the optional Google dependencies to test the OAuth callbacks and scope checks offline.

## Customize the workspace

On a connected Windows or Android client, open **Workspace** from the menu. Standalone Windows includes it from 0.6.0. Chat remains the starting screen. The dashboard uses the current agent’s data and enabled modules.

| Module | What you can do |
| --- | --- |
| Media planning | Open Storyboard studio, save a creative brief and select it for the storyboard skill |
| Solana research | Review the [SOL watchlist](#solana-operator) or compare public records from notes. Keep private keys and recovery phrases out of notes |
| Development review | Save a test case and use it to prepare a test plan |
| Mail | Review messages, prioritize them and prepare replies |
| Calendar | Review upcoming events and reminders and prepare an agenda |
| Daily briefing | Plan from confirmed notes and any enabled sources |
| Task execution and Native tools | Check the queue and review proposed actions |
| Issue triage | View responsibilities imported on the host |
| MCP | Review configured tools on a connected host |

Saving a form writes a note to this agent’s memory. Review the selected notes before running a skill. The dashboard does not render media, read a live blockchain or execute test code.

**Edit widgets** changes visibility on this device for the current agent. Hiding a specialty also removes its shortcut. You can still find the skill in Skills. Layout choices stay in local storage and do not change permissions.

**Manage modules** changes the capabilities of a wizard-created agent across its linked devices. Any device linked to that agent can review and apply changes. Finish active work first. The review shows additions, removals and any effects on pending work or grants. Changes are applied together. If another device changed the same profile, reopen Workspace to review the current configuration. Your notes, chat history and original template remain available.

The default assistant and dedicated CLI profiles allow widget customization. Their module configuration stays under host control. Enabling Mail, Calendar or MCP on a wizard agent does not give it the default profile’s connectors.

### Contribute an interface

The shared [workspace registry](../packages/ui/workspace.js) maps reviewed module IDs to dashboard summaries, screens and actions. Add a contribution alongside the engine module and wire new actions through the Windows and mobile clients. Read state from the active agent snapshot. Keep authorization in the host and never load scripts or markup from a profile. Check the disabled state, edits on two devices and the standalone app with `npm run test:server` and `npm --prefix desktop test`.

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
| `personal` | mail, calendar, briefing, tasks, tools | Prioritize selected messages and plan work |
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

Stop the named runtime before changing modules through the CLI. One runtime can hold a named profile at a time. Different agents can run simultaneously. On disable, tasks and responsibilities pause, tool approvals and policies are revoked, and corresponding connector permissions or feeds are turned off. Disabling a specialty removes its instructions and skill. Existing notes and chat history are retained. Start a new thread to exclude previous conversation context.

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

For a second instance use a distinct port, private origin and device enrollment. Keep Google grants in the corresponding agent directory as `google-grant.json` and model credentials in the host environment referenced by `keyEnv`. Named servers ignore the default model, account and connector settings. An MCP feed requires MCP and either Mail or Calendar. Use a matching single-service Google grant for a named server that only has one source module. Enabling a module still requires the appropriate source or tool approvals.

The existing default server continues to use its original profile and settings. Profile isolation is an application boundary for one owner. Use separate OS accounts and directories for mutually untrusted operators. Secure each profile directory, including its configuration and lock files.

## Backup and recovery

The [Personal Server backup](server.md#back-up-and-restore) includes the default journal and every agent created through My agents. Recovery keeps the catalog entries and selected model bindings. It starts with paused agents, disabled sources and no device links. Reconfigure the same models, pair trusted devices and generate fresh link codes.

CLI-created profiles stay outside this catalog. Back them up individually using a separate backup root for each profile. For a named profile, the vault CLI needs `HATCH_SERVER_HOME` set to the actual profile directory containing the journal. Keep provider configuration and credentials separate.
