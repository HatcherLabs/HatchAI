package com.hatcherlabs.hatchai;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.net.URI;

public final class MainActivity extends Activity {
    private static final String USB = "http://127.0.0.1:58207";
    private WebView web;
    private WebMessagePort port;
    private boolean approved;
    private boolean briefing;
    private String fingerprint, alertFingerprint;
    private boolean personal() { return !getString(R.string.private_origin).isEmpty(); }

    private void post(String message) {
        if (port != null) port.postMessage(new WebMessage(message));
    }

    private void detach() {
        approved = false;
        if (port != null) port.close();
        port = null;
    }

    private void allowAlerts() {
        if (!AlertJob.allowed(this)) { post("denied"); return; }
        approved = true;
        post("allowed");
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == 47 && port != null) allowAlerts();
    }

    private void bind(WebView view, String origin) {
        detach();
        WebMessagePort[] pair = view.createWebMessageChannel();
        port = pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort source, WebMessage message) {
                if (port != source || !(origin + "/").equals(view.getUrl())) return;
                String value = message.getData();
                if ("disable".equals(value)) {
                    approved = false;
                    AlertJob.clear(MainActivity.this);
                    post("off");
                } else if ("request".equals(value)) {
                    new android.app.AlertDialog.Builder(MainActivity.this)
                        .setTitle(R.string.alert_title).setMessage(getString(R.string.alert_info, origin))
                        .setNegativeButton(android.R.string.cancel, null)
                        .setPositiveButton(R.string.enable, (dialog, button) -> {
                            if (port != source) return;
                            if (android.os.Build.VERSION.SDK_INT >= 33 &&
                                checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                                    != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 47);
                            } else allowAlerts();
                        }).show();
                } else if (approved && value != null && value.matches("[a-zA-Z0-9_-]{43}")) {
                    approved = false;
                    post(AlertJob.enable(MainActivity.this, origin, value) ? "on" : "denied");
                }
            }
        });
        view.postWebMessage(new WebMessage("HatchAlerts", new WebMessagePort[]{pair[1]}),
            android.net.Uri.parse(origin));
        post(AlertJob.enabled(this, origin) && AlertJob.allowed(this) ? "on" : "off");
        if (briefing) { post("open"); briefing=false; }
    }

    @Override protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        if ("com.hatcherlabs.hatchai.BRIEFING".equals(intent.getAction())) {
            if (port != null) post("open"); else briefing=true;
        }
    }

    @Override protected void onStop() {
        super.onStop();
        AlertJob.onLeave(this);
        CookieManager.getInstance().flush();
    }
    private FrameLayout root;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        briefing = "com.hatcherlabs.hatchai.BRIEFING".equals(getIntent().getAction());
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(root);
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
        if (personal()) {
            try {
                fingerprint = DeviceIdentity.prepare(this);
                try { alertFingerprint = DeviceIdentity.prepareAlerts(this); }
                catch (Exception unavailable) { alertFingerprint = null; }
                connect(getString(R.string.private_origin));
            } catch (Exception problem) {
                setup("Device certificate unavailable.");
            }
        } else connect(getPreferences(0).getString("host", USB));
    }

    private void connect(String origin) {
        detach();
        if (!AlertJob.enabled(this, origin)) AlertJob.clear(this);
        else AlertJob.restore(this, origin);
        root.removeAllViews();
        if (web != null) web.destroy();
        web = new WebView(this);
        root.addView(web);
        WebSettings settings = web.getSettings();
        settings.setUserAgentString(settings.getUserAgentString() + " HatchAI-Android/" + BuildConfig.VERSION_NAME);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedClientCertRequest(WebView w, ClientCertRequest request) {
                if (w != web || !personal()) { request.cancel(); return; }
                DeviceIdentity.respond(MainActivity.this, origin, request);
            }
            @Override public void onPageFinished(WebView w, String url) {
                if (w == web && (origin + "/").equals(url)) bind(w, origin);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                return !req.getUrl().toString().equals(origin + "/");
            }
            @Override public void onReceivedError(WebView w, WebResourceRequest req, WebResourceError error) {
                if (w == web && req.isForMainFrame()) w.post(() -> {
                    if (w == web) setup("Host unavailable. Check your connection.");
                });
            }
            @Override public void onReceivedHttpError(WebView w, WebResourceRequest req, WebResourceResponse error) {
                if (w == web && req.isForMainFrame()) w.post(() -> {
                    if (w == web) setup("Check the HatchAI host address.");
                });
            }
        });
        web.loadUrl(origin + "/");
    }

    private void setup(String message) {
        detach();
        root.removeAllViews();
        if (web != null) { web.destroy(); web = null; }
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int gap = Math.round(24 * getResources().getDisplayMetrics().density);
        form.setPadding(gap, gap, gap, gap);
        form.setGravity(Gravity.CENTER_HORIZONTAL);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.hatch);
        form.addView(logo, gap*3, gap*3);
        TextView title = new TextView(this);
        title.setText(R.string.title);
        title.setTextColor(Color.BLACK);
        title.setTextSize(28);
        form.addView(title);
        TextView hint = new TextView(this);
        hint.setText(getString(personal() ? R.string.private_hint : R.string.hint, message));
        hint.setTextSize(16);
        hint.setPadding(0,gap,0,gap);
        form.addView(hint);
        if (personal()) {
            TextView address = new TextView(this);
            address.setText(getString(R.string.private_origin));
            form.addView(address);
            if (fingerprint != null) {
                TextView id = new TextView(this);
                id.setTypeface(android.graphics.Typeface.MONOSPACE);
                id.setTextIsSelectable(true);
                id.setPadding(0, gap, 0, gap);
                id.setText(fingerprint.substring(0,32) + "\n" + fingerprint.substring(32));
                form.addView(id);
                if (alertFingerprint != null) {
                    TextView alerts = new TextView(this);
                    alerts.setTypeface(android.graphics.Typeface.MONOSPACE);
                    alerts.setTextIsSelectable(true);
                    alerts.setText("Notifications\n" + alertFingerprint.substring(0,32) + "\n" + alertFingerprint.substring(32));
                    form.addView(alerts);
                }
                Button retry = new Button(this);
                retry.setText(R.string.retry);
                retry.setOnClickListener(v -> connect(getString(R.string.private_origin)));
                form.addView(retry);
            }
            ScrollView container = new ScrollView(this);
            container.addView(form);
            root.addView(container);
            return;
        }
        EditText url = new EditText(this);
        url.setSingleLine();
        url.setHint("https://");
        url.setText(getPreferences(0).getString("host", USB));
        form.addView(url);
        Button connect = new Button(this);
        connect.setText(R.string.connect);
        connect.setOnClickListener(v -> {
            String address = url.getText().toString().trim().replaceFirst("/$", "");
            try {
                URI u = URI.create(address);
                if (!address.equals(USB) && (!"https".equals(u.getScheme()) || u.getHost()==null ||
                        u.getUserInfo()!=null || !address.equals("https://" + u.getRawAuthority())))
                    throw new IllegalArgumentException();
                getPreferences(0).edit().putString("host",address).apply();
                connect(address);
            } catch (IllegalArgumentException ex) { url.setError("Enter an HTTPS address without a path or query."); }
        });
        form.addView(connect);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(form);
        root.addView(scroll);
    }

    @Override public boolean onKeyUp(int key, KeyEvent event) {
        if (android.os.Build.VERSION.SDK_INT < 33 && key == KeyEvent.KEYCODE_BACK && !event.isCanceled()) {
            navigateBack();
            return true;
        }
        return super.onKeyUp(key, event);
    }

    private void navigateBack() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("(function(){const d=document.querySelector('dialog[open]');if(d){d.close();return true}return false})()", result -> {
            if (!"true".equals(result)) setup("Choose your HatchAI host.");
        });
    }

    @Override protected void onDestroy() {
        detach();
        root.removeAllViews();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
