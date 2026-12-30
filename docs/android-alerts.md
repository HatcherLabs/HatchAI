# Android background alert checklist

Use the USB debug app on a test device with a disposable host. This exercise uses the [synthetic inbox and calendar](../mobile/fixture.mjs), local mock models and an in-memory profile. No real account or model download is needed. It tests the Android job and the connection to the host. A USB route outage simulates loss of host access. It cannot establish mobile carrier or private HTTPS behavior.

## Prepare a run

1. Record the host commit, APK version and build type, Android version and API level, battery restrictions, Do Not Disturb, notification permission and **Daily briefing** channel state. Record only relative times and synthetic counts. Leave out device identifiers, addresses, pairing codes, logs, screenshots and real notification content.
2. Follow [Install on Android](mobile.md#install-on-android) for the debug APK. Use Node.js 24.12 or newer and a free host port 58207. Reserve shared hardware before use. Run the command below from the repository root in a private terminal. Keep it running throughout the case.
3. Map device TCP port 58207 back to the same host port with your approved USB tooling. On a dedicated development device use `adb -d reverse tcp:58207 tcp:58207`. Open the USB app, enter the printed code within five minutes and use **Settings → Enable Android notifications**. Check permission and channel state again. If blocked, record it separately.
4. For regular cases set equal start and end hours in **Settings** and save **before** enabling sources. Use the host's local day and avoid midnight. Start each independent case with a new fixture process and fresh pairing. The event starts one hour after fixture startup.

~~~sh
node --input-type=module -e "import {fixture} from './mobile/fixture.mjs'; const app = await fixture(58207); console.log(app.code)"
~~~

## Observe scheduling and delivery separately

**Alerts** in **Daily briefing** counts eligible host items. [AlertJob](../mobile/android/src/main/java/com/hatcherlabs/hatchai/AlertJob.java) requests periodic checks every 15 minutes (job 18207) and a check on leaving the app (18208). Check pending jobs using Android Studio or your approved job inspector. Press Home to background the app. Avoid force-stop and forced job runs. Android controls timing. A pending job, an executed job, an in-app alert and a displayed system notification are four different observations.

Observe through at least one periodic interval after the leave check. Record the elapsed observation window, job evidence and actual notification shade count separately. A generic card can represent two updates and can replace a previous card. Dismiss it from the shade before checking for another delivery. Do not dismiss the underlying message. If there is no evidence a job ran, mark the delivery result inconclusive.

## Cases

- **Two slots and screen off.** In **Daily briefing → Connections**, enable **Calendar test** first, then **Personal inbox**. Open **View briefing** without opening items. Expect the calendar and Thursday meeting in Alerts, Presentation materials under Worth a look and Weekly updates in the digest. Press Home and turn the screen off. When you return, check the shade for one generic two-update notification with no message details.
- **No replay.** Continue that case after clearing the card. Leave the app again and observe another check with the same items. No new card should appear. Record periodic and leave checks separately.
- **Host unavailable and back.** Start fresh with Calendar test only. Remove just the test USB mapping before leaving the app. Keep the fixture running. Observe a check while disconnected, restore the mapping and leave the app again before the event starts. Expect one update on a successful check and no repeat. If the connection broke after the host claimed an alert, delivery can be lost. Retry with a fresh case to distinguish this from a failure to reconnect.
- **Quiet hours.** Set a window covering the current host hour before enabling both sources. Verify no system alert during quiet hours. Set equal hours, save and wait for the next five-minute source poll. Leave again while the meeting is still upcoming. Only the calendar event should alert. Mail first seen during quiet hours stays in the briefing.
- **Snooze.** Use Personal inbox only. After initial delivery clear the card, open Thursday meeting and choose **Snooze for an hour**. Verify that item disappears and cannot alert during the hour. After an hour on the same host day, allow another check. Expect one reminder for that item, then no replay. Do not change the device clock.
- **Logout.** With a delivery pending, choose **Settings → Disconnect phone** while connected. Verify the pairing screen, cancellation of both jobs and removal of the test notification. Leave the app again and check for no new delivery.

## Blank report

Host commit ___ · APK version/build ___ · Android/API ___ · battery policy ___ · Do Not Disturb ___ · permission before/after ___ · channel ___

Use **Pass**, **Fail**, **Inconclusive** or **Untested** for each row. Split rows if runs use different environments.

| Case | Expected | Job scheduled / ran | Observed display and elapsed time | Result |
|---|---|---|---|---|
| Screen off | One card for two updates | | | Untested |
| Repeat check | No second card | | | Untested |
| Host unavailable | No card | | | Untested |
| Route restored | One calendar update | | | Untested |
| Quiet hours | No card | | | Untested |
| Quiet hours end | One calendar update | | | Untested |
| Snooze pending | No early reminder | | | Untested |
| Snooze expired | One reminder, no replay | | | Untested |
| Logout | No jobs or delivery | | | Untested |

Disconnect the phone while the fixture is reachable, stop the fixture with Ctrl+C, remove only the mapping created for the run and restore any changed permission settings. Release shared hardware. For the host policy alone, run `npm run demo:proactive` and `node server/start.mjs evaluate`.
