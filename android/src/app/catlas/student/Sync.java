package app.catlas.student;

import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Reads the portals one after another. Each is tried out of sight first, with the sign-in that this app already has.
 * Only when a portal has signed the student out, and they asked for this sync, does its sign-in page open.
 * Everything here runs on the main thread except the calls to CATlas.
 */
final class Sync {
  interface Listener { void onStatus(); void onFinished(JSONObject result); }
  private static Sync instance;
  static Sync get(Context context) { if (instance == null) instance = new Sync(context.getApplicationContext()); return instance; }

  private static final long LOAD_MS = 45000, READ_MS = 150000;
  private final Context app;
  private final Store store;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final ArrayDeque<String> queue = new ArrayDeque<String>();
  private final List<Runnable> waiting = new ArrayList<Runnable>();
  private MainActivity screen;
  private Listener listener;
  private boolean running, interactive, chosen;
  private String current, reader;
  private JSONObject context = new JSONObject(), outcome = new JSONObject();
  private PortalPage hidden;
  private boolean visible;
  private int step;

  private Sync(Context app) { this.app = app; store = new Store(app); }

  void attach(MainActivity activity, Listener next) { screen = activity; listener = next; }
  void detach(MainActivity activity) { if (screen == activity) { screen = null; listener = null; } }
  boolean running() { return running; }
  String current() { return current; }
  String reader() { return reader; }
  JSONObject context() { return context; }

  /** @param asked portals that the student picked by name; null means all of them. */
  void start(List<String> asked, boolean interactive, Runnable done) {
    if (done != null) waiting.add(done);
    if (running) { this.interactive |= interactive; return; }
    if (store.token() == null) { finish("Link this phone to CATlas first."); return; }
    running = true; this.interactive = interactive; chosen = asked != null; outcome = new JSONObject();
    queue.clear();
    for (String source : Portal.ALL) if (asked == null || asked.contains(source)) queue.add(source);
    if (reader != null) { next(); return; }
    Api.THREAD.execute(new Runnable() { @Override public void run() {
      String found;
      try { found = Api.reader(); }
      catch (IOException e) { try { found = Api.text(app.getAssets().open("reader.js")); } catch (IOException impossible) { found = ""; } }
      final String script = found;
      main.post(new Runnable() { @Override public void run() { reader = script; next(); } });
    } });
  }

  private void next() {
    closeHidden();
    visible = false;
    current = queue.poll();
    final int now = ++step;
    if (current == null) { finish(null); return; }
    state("reading", null, null);
    final String token = store.token();
    Api.THREAD.execute(new Runnable() { @Override public void run() {
      Api.Reply got = null;
      try { got = Api.post("context", new JSONObject(), token); } catch (IOException ignored) { }
      final Api.Reply reply = got;
      main.post(new Runnable() { @Override public void run() {
        if (now != step) return;
        if (reply == null) { queue.clear(); done("failed", null, "CATlas is not reachable. Check your connection and try again."); return; }
        if (reply.status == 401) { store.dropToken(); queue.clear(); done("failed", null, "This phone was unlinked. Tap Sync again to link it."); return; }
        context = reply.body;
        openHidden(now);
      } });
    } });
  }

