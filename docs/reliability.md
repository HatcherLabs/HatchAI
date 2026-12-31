# Operational reliability

Open **Settings → Diagnostics** on a paired Android, browser or Windows client. **Refresh** requests a new report. The host checks owner access. The public health route still returns only service availability.

## Understand the report

- **Host** shows uptime and whether the profile is paused or processing foreground work. A reachable host does not guarantee that its model or connectors are available.
- **Restore verified** records the last successful scheduled drill. Checks older than 36 hours appear overdue. Failed checks retain the last successful time. A host without a readable report shows no scheduled check.
- **Activity** counts completed operations since startup. Failures include interruptions. Recovery means that a source or MCP operation succeeded after a transient read retry. P95 uses the latest 100 durations per row, including errors and time spent waiting for a slot. With few samples, this may be the slowest observed request.
- **Alert evaluation** runs the briefing policy against labeled synthetic messages and events. Precision is the share of alerts labeled useful. Recall is the share of expected alerts surfaced. A missed alert can still appear in the briefing. Results describe the fixtures only.

The host keeps operation counters and a bounded list of durations in memory. It does not collect prompts, raw errors, model names, addresses, identifiers or message contents for this report. Only backup status and timing persist in `backup-status.json`. Restarting the service resets runtime counters.

Run the evaluation without a model, Google account or network. The CLI prints each synthetic case including its expected and observed alert decision.

~~~sh
node server/start.mjs evaluate
node --test test/reliability.test.ts
~~~

[The fixture set](../packages/mobile/evaluation.ts) runs isolated briefing rounds with the real daily cap. An urgent question and a meeting take both slots. The overdue reply still appears under **Worth a look**. Of 18 examples, seven trigger useful alerts, ten stay correctly quiet and one expected alert is missed. Recall remains 88%.

The CLI records a reason for every case. `alert` means the item received an alert slot. `ineligible` means the ranking rules excluded it. `daily-limit` means an eligible item had no slot left. The allocator also distinguishes `calendar-reserved` and `quiet-hours`. The summary's `limited` count is the subset of missed alerts caused by a full day. It does not change precision or recall. These results measure the host's decision. Use the [Android checklist](android-alerts.md) to check actual delivery.

## Bilingual quality checks

[English and Romanian fixtures](../test/quality-cases.ts) use 10 development pairs and a separate evaluation set of 40 pairs. Each pair shares an ID, task and split. Each language supplies a synthetic source, a question or draft intent, required facts, forbidden claims and an optional abstention flag. A vertical bar separates accepted alternatives for one fact. Both languages cover names, dates, locations, quotations, missing facts, follow-ups and decisions that require the owner.

~~~sh
npm run evaluate:quality -- --development
npm run evaluate:quality
~~~

These offline checks inspect what the memory-enabled chat and daily planning skill send to a recording model. They also test the final reply review with an unclassified model response. They require no account, download or external connection. Passing verifies evidence delivery and local policy. It cannot establish how well a real model answers.

For inference, start a trusted loopback Chat Completions server. Set `HATCH_QUALITY_URL` to its API base on 127.0.0.1 or [::1] and `HATCH_QUALITY_MODEL` to the model ID. Supply `HATCH_QUALITY_KEY` privately if required. The default context and output budgets are 8192 and 256. Override with `HATCH_QUALITY_CONTEXT` and `HATCH_QUALITY_OUTPUT`. Keep the model revision, quantization, sampling settings, seed and hardware fixed when comparing runs.

~~~sh
npm run evaluate:quality -- --local --development
npm run evaluate:quality -- --local
~~~

The JSON report lists the mode, split, model limits, pass counts, failure IDs and end-to-end median and p95 latency in milliseconds by language and task. Any failed case produces a nonzero exit. The scorer checks facts and abstention phrases in free-form answers and checks intent, language and owner decisions in the final reply flow. It can miss paraphrases, negation, extra unsupported claims or an incorrect language in a free-form answer. Inspect failures and sample successes before drawing conclusions. Treat any split used for tuning as development data for future comparisons.

## Daily backups

For an additional copy on separate infrastructure, follow [Encrypted backups through a PC](encrypted-backups.md) after installing the daily service.

The Personal Server needs a private writable backup directory separate from its journal. The [service](../server/hatchai-backup.service) and [timer](../server/hatchai-backup.timer) use a release layout with code at `/opt/hatchai/current`, Node at `/opt/hatchai/bin/node` and the live profile at `/var/lib/hatchai`. Adjust those paths for your installation. For a flat checkout the corresponding paths may be `/opt/hatchai` and `/usr/bin/node`.

After the server has initialized the profile, install the units from the checkout. The backup worker runs under the service account without network access or model credentials.

