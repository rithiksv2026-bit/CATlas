package app.catlas.student;

import android.content.Context;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Bundle;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/**
 * VTOP's server leaves its intermediate certificate out, which some phones report as untrusted. Supply that public
 * certificate and let the phone's own trust store decide. Name, dates and signature must all still be right.
 */
final class Tls {
  static boolean trusted(Context context, SslError error) {
    try {
      String host = Portal.host(error.getUrl());
      if (error.getPrimaryError() != SslError.SSL_UNTRUSTED || !Portal.university(host)) return false;
      Bundle saved = SslCertificate.saveState(error.getCertificate());
      byte[] bytes = saved == null ? null : saved.getByteArray("x509-certificate");
      if (bytes == null) return false;
      CertificateFactory factory = CertificateFactory.getInstance("X.509");
      X509Certificate leaf = (X509Certificate) factory.generateCertificate(new ByteArrayInputStream(bytes));
      leaf.checkValidity();
      if (!names(leaf, host)) return false;
      X509Certificate intermediate;
      InputStream in = context.getResources().openRawResource(R.raw.sectigo_intermediate);
      try { intermediate = (X509Certificate) factory.generateCertificate(in); } finally { in.close(); }
      TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
      trust.init((KeyStore) null);
      for (TrustManager manager : trust.getTrustManagers()) {
        if (!(manager instanceof X509TrustManager)) continue;
        ((X509TrustManager) manager).checkServerTrusted(new X509Certificate[] {leaf, intermediate}, leaf.getPublicKey().getAlgorithm());
        return true;
      }
      return false;
    } catch (Exception e) { return false; }
  }
  private static boolean names(X509Certificate leaf, String host) throws Exception {
    Collection<List<?>> entries = leaf.getSubjectAlternativeNames();
    if (entries == null) return false;
    for (List<?> entry : entries) {
      if (!Integer.valueOf(2).equals(entry.get(0))) continue;
      String name = String.valueOf(entry.get(1)).toLowerCase(Locale.ROOT);
      if (name.equals(host)) return true;
      int dot = host.indexOf('.');
      if (name.startsWith("*.") && dot > 0 && name.substring(1).equals(host.substring(dot))) return true;
    }
    return false;
  }
  private Tls() {}
}
