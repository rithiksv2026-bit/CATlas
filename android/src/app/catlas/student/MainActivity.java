package app.catlas.student;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup.LayoutParams;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/** The CATlas screens, with a bridge for the things that a web page cannot do: read portals and set reminders. */
public final class MainActivity extends Activity implements Sync.Listener {
  static final int VERSION = 1;
  private static final String NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS";
  private WebView web;
  private FrameLayout root;
  private View problem;
  private Store store;
  private boolean inFront;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    store = new Store(this);
    root = new FrameLayout(this);
    root.setBackgroundResource(R.color.ink);
    Ui.insets(root);
    setContentView(root);
    Sync.get(this).attach(this, this);
    Reminders.channel(this);
    RefreshJob.schedule(this);
    show(path(getIntent()));
  }
  private static String path(Intent intent) {
    String path = intent == null ? null : intent.getStringExtra("path");
    return path != null && path.matches("/[a-z-]{1,30}") ? path : "/";
  }

  @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
  private void show(String path) {
    root.removeAllViews();
    try { web = new WebView(this); }
    catch (RuntimeException noWebView) { message("CATlas needs Android System WebView. Update it in the Play Store, then open CATlas again."); return; }
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    web.setBackgroundColor(Color.rgb(18, 40, 45));
    web.addJavascriptInterface(new Bridge(), "CATlasNative");
    web.setWebChromeClient(new WebChromeClient());
    web.setWebViewClient(new Client());
    web.setDownloadListener(new DownloadListener() {
      @Override public void onDownloadStart(String url, String agent, String disposition, String type, long length) { Links.open(MainActivity.this, url); }
    });
    root.addView(web, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    web.loadUrl(Portal.SITE + path);
  }
  private void message(String text) {
    if (problem != null) root.removeView(problem);
    LinearLayout box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setGravity(Gravity.CENTER);
    box.setBackgroundResource(R.color.ink);
    box.setClickable(true);
    int pad = Ui.dp(this, 32);
    box.setPadding(pad, pad, pad, pad);
    TextView words = Ui.text(this, text, 18, Color.WHITE);
    words.setGravity(Gravity.CENTER);
    TextView retry = Ui.button(this, "Try again");
    retry.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
    retry.setTextColor(0xff64d3bb);
    retry.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { problem = null; if (web != null) web.destroy(); show("/"); } });
    box.addView(words);
    box.addView(retry, new LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, Ui.dp(this, 64)));
    problem = box;
    root.addView(box, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
  }

  boolean inFront() { return inFront; }
  @Override protected void onResume() { super.onResume(); inFront = true; if (web != null) web.onResume(); onStatus(); }
  @Override protected void onPause() { inFront = false; CookieManager.getInstance().flush(); super.onPause(); }
  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    if (web != null && intent.hasExtra("path")) web.loadUrl(Portal.SITE + path(intent));
  }
  @SuppressWarnings("deprecation")
  @Override public void onBackPressed() { if (web != null && problem == null && web.canGoBack()) web.goBack(); else moveTaskToBack(true); }
  @Override protected void onDestroy() {
    Sync.get(this).detach(this);
    if (web != null) { web.destroy(); web = null; }
    super.onDestroy();
  }

  private void tell(String type, String name, Object value) {
    if (web == null || !Portal.isSite(web.getUrl())) return;
    try {
      JSONObject message = new JSONObject().put("from", "catlas-connect").put("type", type).put(name, value);
      web.evaluateJavascript("window.postMessage(" + message + ",location.origin)", null);
    } catch (JSONException ignored) { }
  }
  @Override public void onStatus() { tell("status", "status", store.status()); }
  @Override public void onFinished(JSONObject result) { tell("sync-finished", "outcome", result); askForNotifications(false); }
  private void reminders() {
    try { tell("reminders", "reminders", new JSONObject().put("on", store.remindersOn()).put("allowed", Reminders.allowed(this)).put("planned", store.reminders().length())); }
    catch (JSONException ignored) { }
  }

  private void askForNotifications(boolean again) {
    if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
    // Ask once, when there is something to be reminded of. After that, only from Settings.
    if (!again && (store.askedForNotifications() || !store.remindersOn() || store.syncedAt("vtop") + store.syncedAt("lms") + store.syncedAt("vitol") == 0 || !inFront)) return;
    if (again && store.askedForNotifications() && !shouldShowRequestPermissionRationale(NOTIFICATIONS)) {
      startActivity(new Intent("android.settings.APP_NOTIFICATION_SETTINGS").putExtra("android.provider.extra.APP_PACKAGE", getPackageName()));
      return;
    }
    store.askedForNotifications(true);
    requestPermissions(new String[] {NOTIFICATIONS}, 1);
  }
  @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) { reminders(); }

  private void pair(final String code) {
    final String previous = store.token();
    Api.THREAD.execute(new Runnable() { @Override public void run() {
      final JSONObject result = new JSONObject();
      try {
        String label = ("CATlas app on " + Build.MODEL).replaceAll("[^A-Za-z0-9_ .()/-]", "");
        Api.Reply reply = Api.post("claim", new JSONObject().put("code", code).put("label", label.substring(0, Math.min(60, label.length()))), null);
        String token = reply.body.optString("token", "");
        if (reply.ok() && !token.isEmpty()) {
          store.link(token);
          result.put("success", true);
          if (previous != null) Api.post("unlink", new JSONObject(), previous);
        } else result.put("success", false).put("message", reply.message("CATlas could not link this phone. Try again."));
      } catch (IOException | JSONException e) {
        try { if (!result.has("success")) result.put("success", false).put("message", "CATlas is not reachable. Check your connection and try again."); } catch (JSONException ignored) { }
      }
      runOnUiThread(new Runnable() { @Override public void run() { onStatus(); tell("paired", "result", result); } });
    } });
  }
  private void unlink() {
    final String token = store.token();
    Sync.get(this).stop();
    store.clear();
    Reminders.cancel(this);
    // Leave no portal sign-in behind for the next person who uses this phone.
    CookieManager cookies = CookieManager.getInstance();
    for (String url : new String[] {"https://vtopcc.vit.ac.in/vtop/", "https://vtopcc.vit.ac.in/", "https://lms.vit.ac.in/", "https://vitolcc.vit.ac.in/", "https://vitolcc1.vit.ac.in/", "https://vitolcc2.vit.ac.in/"}) {
      String found = cookies.getCookie(url);
      if (found == null) continue;
      for (String each : found.split(";")) {
        String name = each.split("=", 2)[0].trim();
        for (String at : new String[] {"/", "/vtop", "/vtop/"}) {
          cookies.setCookie(url, name + "=; Max-Age=0; Path=" + at + "; Secure");
          cookies.setCookie(url, name + "=; Max-Age=0; Path=" + at + "; Domain=vit.ac.in; Secure");
        }
      }
    }
    cookies.flush();
    if (token != null) Api.THREAD.execute(new Runnable() { @Override public void run() {
      try { Api.post("unlink", new JSONObject(), token); } catch (IOException ignored) { }
    } });
    onStatus();
  }

  private final class Bridge {
    @JavascriptInterface public int version() { return VERSION; }
    @JavascriptInterface public void post(final String json) {
      runOnUiThread(new Runnable() { @Override public void run() {
        // Only CATlas itself may use the bridge.
        if (web == null || !Portal.isSite(web.getUrl())) return;
        JSONObject message;
        try { message = new JSONObject(json); } catch (JSONException e) { return; }
        String type = message.optString("type");
        if (type.equals("status")) onStatus();
        else if (type.equals("sync")) Sync.get(MainActivity.this).start(Sync.list(message.optJSONArray("sources")), true, null);
        else if (type.equals("pair")) pair(message.optString("code"));
        else if (type.equals("unlink")) unlink();
        else if (type.equals("reminders")) {
          if (message.has("on")) {
            store.remindersOn(message.optBoolean("on"));
            if (message.optBoolean("on")) { askForNotifications(true); Reminders.refresh(MainActivity.this); } else Reminders.cancel(MainActivity.this);
          }
          reminders();
        } else if (type.equals("test-reminder")) Reminders.test(MainActivity.this);
      } });
    }
  }

  private final class Client extends WebViewClient {
    @SuppressWarnings("deprecation")
    @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
      if (Portal.isSite(url)) return false;
      Links.open(MainActivity.this, url);
      return true;
    }
    @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
      if (request.isForMainFrame()) message("CATlas could not connect. Check your internet and try again.");
    }
    // Added in API 26, after the class library that this is compiled against.
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
      if (view != web) return true;
      web.destroy(); web = null;
      if (inFront) show("/"); else finish();
      return true;
    }
  }
}
