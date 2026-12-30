# HatchAI Personal Server

The original profile remains the default. Use [My agents](agents.md#create-and-switch-agents) to create and link additional agents on paired Windows and Android devices. Each device starts with access to the default profile. Backups from the default home include agents created through My agents. Independent CLI profiles need their own backups. To serve a separate agent with its own device registry and model settings, follow [Connect a named agent](agents.md#connect-a-named-agent-to-windows-or-android).

Run one server per owner on a machine that stays online. Windows, Android and browsers can use the same conversations, memory, tasks, approvals and briefing. The service runs the native HatchEngine, keeps model keys on the host and polls enabled sources every five minutes even when clients close. Model requests still need a working inference endpoint. For use with the laptop off, put the model on the always-on host or configure a provider reachable from there.

For a directly reachable server with a dedicated HTTPS port, a per-device certificate and local CPU inference, see [Private HTTPS and device enrollment](private-server.md). The reverse proxy instructions below describe the other deployment mode.

## Local trial

Use Node.js 24.12 or newer from the repository root. Start a Chat Completions endpoint and substitute its model ID. For a self-contained test without a model, use `npm run demo:server`.

~~~powershell
$env:HATCH_MODEL_URL = "http://127.0.0.1:8080/v1"
$env:HATCH_MODEL = "local-model"
npm run server
~~~

Open the printed address in a browser. In a second terminal in the same directory, generate a code and enter it on that device.

~~~sh
node server/start.mjs pair Laptop
~~~

Pair the next device with its own code. Each code works once for five minutes with up to eight attempts. A new code replaces the pending invitation. Already paired devices stay connected. The service does not log codes. Labels are local operator choices. A paired device has full owner access, including approval and execution of permitted actions. Use trusted personal devices only.

~~~sh
node server/start.mjs pair Samsung
node server/start.mjs list
node server/start.mjs revoke DEVICE_ID
~~~

The default private directory is `.hatch/server`. Set `HATCH_SERVER_HOME` to an absolute path in **both** terminals to change it. Keep this directory on local storage with restricted permissions. Use a dedicated profile. The server takes an exclusive service lock there. Other launchers do not take that lock. Never open the live journal from a second engine or sync its files between machines.

## Connect clients

- **Windows**. Close HatchAI before changing mode. In PowerShell, set `$env:HATCH_DESKTOP_SERVER = "http://127.0.0.1:58207"` for local testing, or use your dedicated HTTPS origin. Run `npm run desktop` after the [desktop setup](desktop.md), or start the installed executable from that shell. This opens an isolated window without the local preload bridge. Remove the variable and restart to return to the independent local profile.
- **Android**. Use [HatchAI 0.2.0](mobile.md) or newer. From Back, enter the dedicated HTTPS origin. For authorized USB testing, forward the phone's loopback port 58207 to the same port on the PC and use the USB address. Run only one launcher on that port.
- **Browser**. Open the same origin. On wide screens a sidebar shows recent conversations and the device name. **Settings** shows the host and access expiry. Select **Disconnect device** to revoke this device.

A session lasts up to 24 hours and survives service restarts while the client retains its session token. HTTPS offers an optional 30-day device cookie that can renew sessions until the original deadline. The server stores digests of access credentials in `access.sqlite`. Revocation invalidates the device's sessions, cookie and alert grant together. Each enabled Android device can claim a generic notification count once per alert. The shared profile controls quiet hours, pause and dismissal.

Visible clients check for changes every three seconds while idle. They refresh the open conversation and thread list without clearing unsent text. Reopen detail panels to reload their contents. Only one chat, plan or task runs at a time. Stop belongs to the initiating session. A service restart marks interrupted chat generation as cancelled. HatchAI does not automatically retry unfinished actions or send email. There is no offline journal replica.

## Always-on Linux host

Install the checkout under `/opt/hatchai` as read-only application code. Create a dedicated system user and group named `hatchai`. Install Node.js 24.12+ system-wide. Check the executable path in [hatchai.service](../server/hatchai.service). The example uses `/usr/bin/node` and restricts access to home directories.

1. Copy [server.env.example](../server/server.env.example) to `/etc/hatchai/server.env` with mode 0600 owned by root. Set the origin and inference configuration. Use the exact lowercase HTTPS origin without a trailing slash. Use `HATCH_MODEL_KEY` for a provider key. Set `TZ` for the owner's quiet hours.
2. For multiple models, routing, read-only MCP or Gmail, set `HATCH_SERVER_CONFIG` to a private JSON file readable by the service user. It uses the [same format as the mobile host](mobile.md#models-and-connections). Provide referenced environment variables in the service environment. For persistent Google access, follow the [Personal Server setup for Gmail and Calendar](proactive.md#google-on-the-personal-server). Enable sources individually in **Connections**.
3. Put a TLS reverse proxy on the same host, reachable over a private network or VPN. Use a dedicated hostname with a certificate trusted by your devices. The [Caddy example](../server/Caddyfile) needs your hostname and network access controls. Preserve Host and Origin and stream responses without buffering. Keep HTTP port 58207 on loopback. Do not log request bodies, authorization headers or cookies.
4. Install and start the system service. The service manager creates `/var/lib/hatchai` and restarts the process after failure or reboot.

~~~sh
sudo install -m 0644 server/hatchai.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hatchai.service
sudo systemctl status hatchai.service
curl -fsS https://hatch.example.org/healthz
sudo -u hatchai env HATCH_SERVER_HOME=/var/lib/hatchai /usr/bin/node /opt/hatchai/server/start.mjs pair Samsung
~~~

Use the same service user and home for list, revoke and backup. Health reports only HTTP service availability. Verify the model separately with a chat and review source status in **Connections**.

## Back up and restore

Open **Settings → Diagnostics** to check the latest automated restore drill. [Operational reliability](reliability.md) covers the daily timer, seven-snapshot retention, failure handling and offline alert evaluation.

Set `HATCH_SERVER_HOME` to the Personal Server home. Leave `HATCH_AGENT` unset for a workspace backup. Use private directories outside the live home. Both destination names below must be new and their parent directories must already exist.

~~~sh
node server/start.mjs backup /private/new-backup
node server/start.mjs verify-backup /private/new-backup
node server/start.mjs restore /private/new-backup /private/new-home
~~~

**What is included.** With agents created in My agents, the output is a single `workspace.sqlite` archive. It contains the default journal, every wizard journal and the catalog metadata needed to restore names, templates, identities and model bindings. The verified agent count excludes the default journal. A home without wizard agents still produces `journal.sqlite`. Restore accepts both formats, including existing single-journal backups. Earlier backups cannot reconstruct agents they never contained. Back up each separately hosted CLI profile using its own `HATCH_AGENT` and backup root.

**Prepare for recovery.** Keep these plaintext archives private. Save the original model and provider configuration, external files and credentials separately. Install the same or a compatible version on the recovery host. Review available disk space for the archive, staging copies and the restored home. Use [encrypted exports](encrypted-backups.md) for storage on a separate system.

**Switch to the recovered home.**

1. The restore command checks all journals and rebuilds the catalog in isolation. It publishes only to a new directory. Keep the original home for rollback. Stop the old service before switching hosts or pointing `HATCH_SERVER_HOME` at the recovered directory.
2. Review any deletions since the snapshot and reconcile uncertain external actions. Restore the original model names and endpoints. An unavailable binding requires the original configuration before that agent can open.
3. Start the server and pair trusted devices again. To find the recovered wizard IDs, run `node packages/cli/index.ts agent list --home /private/new-home`. With the new server home selected, run `node server/start.mjs agent-code ID`, then use **My agents → Enter an agent code** on a paired device. Issue a new code for every device and agent.
4. Review each paused profile before resuming it. Reconnect sources and review skills, tasks, tool access and notifications. Device links, pending invitations and connector grants do not travel with the backup. Open approvals are revoked.

## Verify

`npm test` requires OpenSSL on PATH to generate disposable certificates. It and `npm run demo:server` use local fixtures. For real client windows, install the desktop dependencies, run `npm test --prefix desktop` to build the app and provide Chromium via Playwright or `CHROMIUM_PATH`. With OpenSSL available, run `npm run test:server`. It tests two clients, CLI administration, restore and a temporary HTTPS proxy. Only the isolated test browser context accepts the temporary certificate.