  private void openHidden(final int now) {
    try { hidden = new PortalPage(app, current, reader, context, new PortalPage.Listener() {
      @Override public void onPage(String host, boolean loading) { }
      @Override public void onReading() { limit(now, READ_MS); }
      @Override public void onResult(String state, String message, JSONObject upload) { result(state, message, upload); }
    }); } catch (RuntimeException noWebView) { queue.clear(); done("failed", null, "Android System WebView is missing or updating. Update it in the Play Store, then try again."); return; }
    hidden.web.layout(0, 0, 1080, 1920);
    hidden.web.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY));
    limit(now, LOAD_MS);
    hidden.load(Portal.home(current, store));
  }
  private void limit(final int now, long after) {
    main.removeCallbacksAndMessages(this);
    main.postAtTime(new Runnable() { @Override public void run() {
      if (now == step && !visible) done("failed", null, Portal.name(current) + " took too long to answer. Try again in a few minutes.");
    } }, this, android.os.SystemClock.uptimeMillis() + after);
  }

  /** A result from the hidden page or from the sign-in screen. */
  void result(String state, String message, JSONObject upload) {
    if (current == null) return;
    if (state.equals("read") && upload != null) { save(upload); return; }
    if (state.equals("signed_out") || state.equals("unknown_page")) {
      boolean ask = interactive && screen != null && screen.inFront() && (chosen || !store.skipped(current));
      if (!visible && ask) { showSignIn(); return; }
      done("signed_out", null, null);
      return;
    }
    done("failed", null, message != null ? message : Portal.name(current) + " could not be read. Try again.");
  }
  private void showSignIn() {
    closeHidden();
    visible = true;
    main.removeCallbacksAndMessages(this);
    state("signed_out", null, null);
    screen.startActivity(new Intent(screen, PortalActivity.class));
  }
  void skipped() { if (current != null) { store.skip(current, true); done("signed_out", null, null); } }
  /** The student closed the sign-in screen, so they are not asked for the next portal either. */
  void cancelled() { if (running && visible) { queue.clear(); done("signed_out", null, null); } }

  private void save(final JSONObject upload) {
    closeHidden();
    main.removeCallbacksAndMessages(this);
    final int now = step;
    final String source = current, token = store.token();
    Api.THREAD.execute(new Runnable() { @Override public void run() {
      Api.Reply got = null;
      try { got = Api.post("ingest", upload, token); } catch (IOException ignored) { }
      final Api.Reply reply = got;
      main.post(new Runnable() { @Override public void run() {
        if (now != step) return;
        if (reply == null) done("failed", null, "CATlas is not reachable. Your last saved data is unchanged.");
        else if (!reply.ok()) done("failed", null, reply.message("CATlas could not save this update. Try again."));
        else {
          store.skip(source, false);
          if (source.equals("vitol") && "vitol".equals(Portal.sourceOf(upload.optString("host")))) store.vitolHost(upload.optString("host"));
          done(upload.optBoolean("partial") ? "partial" : "synced", reply.body.optInt("received"), upload.optString("note", null));
        }
      } });
    } });
  }

  private void done(String state, Integer count, String message) {
    main.removeCallbacksAndMessages(this);
    try { outcome.put(current, state); if (state.equals("failed")) outcome.put("message", message); } catch (JSONException ignored) { }
    state(state, count, message);
    PortalActivity.finishOpen();
    next();
  }
  private void state(String state, Integer count, String message) {
    store.portal(current, state, count, message);
    if (listener != null) listener.onStatus();
  }
  private void closeHidden() { if (hidden != null) { hidden.close(); hidden = null; } }

  private void finish(String problem) {
    running = false; current = null;
    if (problem != null) try { outcome.put("message", problem); } catch (JSONException ignored) { }
    if (listener != null) { listener.onStatus(); listener.onFinished(outcome); }
    Reminders.refresh(app);
    RefreshJob.schedule(app);
    List<Runnable> all = new ArrayList<Runnable>(waiting);
    waiting.clear();
    for (Runnable each : all) each.run();
  }
  /** Signing out of CATlas ends any read that is still going. */
  void stop() {
    if (!running) return;
    queue.clear(); step++; closeHidden(); main.removeCallbacksAndMessages(this); PortalActivity.finishOpen();
    visible = false; finish(null);
  }
  static List<String> list(JSONArray array) {
    if (array == null) return null;
    List<String> found = new ArrayList<String>();
    for (int i = 0; i < array.length(); i++) if (Portal.known(array.optString(i))) found.add(array.optString(i));
    return found;
  }
}
