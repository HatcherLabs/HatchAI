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
    private FrameLayout root;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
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
        connect(getPreferences(0).getString("host", USB));
    }

    private void connect(String origin) {
        root.removeAllViews();
        if (web != null) web.destroy();
        web = new WebView(this);
        root.addView(web);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                return !req.getUrl().toString().equals(origin + "/");
            }
            @Override public void onReceivedError(WebView w, WebResourceRequest req, WebResourceError error) {
                if (w == web && req.isForMainFrame()) w.post(() -> {
                    if (w == web) setup("Gazda nu răspunde. Verifică legătura.");
                });
            }
            @Override public void onReceivedHttpError(WebView w, WebResourceRequest req, WebResourceResponse error) {
                if (w == web && req.isForMainFrame()) w.post(() -> {
                    if (w == web) setup("Verifică adresa gazdei HatchAI.");
                });
            }
        });
        web.loadUrl(origin + "/");
    }

    private void setup(String message) {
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
        hint.setText(getString(R.string.hint, message));
        hint.setTextSize(16);
        hint.setPadding(0,gap,0,gap);
        form.addView(hint);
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
            } catch (IllegalArgumentException ex) { url.setError("Introdu o adresă HTTPS fără cale sau parametri."); }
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
            if (!"true".equals(result)) setup("Alege gazda HatchAI.");
        });
    }

    @Override protected void onDestroy() {
        root.removeAllViews();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
