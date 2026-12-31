package app.catlas.student;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** Calls to CATlas itself. Never use on the main thread. */
final class Api {
  static final ExecutorService THREAD = Executors.newSingleThreadExecutor();

  static final class Reply {
    final int status; final JSONObject body; final String text;
    Reply(int status, String text) {
      this.status = status; this.text = text;
      JSONObject parsed;
      try { parsed = new JSONObject(text); } catch (JSONException e) { parsed = new JSONObject(); }
      body = parsed;
    }
    boolean ok() { return status >= 200 && status < 300; }
    String message(String fallback) { String m = body.optString("message", ""); return m.isEmpty() ? fallback : m; }
  }

  static Reply post(String path, JSONObject body, String token) throws IOException {
    HttpURLConnection connection = open("/api/v1/companion/" + path);
    try {
      byte[] data = body.toString().getBytes("UTF-8");
      connection.setRequestMethod("POST");
      connection.setDoOutput(true);
      connection.setFixedLengthStreamingMode(data.length);
      connection.setRequestProperty("Content-Type", "application/json");
      if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
      connection.getOutputStream().write(data);
      return read(connection);
    } finally { connection.disconnect(); }
  }
  static Reply get(String path, String cookie) throws IOException {
    HttpURLConnection connection = open(path);
    try {
      if (cookie != null) connection.setRequestProperty("Cookie", cookie);
      return read(connection);
    } finally { connection.disconnect(); }
  }
  /** The site's copy of the portal reader, so that a VTOP layout change does not need a new app version. */
  static String reader() throws IOException {
    Reply reply = get("/catlas-app-reader.js", null);
    // An unknown path can come back as an HTML page.
    if (!reply.ok() || !reply.text.startsWith("/*catlas-app-reader:1*/")) throw new IOException("no reader");
    return reply.text;
  }

  private static HttpURLConnection open(String path) throws IOException {
    HttpURLConnection connection = (HttpURLConnection) new URL(Portal.SITE + path).openConnection();
    connection.setConnectTimeout(15000);
    connection.setReadTimeout(45000);
    connection.setInstanceFollowRedirects(false);
    return connection;
  }
  private static Reply read(HttpURLConnection connection) throws IOException {
    int status = connection.getResponseCode();
    InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
    return new Reply(status, in == null ? "" : text(in));
  }
  static String text(InputStream in) throws IOException {
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buffer = new byte[16384];
      for (int n; (n = in.read(buffer)) > 0; ) {
        out.write(buffer, 0, n);
        if (out.size() > 8 * 1024 * 1024) throw new IOException("too large");
      }
      return out.toString("UTF-8");
    } finally { in.close(); }
  }
  private Api() {}
}
