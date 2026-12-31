package app.catlas.student;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

final class Links {
  /** Other sites open in the phone's own browser, never inside CATlas. */
  static void open(Context context, String url) {
    String scheme = Uri.parse(url).getScheme();
    if (!"https".equals(scheme) && !"http".equals(scheme) && !"mailto".equals(scheme)) return;
    try {
      context.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    } catch (ActivityNotFoundException ignored) { }
  }
  private Links() {}
}
