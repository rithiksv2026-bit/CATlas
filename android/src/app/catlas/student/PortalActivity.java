package app.catlas.student;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup.LayoutParams;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import org.json.JSONObject;

/** VIT's own sign-in page, with a bar that names the site. CATlas reads the portal as soon as the student is in. */
public final class PortalActivity extends Activity {
  private static PortalActivity open;
  static void finishOpen() { if (open != null) { PortalActivity activity = open; open = null; activity.finish(); } }

  private PortalPage page;
  private TextView site;
  private View cover;
  private boolean unknownRetried;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    final Sync sync = Sync.get(this);
    final String source = sync.current();
    // Android can bring this screen back after the app was stopped. There is no sync to continue then.
    if (state != null || !sync.running() || source == null) { finish(); return; }
    finishOpen();
    open = this;

    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackgroundResource(R.color.ink);
    Ui.insets(root);

    LinearLayout bar = new LinearLayout(this);
    bar.setGravity(Gravity.CENTER_VERTICAL);
    TextView close = Ui.button(this, "\u2715");
    close.setContentDescription("Close and stop syncing");
    close.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { cancel(); } });
    LinearLayout titles = new LinearLayout(this);
    titles.setOrientation(LinearLayout.VERTICAL);
    TextView title = Ui.text(this, "Sign in to " + Portal.name(source), 17, Color.WHITE);
    title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
    site = Ui.text(this, "", 13, 0xffb9cbc8);
    titles.addView(title); titles.addView(site);
    bar.addView(close, new LinearLayout.LayoutParams(Ui.dp(this, 52), Ui.dp(this, 56)));
    bar.addView(titles, new LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT, 1));
    if (!source.equals("vtop")) {
      TextView skip = Ui.button(this, "Skip");
      skip.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { sync.skipped(); } });
      bar.addView(skip, new LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, Ui.dp(this, 56)));
    }
    root.addView(bar);

    FrameLayout body = new FrameLayout(this);
    page = new PortalPage(this, source, sync.reader(), sync.context(), new PortalPage.Listener() {
      @Override public void onPage(String host, boolean loading) {
        site.setText(host == null ? "" : loading ? "Loading " + host + "\u2026" : host);
        if (loading) cover.setVisibility(View.GONE);
      }
      @Override public void onReading() { cover.setVisibility(View.VISIBLE); }
      @Override public void onResult(String state, String message, JSONObject upload) {
        // Still on the sign-in page: leave the student to it.
        if (state.equals("signed_out")) { cover.setVisibility(View.GONE); return; }
        if (state.equals("unknown_page")) {
          if (!unknownRetried) { unknownRetried = true; page.load(Portal.home(source, new Store(PortalActivity.this))); }
          return;
        }
        sync.result(state, message, upload);
      }
    });
    body.addView(page.web, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    LinearLayout wait = new LinearLayout(this);
    wait.setOrientation(LinearLayout.VERTICAL);
    wait.setGravity(Gravity.CENTER);
    wait.setBackgroundResource(R.color.ink);
    wait.setClickable(true);
    wait.addView(new ProgressBar(this));
    TextView note = Ui.text(this, "You're signed in. Reading " + Portal.name(source) + "\u2026", 17, Color.WHITE);
    note.setPadding(0, Ui.dp(this, 16), 0, 0);
    wait.addView(note);
    cover = wait;
    cover.setVisibility(View.GONE);
    body.addView(cover, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    root.addView(body, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1));
    setContentView(root);
    page.load(Portal.signIn(source, new Store(this)));
  }

  private void cancel() { open = null; finish(); Sync.get(this).cancelled(); }
  @SuppressWarnings("deprecation")
  @Override public void onBackPressed() {
    if (page != null && page.web.canGoBack() && cover.getVisibility() != View.VISIBLE) page.web.goBack(); else cancel();
  }
  @Override protected void onDestroy() {
    if (page != null) { page.close(); page = null; }
    if (open == this) { open = null; Sync.get(this).cancelled(); }
    super.onDestroy();
  }
}
