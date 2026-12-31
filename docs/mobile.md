# HatchAI for Android

HatchAI Mobile 0.6.0 is an English-language Android client for a running HatchAI host. The Android app presents the host's UI in a WebView. The host runs the native TypeScript engine, calls models and owns the SQLite profile. It can run on a PC or a personal server. The phone needs a connection to that host. Android can check for [background alerts](proactive.md#android-delivery-and-pairing) while the app is closed. Use [Personal Server](server.md) for connected multi-device synchronization. The single-phone instructions below use the original mobile launcher. Offline replication remains future work.

<img src="android.png" width="300" alt="HatchAI mobile test profile showing the chat composer and daily briefing shortcut">

The optional [private HTTPS build](private-server.md) installs alongside this client and enrolls its own Android Keystore certificate. It only connects to its configured server.

## Run locally

Use Node.js 24.12 or later. Run commands from the repository root. Start with a Chat Completions endpoint. For example, in PowerShell with a server already listening on port 8080, use its actual model ID.

~~~powershell
$env:HATCH_MODEL_URL = "http://127.0.0.1:8080/v1"
$env:HATCH_MODEL = "local-model"
npm run mobile
~~~

Alternatively, set `HATCH_MOBILE_RUNTIME` to an absolute [desktop runtime.json](desktop.md) path to start the same local Qwen3 installation. Close the other launcher using port 58206 first. This also selects the configured profile. Choose a separate folder via `HATCH_MOBILE_HOME` for testing. Without either home setting, the default is `.hatch/mobile`. The host never starts a model on the phone.

Open the printed address on the same PC to test in a browser. Enter the single-use code shown in the terminal within five minutes. The host allows eight guesses. A paired session gives owner access to this profile, including approval and execution of permitted actions. Use only a trusted personal device. The client keeps a bearer token in session storage. Sessions last at most 24 hours, end on host restart and can end when the WebView closes. An optional 30-day remembered device on a trusted HTTPS origin can restore an owner session. Type **pair** on the host to revoke access and issue a new code. **Settings → Disconnect phone** also revokes access. Type **exit** to stop the host.

### Install on Android

The development build uses Java 21, Gradle 8.14.5, Android Gradle Plugin 8.13.2, Android SDK 36 and a recent Android System WebView. Minimum Android API level is 29. With the SDK configured, run the following commands on a development machine with your own authorized USB device.

~~~sh
gradle -p mobile/android assembleDebug lintDebug
adb -d install -r mobile/android/build/outputs/apk/debug/HatchAI-debug.apk
~~~

For USB, use `node mobile/usb.mjs` **instead of** `npm run mobile` with the same model configuration. This launcher expects one physical phone, prepares the port mapping, starts the host, opens the app and removes its mapping on normal exit. Install [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools) and enable USB debugging only for a trusted development computer. Respect any device reservation system. For an isolated emulator, run the host with `npm run mobile`, use `adb -s <emulator> reverse tcp:58207 tcp:58207` and open HatchAI. The app defaults to `http://127.0.0.1:58207`.

For a network connection, configure a private HTTPS reverse proxy with a trusted certificate on a dedicated origin. Preserve Host and Origin, disable response buffering for streams and forward to the loopback host. Set `HATCH_MOBILE_ORIGIN` to that exact HTTPS origin without a trailing slash. Enter it in the Android connection screen, available via Back. Only use an origin you control. The Android app loads code from that origin. The Node service binds only to 127.0.0.1. Never publish its HTTP port directly.

## Models and connections

Set `HATCH_MOBILE_CONFIG` to a private JSON file outside the repository. The following example illustrates independent settings. Remove any entries you do not use. Supply the named environment variables on the host before startup. Do not put keys in the file.

~~~json
{
  "models": [
    { "baseURL": "http://127.0.0.1:8080/v1", "model": "local-model" },
    { "baseURL": "https://provider.example/v1", "model": "model-b", "keyEnv": "MODEL_B_KEY" }
  ],
  "sources": [
    { "name": "Inbox", "kind": "gmail", "account": "me@example.org", "oauthClientEnv": "GOOGLE_DESKTOP_CLIENT" },
    { "name": "Work mail", "kind": "mail", "account": "work", "url": "https://mail.example/mcp", "tool": "unread_mail", "args": { "limit": 10 }, "keyEnv": "MAIL_READ_TOKEN" },
    { "name": "Calendar", "kind": "calendar", "account": "work", "url": "https://calendar.example/mcp", "tool": "today", "keyEnv": "CALENDAR_READ_TOKEN" }
  ]
}
~~~

