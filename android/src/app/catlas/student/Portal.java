package app.catlas.student;

import android.net.Uri;

/** The three university portals, and the only site that CATlas itself runs on. */
final class Portal {
  static final String SITE = "https://catalystcc.vercel.app";
  static final String SITE_HOST = "catalystcc.vercel.app";
  static final String[] ALL = {"vtop", "lms", "vitol"};

  static String name(String source) { return "vtop".equals(source) ? "VTOP" : "lms".equals(source) ? "LMS" : "VITOL"; }
  static String home(String source, Store store) {
    return "vtop".equals(source) ? "https://vtopcc.vit.ac.in/vtop/content"
        : "lms".equals(source) ? "https://lms.vit.ac.in/my/" : "https://" + store.vitolHost() + "/my/";
  }
  static String signIn(String source, Store store) {
    return "vtop".equals(source) ? "https://vtopcc.vit.ac.in/vtop/open/page" : home(source, store);
  }
  static String sourceOf(String host) {
    if (host == null) return null;
    if (host.equals("vtopcc.vit.ac.in")) return "vtop";
    if (host.equals("lms.vit.ac.in")) return "lms";
    return host.matches("vitolcc[12]?\\.vit\\.ac\\.in") ? "vitol" : null;
  }
  static boolean known(String source) { return "vtop".equals(source) || "lms".equals(source) || "vitol".equals(source); }
  static String host(String url) { return url == null ? null : Uri.parse(url).getHost(); }
  static boolean university(String host) { return host != null && (host.equals("vit.ac.in") || host.endsWith(".vit.ac.in")); }
  static boolean isSite(String url) {
    Uri uri = url == null ? null : Uri.parse(url);
    return uri != null && "https".equals(uri.getScheme()) && SITE_HOST.equals(uri.getHost()) && uri.getPort() == -1 && uri.getUserInfo() == null;
  }
  private Portal() {}
}
