package com.mazaj.accounting;

import android.app.Activity;
import android.os.Bundle;
import android.graphics.Color;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceError;
import android.widget.Toast;
import android.content.Intent;
import android.net.Uri;

public class MainActivity extends Activity {
    private static final String APP_URL = "https://hassanmhmoodddd-hub.github.io/Mazaj-accounting/pro/";
    private WebView webView;
    private ProgressBar loadingBar;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(13, 61, 58));
        getWindow().setNavigationBarColor(Color.rgb(13, 61, 58));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings = webView.getSettings();
        // Always fetch the current web app so an outdated cached login module cannot survive an update.
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        webView.clearCache(true);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setTextZoom(100);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        root.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        loadingBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        loadingBar.setMax(100);
        loadingBar.setProgress(0);
        loadingBar.setIndeterminate(false);
        loadingBar.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.rgb(38, 166, 154)));
        loadingBar.setBackgroundColor(Color.rgb(234, 244, 241));
        FrameLayout.LayoutParams barParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            (int) (3 * getResources().getDisplayMetrics().density),
            Gravity.TOP
        );
        root.addView(loadingBar, barParams);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int progress) {
                loadingBar.setProgress(progress);
                loadingBar.setVisibility(progress >= 100 ? View.GONE : View.VISIBLE);
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost() == null ? "" : uri.getHost();
                if (host.equals("hassanmhmoodddd-hub.github.io") || host.endsWith(".supabase.co")) {
                    return false;
                }
                if ("https".equals(uri.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) { }
                    return true;
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    loadingBar.setVisibility(View.GONE);
                    String errorPage = "<!doctype html><html lang='ar' dir='rtl'><head><meta name='viewport' content='width=device-width,initial-scale=1'><meta charset='utf-8'><title>مزاج</title></head><body style='margin:0;padding:28px 20px;background:#f3f7f6;color:#103936;font-family:Tahoma,Arial;text-align:center'><div style='max-width:420px;margin:12vh auto;background:white;padding:28px 20px;border-radius:18px;box-shadow:0 8px 28px #10393618'><div style='font-size:42px'>☕</div><h2>تعذر الاتصال بمزاج</h2><p style='line-height:1.9;color:#526b66'>تحقق من اتصال الإنترنت، ثم أعد المحاولة. بياناتك محفوظة على النظام السحابي.</p><button onclick=\"location.href='https://hassanmhmoodddd-hub.github.io/Mazaj-accounting/pro/'\" style='border:0;border-radius:10px;background:#126b65;color:white;padding:13px 24px;font-size:16px;font-weight:bold'>إعادة المحاولة</button></div></body></html>";
                    view.loadDataWithBaseURL(APP_URL, errorPage, "text/html", "UTF-8", APP_URL);
                }
            }
        });

        setContentView(root);
        if (savedInstanceState == null) {
            webView.loadUrl(APP_URL);
        } else {
            webView.restoreState(savedInstanceState);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
