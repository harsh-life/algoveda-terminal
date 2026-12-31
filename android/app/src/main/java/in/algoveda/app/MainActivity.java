package in.algoveda.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.Window;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceResponse;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Algoveda on the phone. The screens are inside the app (assets/) and are served to its web view under an address of
 * its own, so nothing is fetched from a website; only the account database is reached over the internet.
 */
public class MainActivity extends Activity {
    private static final String HOME = "https://app.algoveda.local/";
    private WebView page;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Window window = getWindow();
        window.setStatusBarColor(0xff07090f);
        window.setNavigationBarColor(0xff0c101c);
        page = new WebView(this);
        page.setFitsSystemWindows(true);
        page.setBackgroundColor(0xff07090f);
        WebSettings s = page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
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

            // a story or filing opens in the browser
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri to = request.getUrl();
                if (to.toString().startsWith(HOME)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, to)); } catch (Exception ignored) { }
                return true;
            }
        });
        setContentView(page);
        page.loadUrl(HOME);
    }

    @Override
    public void onBackPressed() {
        page.evaluateJavascript("window.goBack ? window.goBack() : false", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }
}
