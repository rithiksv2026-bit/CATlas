package app.catlas.student;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

/** One portal in one browser view. When a signed-in page loads, the reader runs in it and reports once. */
final class PortalPage {
  interface Listener {
    void onPage(String host, boolean loading);
    void onReading();
    /** state: signed_out, unknown_page, failed or read. */
    void onResult(String state, String message, JSONObject upload);
  }

  final WebView web;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final String source, reader;
  private final JSONObject context;
  private Listener listener;
  /** Frames inside a portal page can see the bridge too, so a report counts only with the key given to this page's reader. */
  private String key = "";
  private int page;

  @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
  PortalPage(final Context viewContext, String source, String reader, JSONObject context, Listener listener) {
    this.source = source; this.reader = reader; this.context = context; this.listener = listener;
    web = new WebView(viewContext);
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setUseWideViewPort(true);
    settings.setLoadWithOverviewMode(true);
    settings.setBuiltInZoomControls(true);
    settings.setDisplayZoomControls(false);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    // reCAPTCHA runs in a frame from google.com and needs its own cookies there.
    CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
    web.addJavascriptInterface(new Bridge(), "CATlasPortal");
    web.setWebChromeClient(new WebChromeClient());
    web.setWebViewClient(new Client());
  }

  void load(String url) { web.loadUrl(url); }
  void close() {
    listener = null; page++; key = "";
    main.removeCallbacksAndMessages(null);
    web.stopLoading();
    web.removeJavascriptInterface("CATlasPortal");
    web.destroy();
  }

  /** Reported after the current callback, because the answer can destroy this view. */
  private void fail(final String message) {
    main.post(new Runnable() { @Override public void run() { if (listener != null) listener.onResult("failed", message, null); } });
  }

  private void read(int forPage) {
    if (listener == null || forPage != page) return;
    if (!source.equals(Portal.sourceOf(Portal.host(web.getUrl())))) return;
    key = UUID.randomUUID().toString();
    try {
      JSONObject given = new JSONObject().put("key", key).put("source", source)
          .put("calendarDue", context.optBoolean("calendarDue")).put("timetable", context.opt("timetable"));
      web.evaluateJavascript("(function(__catlas){" + reader + "\n})(" + given + ")", null);
    } catch (JSONException ignored) { }
  }

  private final class Bridge {
    @JavascriptInterface public void post(final String from, final String json) {
      main.post(new Runnable() { @Override public void run() {
        if (listener == null || from == null || !from.equals(key)) return;
        try {
          JSONObject message = new JSONObject(json);
          String state = message.getString("state");
          if (state.equals("reading")) { listener.onReading(); return; }
          key = "";
          listener.onResult(state, message.optString("message", null), message.optJSONObject("upload"));
        } catch (JSONException e) { listener.onResult("failed", null, null); }
      } });
    }
  }

  private final class Client extends WebViewClient {
    @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
      page++; key = "";
      if (listener != null) listener.onPage(Portal.host(url), true);
    }
    @Override public void onPageFinished(WebView view, String url) {
      if (listener == null) return;
      listener.onPage(Portal.host(url), false);
      CookieManager.getInstance().flush();
      final int now = page;
      // Sign-in pages often redirect at once. Read only a page that stays.
      main.postDelayed(new Runnable() { @Override public void run() { read(now); } }, 400);
    }
    @SuppressWarnings("deprecation")
    @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
      Uri uri = Uri.parse(url);
      if ("https".equals(uri.getScheme()) && Portal.university(uri.getHost())) return false;
      if ("http".equals(uri.getScheme()) && Portal.university(uri.getHost())) { view.loadUrl("https" + url.substring(4)); return true; }
      Links.open(view.getContext(), url);
      return true;
    }
    @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
      if (request.isForMainFrame() && listener != null) { page++; key = ""; fail(Portal.name(source) + " could not be reached. Check your connection and try again."); }
    }
    @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
      if (Tls.trusted(view.getContext(), error)) { handler.proceed(); return; }
      handler.cancel();
      if (listener != null && source.equals(Portal.sourceOf(Portal.host(error.getUrl())))) fail(Portal.name(source) + " did not give a secure connection, so CATlas stopped.");
    }
    // Added in API 26, after the class library that this is compiled against.
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
      fail("Your phone closed " + Portal.name(source) + " to free memory. Try again.");
      return true;
    }
  }
}