For [Memory Intelligence](memory.md#memory-intelligence), choose **+ → Chat with memory** with local inference. This mode can share relevant confirmed notes with the model. Review new suggestions under each response.

Tap the model name to choose a model or enable [automatic routing by role](proactive.md#configure-follow-ups-and-models). Each thread stays bound to its original endpoint. Changing providers opens a new thread. Messages and confirmed reply preferences go to the selected inference provider. A remote provider can incur charges. Host keys are never sent to the mobile UI.

### Gmail

For the always-on server see [Google Calendar and Gmail](proactive.md#google-on-the-personal-server), [suggested replies](proactive.md#suggested-replies) and [private Android notification enrollment](private-server.md#android-background-alerts).

For interactive Google authorization, install the optional adapter with `npm ci --prefix mobile/gmail --ignore-scripts`. Enable Gmail API in your Google project, create a Desktop OAuth client and set `GOOGLE_DESKTOP_CLIENT` to the absolute path of the downloaded client JSON. Keep it private. When enabling the source under **Connections**, open the Google link printed on the host **in a browser on the host**. The temporary loopback callback expires after three minutes. The client requests only [gmail.readonly](https://developers.google.com/workspace/gmail/api/auth/scopes) and rejects additional scopes. The library refreshes access while running. Tokens are held in memory. Authorize again after a restart. Disconnecting discards this client's credentials. Revoke the grant from your Google account to withdraw it at Google.

Alternatively, replace `oauthClientEnv` with `"keyEnv": "GMAIL_READ_TOKEN"` for a pre-authorized read-only access token. This mode requires a new token when it expires. By default, the adapter checks the account address before fetching up to ten unread inbox messages. It reads From, Subject and available snippets. It does not retrieve attachments, mark messages as read, create provider drafts or send email.

### MCP

Use trusted [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) servers with read-only credentials. The host negotiates revision 2025-06-18, lists tools and calls exactly the operator-configured tool with fixed arguments. The tool must appear on the first list page and declare `readOnlyHint: true`. An annotation cannot enforce server behavior. Use a provider account restricted to read access. The model cannot select an MCP tool or modify its arguments.

The adapter accepts JSON and SSE responses. Provide `structuredContent` or a JSON text block containing `messages`, `events` or `items`, with stable IDs. For example, a mail server could return the following object.

~~~json
{"messages":[{"id":"m1","from":"Ana","subject":"Project review","text":"Can you review the draft?"}]}
~~~

Calendar rows accept `id`, `summary`, `start` and `description` as strings. Each poll keeps up to 20 items per MCP source. A connector returning a different schema needs an adapter.

## What runs proactively

New sources are off until enabled under **Connections**. The host checks enabled sources at startup and every five minutes even when the phone is closed. **Daily briefing** shows the latest items. Up to two new items per host-local day can prompt the owner inside the app. Other items remain in the digest. Quiet hours default to 22–08 and can be changed in **Settings**. Two dismissals disable that source until explicitly re-enabled. Global pause suspends reads and cancels outstanding authorizations. Logging out of the phone leaves the host's configured responsibilities active. Disable sources or stop the host to end polling.

Enable [thread tracking](proactive.md) separately for follow-ups. The host keeps mail content in memory. SQLite stores consent, hashed item identifiers, alert dates and dismissal state. The browser displays the latest snapshot. Copying a draft puts it on the phone clipboard. A [manual reply request](proactive.md#suggested-replies) asks for confirmation before sharing the direction, subject and excerpt with the selected model. The sender field is omitted. The excerpt itself may still identify people. The isolated draft call receives no tools, chat history or memory. Treat drafts as suggestions, check accuracy and send outside HatchAI if appropriate.

Open **Skills → My skills** to [create a skill, compare versions and activate it](skills.md#create-your-own-skill).

**Tasks** and **Approvals** reuse the [native execution rules](tasks.md). A write requires review of the exact destination and content followed by separate execution. Local outbox messages stay local.

## Tests

Run `npm test` and `npm run demo:mobile` for offline host checks. Use `node mobile/gmail/check.mjs` after installing the optional adapter for a simulated OAuth callback. Run `npm ci --prefix desktop --ignore-scripts`, install Playwright Chromium with `npm exec --prefix desktop -- playwright install chromium` or set `CHROMIUM_PATH` to a compatible executable, then run `npm run test:mobile`. The mobile UI test uses an isolated fixture with a local MCP server. Android compilation and emulator tests are separate from the Node CI job.

Use the [Android alert checklist](android-alerts.md) to record background delivery and reconnect behavior on a disposable phone profile.
