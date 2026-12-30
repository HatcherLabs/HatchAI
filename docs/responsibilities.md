# Responsibilities

A responsibility is a saved agreement for one repository. The local engine handles one task, grouping blocker reports and preparing drafts for human review. It reads files you supply. It never posts to GitHub or starts a background service.

Run `npm run demo:responsibility` for a disposable example. To keep the history, use the commands below from the repository root. Every command uses the same local `.hatch` directory unless you supply `--home PATH`.

For resumable, multi-group batches with an offline contract, see [task checkpoints](tasks.md#process-a-responsibility-offline).

## Review and activate

~~~sh
npm start -- responsibility create atlas examples/responsibility.json
npm start -- responsibility show atlas
npm start -- responsibility activate atlas 1
npm start -- run examples/issues.json --responsibility atlas
npm start -- responsibility list
~~~

The example produces one draft linked to issues 42 and 43. Run the same batch again and the result is `duplicate`. The named scope persists across CLI processes. A plain `run` without `--responsibility` uses the independent ad hoc journal and has no named contract.

### Contract fields

| Field | Effect |
|---|---|
| `goal` | Human-readable description for review. Free text cannot change the built-in triage behavior or grant permissions. |
| `repo` | One owner/repository, matched case-insensitively. Create a different ID for a different source. |
| `policy` | Only `draft_first` is supported. |
| `executor` | `offline` or `model:NAME`. The latter requires an explicit matching `--model NAME` and a [configured model endpoint](chat.md). |
| `monthlyRunLimit` | Positive integer cap on attempts in a UTC calendar month. Every claimed group uses one slot, including interrupted requests and explicit retries. Edits preserve usage. |
| `reviewAt` | UTC timestamp such as `2030-01-01T00:00:00Z`. Once due, edit and approve a new revision. |
| `timezone` | IANA time zone for quiet hours and digest checks, for example `Europe/Bucharest`. |
| `quietHours` | Optional `{"start":"22:00","end":"08:00"}`. New steps and digest checks wait from the start up to, but excluding, the end. |
| `digest` | Optional `{"day":5,"time":"16:00"}`. Monday is 1, Sunday is 7. |
| `ignoreIssues` | Optional list of positive issue numbers to exclude before execution. |

The cap counts Hatch attempts. Each model-backed draft uses one inference request without tools or automatic retries. No HATCHER credits are reserved or reconciled by this local engine.

## Change the agreement

Copy [the example](../examples/responsibility.json) to a private file, change the settings, then supply the revision you reviewed. Stale revision numbers fail. Each edit creates a new draft and keeps the previous revision in the journal.

~~~sh
npm start -- responsibility edit atlas 1 my-contract.json
npm start -- responsibility show atlas
npm start -- responsibility activate atlas 2
npm start -- responsibility pause atlas 2
npm start -- responsibility resume atlas 2
~~~

Use `responsibility stop atlas 2` to retire the ID permanently. Top-level `pause` and `resume` control the whole journal. Resuming the journal preserves individual pauses. A pause, stop or edit requests cancellation of active named work. A late draft is withheld. Check the provider before using [manual recovery](../README.md#recovery) on an uncertain run.

## Source updates and recovery

Use a trusted local input with the [issue shape](../examples/issues.json). For ordered source updates, include `updatedAt` in UTC with whole seconds on each issue. After a timestamp is recorded for an issue, older or undated reports are filtered. A newer non-blocker can invalidate a pending draft. Conflicting content at the same timestamp as the current version fails the batch. Without timestamps, deduplication uses issue number, repository, normalized title and blocker flag.

A rejected or interrupted batch is never queued for automatic execution. Check the returned status and resubmit the file when eligible. Each claim rechecks the approved revision, time window, executor and remaining slots. One unresolved run holds only its own scope. The local profile assumes one trusted owner and agent per home directory. Keep unrelated users in separate private directories. Existing unnamed journals remain readable. Export includes contracts, revision history, attempts and digests in version 2 when named responsibilities exist.

## Weekly digest

~~~sh
npm start -- responsibility digest atlas
npm start -- responsibility ack atlas DIGEST_ID
~~~

Invoke `digest` on the chosen weekday at or after the configured local time. No daemon is installed. A check outside the window returns `not_due`. If a scheduled day is missed, completed work carries forward to the next check on a scheduled day. A pending report is returned unchanged until acknowledged, including after a restart. Use its exact ID for `ack` once you receive it. Acknowledgment covers only that report's items. Later drafts appear in the next report. Digests read local results and consume no execution slots.