~~~sh
sudo install -d -o hatchai -g hatchai -m 0700 /var/backups/hatchai-daily
sudo install -m 0644 server/hatchai-backup.service server/hatchai-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start hatchai-backup.service
sudo systemctl enable --now hatchai-backup.timer
sudo systemctl list-timers hatchai-backup.timer
sudo journalctl -u hatchai-backup.service -n 10
~~~

The timer runs daily at 03:15 UTC and catches up after downtime. The first run of the UTC day creates a snapshot. A repeat verifies that same snapshot. If the wizard catalog has changed, reuse and encryption of the older daily copy stop with an error. Take a new manual backup immediately. The next UTC day starts a new generation. For a new point-in-time copy use `backup` with a fresh directory. On other platforms, schedule the following commands with the same `HATCH_SERVER_HOME` as the service. Run one maintenance job at a time.

~~~sh
node server/start.mjs maintain /private/hatchai-daily
node server/start.mjs status
~~~

A successful drill allows rotation of the seven most recent verified daily snapshots for that profile. Manual backups, other profiles, unexpected directory contents and copies with changed checksums are excluded from pruning. Investigate damaged snapshots and check disk space if maintenance fails. An interrupted worker can leave private staging directories. Check that the job has stopped before inspecting them.

## What the drill covers

For a workspace the worker opens the catalog and all journals before copying them. It compares SQLite data versions on the same connections after the last copy. A concurrent commit during capture aborts the generation. Retry during a quiet interval. Keep the previous verified copy until a new drill succeeds.

For each journal the worker takes an online SQLite snapshot, removes device, automatic draft and MCP grants, disables feeds and custom skills, pauses work, revokes open approvals and clears active tool policies. Interrupted chat turns become canceled and unresolved runs become uncertain. It checks SQLite integrity and foreign keys, opens a disposable copy with HatchEngine, reads profile state and tests a rolled-back write. No model or connector runs. The disposable profile is removed after the drill. The live profile stays in its original state.

Workspace format 2 adds archive state and lifecycle revisions to the manifest, model fingerprints and per-journal checksums. Older format 1 workspaces reopen as active profiles. Use a format 2 capable host to restore new backups. Neither device links nor management rights are copied. The scheduled checksum covers the entire archive. Keep the backup root trusted. The journal includes private plaintext history, notes and skill definitions. A historical copy may contain information forgotten later. A backup on the same machine does not cover loss of the host. Store an encrypted copy separately for that scenario.

To repeat a drill manually, use a trusted backup created with this version and a writable private parent directory.

~~~sh
node server/start.mjs verify-backup /private/hatchai-daily/daily-YYYY-MM-DD
~~~

For an actual restore, follow [the recovery procedure](server.md#back-up-and-restore). The drill cannot verify external files, credentials, device enrollment or the outcome of an earlier external action.

## Disposable endurance test

Run `npm run soak` for four cycles. Run `npm run soak -- --hours 24` for a longer comparison. Whole hours from 24 through 72 are accepted. Long mode targets one cycle per minute and stops at 60 cycles per requested hour or the elapsed deadline, whichever comes first. A cycle already in progress finishes. Ctrl+C or SIGTERM requests a clean stop with exit code 130. The first unexpected failure stops the run with exit code 1. A hard process kill cannot run cleanup.

The runner creates a new temporary directory, ignores host profile settings and accepts no profile or endpoint arguments. Each cycle checks isolated markers in two agents, simulates a failed request and cancellation, then verifies a successful response and the three journal states. Each turn has a five-second timeout. Threads rotate every 20 cycles. Every two short cycles or 60 long cycles, it closes both engines, rereads saved progress, reopens the databases and checks the last answers, integrity and foreign keys. This is an engine restart in the same process.

JSON reports distinguish injected outages, cancellations, recoveries and unexpected failures. Compare RSS and heap bytes, sampled peak RSS, event-loop lag and p95 cycle latency on equivalent machines. Cycle latency excludes pacing waits. A final cleanup flag confirms removal of the temporary directory. The long run is opt-in. The ordinary suite interrupts a disposable child to verify cleanup.

## Client and host versions

Open **Settings → Diagnostics**. A connected client displays the host package version and its Windows or Android application version separately. In standalone Windows, the second build is the local engine bundled with the app. Updating a host can change the connected interface without changing the installed application.

Only the version strings are shown. A browser or older shell without a HatchAI version marker displays **Client · Unavailable**. An older host may lack this screen or omit its version. The UI never substitutes an Electron, Chrome, OS or host version for a missing client version. The version marker is informational and plays no role in authentication or authorization.

Report these two lines when filing a bug. Leave account and device details out. Reproduce the fallback cases with `node --test test/versions.mjs`.
