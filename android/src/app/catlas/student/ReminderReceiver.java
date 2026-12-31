package app.catlas.student;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The next reminder is due, or the phone restarted and forgot its alarms. */
public final class ReminderReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context context, Intent intent) { Reminders.showDue(context); Reminders.arm(context); }
}
