package app.catlas.student;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Private to this app and left out of backups. It holds no VIT password: students type those on VIT's own pages. */
final class Store {
  private final SharedPreferences prefs;
  Store(Context context) { prefs = context.getApplicationContext().getSharedPreferences("catlas", Context.MODE_PRIVATE); }

  String token() { return prefs.getString("token", null); }
  void link(String token) { prefs.edit().putString("token", token).remove("portals").remove("skipped").apply(); }
  void dropToken() { prefs.edit().remove("token").apply(); }
  void clear() { prefs.edit().clear().apply(); }

  synchronized JSONObject portals() {
    try { return new JSONObject(prefs.getString("portals", "{}")); } catch (JSONException e) { return new JSONObject(); }
  }
  /** Keeps the time and size of the last good read when a later one fails. */
  synchronized void portal(String source, String state, Integer count, String message) {
    try {
      JSONObject all = portals(), old = all.optJSONObject(source), next = new JSONObject();
      long now = System.currentTimeMillis();
      if (old != null && old.has("syncedAt")) next.put("syncedAt", old.getLong("syncedAt"));
      if (old != null && old.has("count")) next.put("count", old.getInt("count"));
      if (count != null) next.put("syncedAt", now).put("count", count.intValue());
      next.put("state", state).put("at", now);
      if (message != null && !message.isEmpty()) next.put("message", message);
      all.put(source, next);
      prefs.edit().putString("portals", all.toString()).apply();
    } catch (JSONException ignored) { }
  }
  long syncedAt(String source) { JSONObject p = portals().optJSONObject(source); return p == null ? 0 : p.optLong("syncedAt", 0); }
  String state(String source) { JSONObject p = portals().optJSONObject(source); return p == null ? "" : p.optString("state"); }

  boolean skipped(String source) { return prefs.getString("skipped", "").contains(source); }
  void skip(String source, boolean on) {
    String rest = prefs.getString("skipped", "").replace(source + ",", "");
    prefs.edit().putString("skipped", on ? rest + source + "," : rest).apply();
  }

  String vitolHost() { return prefs.getString("vitolHost", "vitolcc.vit.ac.in"); }
  void vitolHost(String host) { prefs.edit().putString("vitolHost", host).apply(); }

  boolean remindersOn() { return prefs.getBoolean("reminders", true); }
  void remindersOn(boolean on) { prefs.edit().putBoolean("reminders", on).apply(); }
  synchronized JSONArray reminders() {
    try { return new JSONArray(prefs.getString("reminderList", "[]")); } catch (JSONException e) { return new JSONArray(); }
  }
  synchronized void reminders(JSONArray list) { prefs.edit().putString("reminderList", list.toString()).apply(); }

  boolean askedForNotifications() { return prefs.getBoolean("asked", false); }
  void askedForNotifications(boolean asked) { prefs.edit().putBoolean("asked", asked).apply(); }

  JSONObject status() {
    JSONObject status = new JSONObject();
    try { status.put("linked", token() != null).put("portals", portals()); } catch (JSONException ignored) { }
    return status;
  }
}
