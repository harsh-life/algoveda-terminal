package in.algoveda.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

/**
 * Algoveda on the phone. The screens are inside the app (assets/) and are served to its web view under an address of
 * its own, so nothing is fetched from a website; only the account database is reached over the internet.
 */
public class MainActivity extends Activity {
    private static final String HOME = "https://app.algoveda.local/";
    private WebView page;
    private boolean unlocked, asking;
    private long leftAt;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        page = new WebView(this);
        page.setFitsSystemWindows(true);
        page.setBackgroundColor(night() ? 0xff101112 : 0xfffbfaf7);
        WebSettings s = page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        // only the app's own pages are ever loaded here, so only they can reach this
        page.addJavascriptInterface(new Bridge(), "Phone");
        page.setWebChromeClient(new WebChromeClient());
        page.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!url.toString().startsWith(HOME)) return null;
                String name = url.getPath().length() > 1 ? url.getPath().substring(1) : "index.html";
                String type = name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : "text/html";
                try {
                    return new WebResourceResponse(type, "utf-8", getAssets().open(name));
                } catch (Exception missing) {
                    return new WebResourceResponse("text/plain", "utf-8", null);
                }
            }

            // a story, a filing or a new version opens in the browser
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri to = request.getUrl();
                if (to.toString().startsWith(HOME)) return false;
                if ("https".equals(to.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, to));
                    } catch (Exception ignored) {
                        // no browser
                    }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                show(getIntent());
            }
        });
        setContentView(page);
        page.loadUrl(HOME);
        Alerts.apply(this);
        EngineService.resume(this);
    }

    private boolean night() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private void run(String script) {
        page.evaluateJavascript(script, null);
    }

    /** A tapped notification opens its share. */
    private void show(Intent intent) {
        String symbol = intent == null ? null : intent.getStringExtra("symbol");
        if (symbol == null || !symbol.matches("[A-Z0-9&-]{1,20}")) return;
        intent.removeExtra("symbol");
        run("window.showStock && window.showStock('" + symbol + "')");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        show(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        run("window.themeChanged && window.themeChanged()");
    }

    /* ---------- app lock: the phone's own lock screen ---------- */

    @Override
    protected void onStart() {
        super.onStart();
        if (!Alerts.settings(this).optBoolean("lock") || asking) return;
        if (unlocked && System.currentTimeMillis() - leftAt < 30000) return;
        KeyguardManager guard = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        Intent confirm = guard.createConfirmDeviceCredentialIntent("Algoveda", null);
        if (confirm == null) return;
        asking = true;
        page.setVisibility(View.INVISIBLE);
        startActivityForResult(confirm, 7);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (!asking) leftAt = System.currentTimeMillis();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 9 && result == RESULT_OK && data != null && data.getData() != null) {
            Uri picked = data.getData();
            Engine.inBackground(getApplicationContext(), "Bringing your data", () -> Engine.bring(getApplicationContext(), picked));
        }
        if (request != 7) return;
        asking = false;
        if (result == RESULT_OK) {
            unlocked = true;
            leftAt = System.currentTimeMillis();
            page.setVisibility(View.VISIBLE);
        } else {
            finish();
        }
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        run("window.permissionChanged && window.permissionChanged()");
    }

    @Override
    public void onBackPressed() {
        page.evaluateJavascript("window.goBack ? window.goBack() : false", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }

    /* ---------- what the screens can ask of the phone ---------- */

    private class Bridge {
        @JavascriptInterface
        public void setSession(String url, String key, String refresh) {
            Alerts.store(MainActivity.this).edit().clear().putString("url", url).putString("key", key).putString("refresh", refresh).commit();
        }

        @JavascriptInterface
        public boolean hasSession() {
            return Alerts.signedIn(MainActivity.this);
        }

        @JavascriptInterface
        public void setSettings(String json) {
            Alerts.store(MainActivity.this).edit().putString("settings", json).commit();
            runOnUiThread(() -> Alerts.apply(MainActivity.this));
        }

        @JavascriptInterface
        public String fired() {
            return Alerts.store(MainActivity.this).getString("fired", "[]");
        }

        @JavascriptInterface
        public void clear() {
            Alerts.store(MainActivity.this).edit().clear().commit();
            runOnUiThread(() -> Alerts.apply(MainActivity.this));
        }

        @JavascriptInterface
        public void askNotifications() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 8);
                }
            });
        }

        @JavascriptInterface
        public boolean notificationsAllowed() {
            NotificationManager m = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            return m.areNotificationsEnabled();
        }

        @JavascriptInterface
        public void test() {
            boolean hi = Alerts.hindi(MainActivity.this);
            Alerts.tell(MainActivity.this, "news", "test", "Algoveda", hi ? "नोटिफ़िकेशन चालू हैं।" : "Notifications are working.", null);
        }

        @JavascriptInterface
        public void batterySettings() {
            runOnUiThread(() -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));
        }

        @JavascriptInterface
        public boolean lockAvailable() {
            return ((KeyguardManager) getSystemService(KEYGUARD_SERVICE)).isDeviceSecure();
        }

        /* the computer on this phone */
        @JavascriptInterface
        public String engine() {
            return Engine.state(MainActivity.this);
        }

        @JavascriptInterface
        public void engineInstall() {
            Context app = getApplicationContext();
            runOnUiThread(() -> {
                EngineService.set(app, false);
                Engine.inBackground(app, "Starting the download", () -> Engine.download(app));
            });
        }

        @JavascriptInterface
        public void engineImport() {
            runOnUiThread(() -> startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 9));
        }

        @JavascriptInterface
        public void engineRun(boolean on) {
            runOnUiThread(() -> EngineService.set(getApplicationContext(), on));
        }

        @JavascriptInterface
        public void engineOpen() {
            runOnUiThread(() -> startActivity(new Intent(MainActivity.this, DashboardActivity.class)));
        }

        @JavascriptInterface
        public boolean systemDark() {
            return night();
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void setBars(boolean dark) {
            runOnUiThread(() -> {
                Window w = getWindow();
                int colour = dark ? 0xff101112 : 0xfffbfaf7;
                page.setBackgroundColor(colour);
                w.getDecorView().setBackgroundColor(colour);
                w.setStatusBarColor(colour);
                if (Build.VERSION.SDK_INT >= 26) w.setNavigationBarColor(colour);
                int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | (Build.VERSION.SDK_INT >= 26 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
                View top = w.getDecorView();
                top.setSystemUiVisibility(dark ? top.getSystemUiVisibility() & ~light : top.getSystemUiVisibility() | light);
            });
        }

        /** NSE's MCP server does not answer a web page, so the phone asks and hands the answer back. */
        @JavascriptInterface
        public void nse(int id, String server, String tool, String args) {
            new Thread(() -> {
                String answer;
                try {
                    answer = Nse.call(server, tool, args);
                } catch (Exception failed) {
                    answer = "";
                }
                String reply = "window.nseReply && window.nseReply(" + id + "," + JSONObject.quote(answer) + ")";
                runOnUiThread(() -> run(reply));
            }).start();
        }

        /** The newest figures for the home screen card; today is empty while there is no price from today. */
        @JavascriptInterface
        public void widget(double value, String today) {
            Widget.set(MainActivity.this, value, today.isEmpty() ? Double.NaN : Double.parseDouble(today));
        }

        @JavascriptInterface
        public void haptic() {
            runOnUiThread(() -> page.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS));
        }

        @JavascriptInterface
        public void share(String text) {
            runOnUiThread(() -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null)));
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public int version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            } catch (Exception never) {
                return 0;
            }
        }
    }
}
