package app.catlas.student;

import android.content.Context;
import android.graphics.Color;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.TextView;

final class Ui {
  static int dp(Context context, int value) { return Math.round(value * context.getResources().getDisplayMetrics().density); }
  static TextView text(Context context, String value, int size, int color) {
    TextView view = new TextView(context);
    view.setText(value);
    view.setTextSize(TypedValue.COMPLEX_UNIT_SP, size);
    view.setTextColor(color);
    return view;
  }
  static TextView button(Context context, String label) {
    TextView view = text(context, label, 17, Color.WHITE);
    view.setGravity(Gravity.CENTER);
    view.setPadding(dp(context, 16), 0, dp(context, 16), 0);
    view.setClickable(true);
    view.setFocusable(true);
    TypedValue ripple = new TypedValue();
    context.getTheme().resolveAttribute(android.R.attr.selectableItemBackground, ripple, true);
    view.setBackgroundResource(ripple.resourceId);
    return view;
  }
  /** Newer phones draw apps behind the status bar, navigation bar and keyboard. Keep the page clear of all three. */
  static void insets(View root) {
    root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
      @SuppressWarnings("deprecation")
      @Override public WindowInsets onApplyWindowInsets(View view, WindowInsets insets) {
        view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
        return insets.consumeSystemWindowInsets();
      }
    });
  }
  private Ui() {}
}
