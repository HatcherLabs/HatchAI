package com.hatcherlabs.hatchai;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.os.*;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

// This job has a count-only capability. It never uses the WebView's owner session.
public final class AlertJob extends JobService {
    private static final int PERIODIC = 18207, ON_LEAVE = 18208;
    private static final String CHANNEL = "briefings";
    private final Handler main = new Handler(Looper.getMainLooper());
    private final java.util.Map<Integer,JobParameters> active = new java.util.HashMap<>();

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("alerts", MODE_PRIVATE);
    }

    static boolean enabled(Context c, String origin) {
        return origin.equals(prefs(c).getString("origin", "")) && prefs(c).contains("key");
    }

    static void clear(Context c) {
        prefs(c).edit().clear().apply();
        JobScheduler scheduler = c.getSystemService(JobScheduler.class);
        scheduler.cancel(PERIODIC);
        scheduler.cancel(ON_LEAVE);
        c.getSystemService(NotificationManager.class).cancel(PERIODIC);
    }

    private static JobInfo.Builder job(Context c, int id) {
        return new JobInfo.Builder(id, new ComponentName(c, AlertJob.class));
    }

    static boolean enable(Context c, String origin, String key) {
        clear(c);
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,
            c.getString(R.string.alert_channel), NotificationManager.IMPORTANCE_DEFAULT));
        if (!allowed(c)) return false;
        prefs(c).edit().putString("origin", origin).putString("key", key).apply();
        int result = schedule(c);
        if (result != JobScheduler.RESULT_SUCCESS) clear(c);
        return result == JobScheduler.RESULT_SUCCESS;
    }

    private static int schedule(Context c) {
        return c.getSystemService(JobScheduler.class).schedule(
            job(c, PERIODIC).setPeriodic(15 * 60_000L).setPersisted(true).build());
    }

    static void restore(Context c, String origin) {
        if (!enabled(c, origin) || !allowed(c)) return;
        JobInfo existing = c.getSystemService(JobScheduler.class).getPendingJob(PERIODIC);
        if (existing == null || !existing.isPersisted()) schedule(c);
    }

    static void onLeave(Context c) {
        if (prefs(c).contains("key")) c.getSystemService(JobScheduler.class)
            .schedule(job(c, ON_LEAVE).setMinimumLatency(3000).setOverrideDeadline(12000).build());
    }

    static boolean allowed(Context c) {
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() && (channel == null ||
            channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    @Override public boolean onStartJob(JobParameters params) {
        String origin = prefs(this).getString("origin", "");
        String key = prefs(this).getString("key", "");
        if (origin.isEmpty() || key.isEmpty() || !allowed(this)) return false;
        active.put(params.getJobId(), params);
        new Thread(() -> {
            int count = poll(origin, key);
            main.post(() -> {
                if (!active.remove(params.getJobId(), params)) return;
                boolean current = key.equals(prefs(this).getString("key", ""));
                if (current && count > 0 && allowed(this)) showBriefing(count);
                jobFinished(params, false);
                if (current && count == -1) clear(this);
            });
        }, "HatchBriefing").start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        active.remove(params.getJobId(), params);
        return false;
    }

    private int poll(String origin, String key) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(origin + "/alerts").openConnection();
            if (conn instanceof javax.net.ssl.HttpsURLConnection)
                DeviceIdentity.alerts(this, origin, (javax.net.ssl.HttpsURLConnection) conn);
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(6000);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Authorization", "Bearer " + key);
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(0);
            conn.getOutputStream().close();
            int status = conn.getResponseCode();
            if (status == 401) return -1;
            if (status != 200) return 0;
            try (InputStream input = conn.getInputStream()) {
                byte[] data = new byte[128];
                int n = 0, size;
                while (n < data.length && (size=input.read(data,n,data.length-n))>0) n+=size;
                if (n == data.length) return 0;
                return new JSONObject(new String(data,0,n,StandardCharsets.UTF_8)).getInt("count");
            }
        } catch (Exception offline) { return 0; }
        finally { if (conn != null) conn.disconnect(); }
    }

    private void showBriefing(int count) {
        Intent open = new Intent(this, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .setAction("com.hatcherlabs.hatchai.BRIEFING");
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.alert)
            .setContentTitle(getString(R.string.title))
            .setContentText(count == 1 ? getString(R.string.alert_text) : getString(R.string.alert_many, count))
            .setCategory(Notification.CATEGORY_REMINDER)
            .addAction(new Notification.Action.Builder(
                android.graphics.drawable.Icon.createWithResource(this, R.drawable.alert),
                getString(R.string.view_briefing), tap).build())
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(tap).setAutoCancel(true).build();
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            getSystemService(NotificationManager.class).notify(PERIODIC, notification);
        }
    }
}
