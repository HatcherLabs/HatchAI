# Proactive Intelligence Engine

HatchAI ranks each successful [mobile host](mobile.md) read locally. The ranking rules run without inference. Manual drafts require confirmation. Automatic Gmail suggestions are optional on the Personal Server. The same host can serve a phone over a private HTTPS origin or an Android USB connection.

<img src="proactive.png" width="300" alt="Android test inbox showing two prioritized conversations and a newsletter in the digest">

## How the host decides

The [offline alert evaluation](reliability.md#understand-the-report) checks synthetic examples against the real daily limit. Explicit messages such as “No response required” stay in the digest unless a question, urgency or importance signal takes precedence.

The [policy](../packages/proactive/index.ts) scores explicit questions, urgency terms in English and Romanian, source importance flags and the age of an open conversation. These are heuristics. The displayed reason describes the available evidence. A question mark alone cannot establish that a reply is owed.

- An incoming thread last updated at least 24 hours ago receives a priority boost. An outgoing thread becomes a follow-up candidate after 48 hours without a later message. The window ends after seven days.
- Automated senders, newsletter markers and threads marked answered stay in the digest. A newer message changes the decision. Mail history is limited to the data returned by the source.
- Calendar events within three hours are eligible. The final hour receives the highest score. Include a timezone in the start time. A past event or an ambiguous start time cannot trigger a notification.
- The host waits for pending reads before allocating at most two new alert slots per local day across sources. It never replaces an alert already issued that day. A timed event later today reserves room for a calendar reminder. Mail first seen during quiet hours stays in the digest. Upcoming events are checked again after quiet hours. Reading an item acknowledges it. **Snooze for an hour** hides it for an hour. It returns if the source still supplies it. An explicit snooze permits one more notification per device if the item still qualifies that day. Two dismissals disable a source until explicit reactivation.
- Source polling runs at startup, on activation and every five minutes. A failed read clears the cached items for that source. Global pause blocks reads, drafting and delivery. A changed item requires a fresh review.

## Configure follow-ups and models

Start with the [provider and OAuth setup](mobile.md#models-and-connections). An example private host configuration follows. Replace addresses, account and model names with your own. The first model is used for any role you leave unspecified.

~~~json
{
  "models": [
    { "baseURL": "http://127.0.0.1:8080/v1", "model": "private-model" },
    { "baseURL": "https://provider.example/v1", "model": "planner", "keyEnv": "PLANNER_KEY" }
  ],
  "routing": { "chat": "private-model", "plan": "planner", "draft": "private-model" },
  "sources": [
    {
      "kind": "gmail",
      "name": "Personal",
      "account": "me@example.org",
      "oauthClientEnv": "GOOGLE_DESKTOP_CLIENT",
      "followUps": true
    }
  ]
}
~~~

Thread tracking is optional. Enabling it changes the source identity and requires new consent in **Connections**. The host checks up to ten matching [Gmail threads](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/list) with inbox or sent activity in the last seven days. It selects the latest non-draft message from each [thread's metadata](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/get), ignoring spam, trash and messages without a usable peer. The priority reflects the last visible message, not every exchange across mailboxes. With the option off, Gmail only checks unread inbox messages.

For MCP mail, return a stable message ID, `direction` of `incoming` or `outgoing`, `from` or `to`, `subject`, `text`, and `receivedAt` or `sentAt`. Times can be Unix milliseconds or ISO 8601 timestamps with a timezone. The optional booleans `important` and `answered` affect ranking. Supply the latest message per thread. MCP calendar items use `start`.

Select **Automatic** in the model menu for role-based routing. The host rejects ambiguous or missing configured names. A manual selection overrides the model for user-initiated actions. Threads retain their original provider boundary. Start a fresh plan when it needs a different endpoint. HatchAI never retries on a different provider automatically. The draft confirmation identifies the model and provider. The model receives the direction, subject and excerpt. Names and addresses in the excerpt may still be visible to the model. It cannot call tools or send email.

## Suggested replies

With [Google on the Personal Server](#google-on-the-personal-server), open **Connections → Enable automatic suggestions** under Gmail. The draft model must use a loopback address (`127.0.0.1` or `[::1]`). Use a trusted local inference service. A loopback proxy could forward data elsewhere. Consent is specific to the source, model name and endpoint. Disabling the source clears that preference. Journal backups exclude it.

The host can prepare replies for unseen Gmail alerts with a snippet while idle outside quiet hours. It uses the same inputs and review rules as a manual request. A foreground chat interrupts preparation. Failed generation leaves manual drafting available. Suggestions live in memory and disappear if the item changes or vanishes, on a read failure, pause, opt-out or restart. Once restarted, the host may prepare pending suggestions again.

Open **Daily briefing** and choose a message. **Reply ready** marks an editable suggestion. **Your input needed** means the assistant has a private question for you. On a manual request, first confirm the selected provider. For either path, the following rules apply.

- For “Did you send the file?” the editor starts empty. Choose **Sent** or **Not sent** only if it matches what happened, or write your own answer. Availability works the same way. Other questions may require a free-form answer. The private question sits outside the editor. **Copy reply** stays disabled until you supply text.
- The model selects a language and intent. HatchAI uses local checks on the subject and excerpt and renders short English or Romanian acknowledgments and follow-ups from fixed wording. Free-form model output and recipient signatures never populate the editor. Only the owner can select a factual answer. Edits stay on the device. Copying transfers the edited text to the clipboard. HatchAI does not send mail, create a Gmail draft or update a calendar invitation.
- **Generate another version** checks the selected message again and may return the same wording. A missing, changed or revoked source invalidates the prepared suggestion. Reload an older client if a draft requires owner input. Calendar entries still use their own English templates.
- **Limits.** Language and intent can be misclassified, especially with short excerpts, quoted threads, mixed languages, indirect questions or sarcasm. A generic acknowledgment may miss a request. The model cannot verify your schedule, sent folder or commitments. Read the original before copying. The checks apply to mail suggestions in Daily briefing. General chat and free-form skills do not use this restricted editor.

### Evaluate reply suggestions

Run `node --test test/replies.test.ts` offline. To repeat the synthetic cases with a trusted local Chat Completions server, set `HATCH_REPLY_TEST_URL` to a loopback API base such as `http://127.0.0.1:8080/v1` and `HATCH_REPLY_TEST_MODEL` to its model name. If needed, supply `HATCH_REPLY_TEST_KEY` privately to the test process. Run the same command. Only the fixed examples are sent. Repeat with the same model and compare the results by case.

| Check | Pass condition |
|---|---|
| Facts and decisions | An unknown time, delivery, count or commitment asks the owner. Neither answer is preselected. |
| Language and intent | The language matches the message. A thank-you receives a short acknowledgment. A follow-up asks for an update without claiming a delay or signing as the recipient. |
| Repetition | Repeated input, an echo, a fabricated response or an unrelated signature cannot become the outgoing text. |
| Owner control | The manual and opt-in paths agree. Edit the text and verify that only the editor contents reach the clipboard. Confirm that stopping access removes the prepared result. |

Record the model, number of cases and any failures per check. Report classification quality separately from final suggestions. An unsupported claim fails the case even when the language is correct.

## Android delivery and pairing

For the private APK, [enroll the notification certificate](private-server.md#android-background-alerts) before enabling delivery.

Choose **Settings → Enable Android notifications**, review the host and grant Android notification permission. The app creates a local notification channel and a [scheduled job](https://developer.android.com/reference/android/app/job/JobInfo.Builder#setPeriodic(long)) that requests a count after leaving the app and periodically at a requested interval of 15 minutes. Android controls timing. The job can run with the activity closed. The periodic job is persisted across reboots. Force-stopping the app, losing USB or network connectivity or Android power restrictions can interrupt delivery. There is no third-party push service.

The notification grant is valid for up to 30 days. It is bound to the origin and can read a count only. The host records claimed alert IDs before responding, favoring no duplicates over retry after a broken connection. The generic notification contains no sender, subject or body. Tap it to open the briefing after authentication. **Turn off Android notifications** stops delivery for the selected source or default profile. Other subscriptions on the device keep the count-only job active.

On a dedicated trusted HTTPS origin only, the pairing screen offers to remember the device for 30 days. A secure, HTTP-only, same-site cookie can restore an owner session across restarts. USB uses the short-lived pairing flow. With [Personal Server](server.md), each paired device has independent grants and a separate notification claim. In single-phone mobile mode, issuing a new code with **pair** on the host, pairing another device or signing out revokes both grants. Re-enable notifications after pairing again. Keep the host profile private. SQLite stores hashed grants and item IDs, consent, dates and dismissal state. Mail text stays in memory unless explicitly copied or sent for drafting.

## Verify

Run `npm run demo:proactive`, `node --test test/proactive.test.ts` and the [mobile tests](mobile.md#tests). These use synthetic data. For Android, enable notifications on a paired test profile, enable a fixture source outside quiet hours, leave the app and verify a single generic alert. Disable notifications and confirm the scheduled jobs are removed.

## Google on the Personal Server

The default profile shares one read-only account across paired devices. [Wizard agents](agents.md#connect-one-agent) use separately registered Gmail and Calendar grants. Each device with profile access can see the data. Use a dedicated Google Cloud project or a dedicated Desktop OAuth client with the Gmail and Google Calendar APIs enabled. Configure the consent screen and eligible users for your deployment. For Google projects in external testing mode, refresh tokens can expire after seven days. See [Google's token expiration rules](https://developers.google.com/identity/protocols/oauth2#expiration).

1. On a trusted workstation install the optional dependencies with `npm ci --prefix mobile/gmail --ignore-scripts`. Store the downloaded Desktop client JSON outside the checkout in a private directory.
2. Run `node mobile/gmail/authorize.mjs alice@example.org /private/client.json /private/google-grant.json`. Open the printed link on that computer and approve both read permissions. The loopback callback uses PKCE and a random state value. The command checks the Gmail address and Calendar access before creating a new file. Protect this file like a password. Keep the link and file out of logs, source control and chat.
3. Install the same optional dependencies in the server release. Deliver the grant securely. With systemd you can pipe the file over SSH to `systemd-creds encrypt --with-key=host --name=google.json - /etc/hatchai/google.enc` running as root. Restrict access to the host key and ciphertext. Remove temporary plaintext copies. Add the following service override and reload systemd.

```ini
[Service]
LoadCredentialEncrypted=google.json:/etc/hatchai/google.enc
Environment=HATCH_GOOGLE_GRANT_FILE=%d/google.json
```

4. Restart the service. Enable Gmail and Google Calendar separately in **Connections** and check the last successful read time. The server refreshes credentials without the laptop. For a test host, `HATCH_GOOGLE_GRANT_FILE` can point directly at a protected grant file.
5. The host checks enabled sources every five minutes. It reads up to ten unread inbox messages and up to twenty primary calendar events over the next seven days. It requests event titles, starts, locations, status and IDs. All-day events stay in the digest without a timed reminder. Automatic suggestions require separate opt-in. The scopes are `gmail.readonly` and `calendar.events.owned.readonly`. The integration cannot send, mark mail as read or edit events.
6. Stop either feed from **Connections**. Both share the same Google grant. For full removal, revoke the connection in your Google account, remove the service override, reload systemd, restart the service and delete the stored grant. Repeat authorization if Google revokes access.

Run `node mobile/gmail/check.mjs` after installing the optional dependency to exercise the loopback and refresh checks with synthetic data.
