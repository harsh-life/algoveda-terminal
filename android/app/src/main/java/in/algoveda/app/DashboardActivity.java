package in.algoveda.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** The computer's dashboard, served by the phone to itself. */
public class DashboardActivity extends Activity {
    private WebView page;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        page = new WebView(this);
        page.setFitsSystemWindows(true);
        WebSettings s = page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        page.setWebChromeClient(new WebChromeClient());
        final String home = "http://127.0.0.1:" + Engine.PORT + "/?k=" + Engine.token(this);
        page.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri to = request.getUrl();
                if ("127.0.0.1".equals(to.getHost())) return false;
                if ("https".equals(to.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, to));
                    } catch (Exception ignored) {
                        // no browser
                    }
                }
                return true;
            }

            // the dashboard takes a little while to start: ask again until it answers
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                view.loadData("<p style='font:16px sans-serif;padding:24px'>Starting the dashboard…</p>", "text/html", "utf-8");
                view.postDelayed(() -> view.loadUrl(home), 3000);
            }
        });
        setContentView(page);
        page.loadUrl(home);
    }

    @Override
    public void onBackPressed() {
        if (page.canGoBack()) page.goBack();
        else finish();
    }

    @Override
    protected void onDestroy() {
        page.destroy();
        super.onDestroy();
    }
}
