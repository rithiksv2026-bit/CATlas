package app.catlas.student;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.CookieManager;
import java.io.IOException;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Reminders are planned on the phone, so they arrive with CATlas closed and with no internet. */
final class Reminders {
  private static final String CHANNEL = "reminders";
  private static final long MINUTE = 60000;

  /** NotificationChannel arrived in API 26, after the class library that this is compiled against. */
  static void channel(Context context) {
    try {
      Class<?> type = Class.forName("android.app.NotificationChannel");
      Object channel = type.getConstructor(String.class, CharSequence.class, int.class).newInstance(CHANNEL, "Exam and deadline reminders", 4);
      NotificationManager.class.getMethod("createNotificationChannel", type).invoke(manager(context), channel);
    } catch (ReflectiveOperationException ignored) { }
  }
  static boolean allowed(Context context) {
    try { return (Boolean) NotificationManager.class.getMethod("areNotificationsEnabled").invoke(manager(context)); }
    catch (ReflectiveOperationException e) { return true; }
  }
  private static NotificationManager manager(Context context) { return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE); }

  /** Read the saved schedule from CATlas and plan the reminders again from it. */
  static void refresh(final Context any) {
    final Context context = any.getApplicationContext();
    final Store store = new Store(context);
    if (!store.remindersOn()) return;
    String found = null;
    try { found = CookieManager.getInstance().getCookie(Portal.SITE + "/"); } catch (RuntimeException ignored) { }
    final String cookie = found;
    if (cookie == null || store.token() == null) return;
    Api.THREAD.execute(new Runnable() { @Override public void run() {
      try {
        Api.Reply reply = Api.get("/api/v1/events", cookie);
        JSONArray events = reply.body.optJSONArray("events");
        if (!reply.ok() || events == null || store.token() == null) return;
        showDue(context);
        store.reminders(plan(events, System.currentTimeMillis()));
        arm(context);
      } catch (IOException ignored) { }
    } });
  }

  static JSONArray plan(JSONArray events, long now) {
    JSONArray list = new JSONArray();
    for (int i = 0; i < events.length(); i++) {
      JSONObject event = events.optJSONObject(i);
      if (event == null || !event.optString("status").matches("scheduled|moved")) continue;
      String origin = event.optString("origin");
      boolean exam = origin.equals("vtop");
      if (!Portal.known(origin)) continue;
      long target = exam ? at(event.optString("startsOn") + "T" + event.optString("startsAt")) : iso(event.optString("dueAt"));
      if (target <= now) continue;
      int[] leads = exam || origin.equals("lms") ? new int[] {1440, exam ? 60 : 120} : new int[] {120, 30};
      for (int lead : leads) {
        long when = target - lead * MINUTE;
        if (when <= now) continue;
        String course = event.optString("courseTitle", event.optString("courseCode"));
        String title = exam ? course : event.optString("title");
        String place = event.optString("venue");
        if (!event.optString("seatNo").isEmpty()) place += (place.isEmpty() ? "" : ", ") + "seat " + event.optString("seatNo");
        String text = exam ? (event.optString("kind").equals("fat") ? "FAT" : event.optString("kind").equals("cat") ? "CAT" : "Exam") + " at " + clock(target) + (lead == 1440 ? " tomorrow" : "") + (place.isEmpty() ? "" : ", " + place)
            : (origin.equals("lms") ? "Due " : "Closes ") + (lead == 1440 ? "tomorrow at " : "at ") + clock(target) + (course.isEmpty() ? "" : ", " + course);
        try {
          list.put(new JSONObject().put("at", when).put("until", target).put("tag", event.optString("id") + ":" + lead).put("title", title).put("text", text)
              .put("path", exam ? "/exams" : origin.equals("lms") ? "/assignments" : "/quizzes"));
        } catch (JSONException ignored) { }
      }
    }
    return list;
  }
  private static long at(String local) {
    if (!local.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}")) return 0;
    return parse("yyyy-MM-dd'T'HH:mm", local, "Asia/Kolkata");
  }
  private static long iso(String value) {
    if (!value.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z")) return 0;
    return parse("yyyy-MM-dd'T'HH:mm:ss", value.substring(0, 19), "UTC");
  }
  private static long parse(String pattern, String value, String zone) {
    SimpleDateFormat format = new SimpleDateFormat(pattern, Locale.US);
    format.setTimeZone(TimeZone.getTimeZone(zone));
    try { return format.parse(value).getTime(); } catch (ParseException e) { return 0; }
  }
  private static String clock(long at) {
    SimpleDateFormat format = new SimpleDateFormat("h:mm a", Locale.US);
    format.setTimeZone(TimeZone.getTimeZone("Asia/Kolkata"));
    return format.format(new Date(at)).toLowerCase(Locale.US);
  }

  /** One alarm, for whichever reminder is next. */
  static void arm(Context context) {
    JSONArray list = new Store(context).reminders();
    long next = Long.MAX_VALUE;
    for (int i = 0; i < list.length(); i++) next = Math.min(next, list.optJSONObject(i).optLong("at", Long.MAX_VALUE));
    AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    if (next == Long.MAX_VALUE) alarms.cancel(alarm(context)); else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm(context));
  }
  private static PendingIntent alarm(Context context) {
    return PendingIntent.getBroadcast(context, 1, new Intent(context, ReminderReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }
  static synchronized void showDue(Context context) {
    Store store = new Store(context);
    JSONArray list = store.reminders(), rest = new JSONArray();
    long now = System.currentTimeMillis();
    for (int i = 0; i < list.length(); i++) {
      JSONObject item = list.optJSONObject(i);
      if (item.optLong("at") > now) { rest.put(item); continue; }
      // A phone that was off can wake up after the exam has started.
      if (item.optLong("until") > now && store.remindersOn()) show(context, item);
    }
    if (rest.length() != list.length()) store.reminders(rest);
  }
  static void cancel(Context context) { new Store(context).reminders(new JSONArray()); arm(context); manager(context).cancelAll(); }
  static void test(Context context) {
    try { show(context, new JSONObject().put("tag", "test").put("title", "Reminders work").put("text", "CATlas will tell you before exams, assignments and quizzes.").put("path", "/dashboard")); }
    catch (JSONException ignored) { }
  }
  private static void show(Context context, JSONObject item) {
    if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) return;
    channel(context);
    String tag = item.optString("tag");
    Intent open = new Intent(context, MainActivity.class).putExtra("path", item.optString("path")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    Notification.Builder builder = new Notification.Builder(context).setSmallIcon(R.drawable.ic_notification).setColor(0xff0f6152)
        .setContentTitle(item.optString("title")).setContentText(item.optString("text")).setStyle(new Notification.BigTextStyle().bigText(item.optString("text")))
        .setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).setCategory(Notification.CATEGORY_REMINDER)
        .setContentIntent(PendingIntent.getActivity(context, tag.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    try { Notification.Builder.class.getMethod("setChannelId", String.class).invoke(builder, CHANNEL); } catch (ReflectiveOperationException ignored) { }
    manager(context).notify(tag, 1, builder.build());
  }
  private Reminders() {}
}
