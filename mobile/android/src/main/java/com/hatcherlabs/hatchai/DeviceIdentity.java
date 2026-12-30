package com.hatcherlabs.hatchai;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.ClientCertRequest;
import java.io.File;
import java.io.FileOutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Date;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManager;
import javax.net.ssl.X509ExtendedKeyManager;
import java.security.Principal;
import java.net.Socket;
import java.security.spec.ECGenParameterSpec;
import javax.net.ssl.SSLContext;
import javax.security.auth.x500.X500Principal;

// Only the dedicated private build has a configured origin. The app creates its
// key on the phone and exports just the public certificate for enrollment.
final class DeviceIdentity {
    private static final String ALIAS = "hatch-personal-device";
    private static final String ALERTS = "hatch-personal-alerts";
    private static KeyStore store() throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        return keys;
    }

    static synchronized String prepare(Context context) throws Exception {
        KeyStore keys = store();
        if (!keys.containsAlias(ALIAS)) {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA", "AndroidKeyStore");
            long now = System.currentTimeMillis();
            generator.initialize(new KeyGenParameterSpec.Builder(ALIAS,
                    KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                .setCertificateSubject(new X500Principal("CN=HatchAI Android"))
                .setCertificateNotBefore(new Date(now - 86400000L))
                .setCertificateNotAfter(new Date(now + 3L * 365 * 86400000))
                .setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
                .build());
            generator.generateKeyPair();
        }
        return exportPublic(context, keys, ALIAS, "hatch-client.pem");
    }

    // Conscrypt signs a precomputed TLS digest. Keep this identity independent
    // of the WebView owner key and enroll it for the count endpoint only.
    static synchronized String prepareAlerts(Context context) throws Exception {
        KeyStore keys = store();
        if (!keys.containsAlias(ALERTS)) {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", "AndroidKeyStore");
            long now = System.currentTimeMillis();
            generator.initialize(new KeyGenParameterSpec.Builder(ALERTS,
                    KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                .setCertificateSubject(new X500Principal("CN=HatchAI Alerts"))
                .setCertificateNotBefore(new Date(now - 86400000L))
                .setCertificateNotAfter(new Date(now + 3L * 365 * 86400000))
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256,
                    KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                .build());
            generator.generateKeyPair();
        }
        return exportPublic(context, keys, ALERTS, "hatch-alerts.pem");
    }

    private static String exportPublic(Context context, KeyStore keys, String alias, String filename) throws Exception {
        X509Certificate cert = (X509Certificate) keys.getCertificate(alias);
        cert.verify(cert.getPublicKey());
        cert.checkValidity();
        byte[] der = cert.getEncoded();
        String pem = "-----BEGIN CERTIFICATE-----\n" + Base64.encodeToString(der, Base64.DEFAULT)
                + "-----END CERTIFICATE-----\n";
        File folder = context.getExternalFilesDir(null);
        if (folder == null) throw new IllegalStateException();
        try (FileOutputStream out = new FileOutputStream(new File(folder,filename))) {
            out.write(pem.getBytes(StandardCharsets.US_ASCII));
        }
        StringBuilder id = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(der)) id.append(String.format("%02X", b));
        return id.toString();
    }

    static void respond(Context context, String origin, ClientCertRequest request) {
        try {
            URI uri = URI.create(origin);
            if (origin.equals(context.getString(R.string.private_origin)) &&
                    uri.getHost().equalsIgnoreCase(request.getHost()) &&
                    (uri.getPort() == -1 ? 443 : uri.getPort()) == request.getPort()) {
                KeyStore keys = store();
                request.proceed((PrivateKey) keys.getKey(ALIAS, null),
                    new X509Certificate[]{(X509Certificate) keys.getCertificate(ALIAS)});
                return;
            }
        } catch (Exception unavailable) { /* Refuse on errors. */ }
        request.cancel();
    }

    static void alerts(Context context, String origin, HttpsURLConnection conn) throws Exception {
        if (!origin.equals(context.getString(R.string.private_origin))) return;
        KeyStore keys = store();
        PrivateKey key = (PrivateKey) keys.getKey(ALERTS, null);
        X509Certificate cert = (X509Certificate) keys.getCertificate(ALERTS);
        cert.checkValidity();
        X509ExtendedKeyManager manager = new X509ExtendedKeyManager() {
            @Override public String chooseClientAlias(String[] types, Principal[] issuers, Socket socket) {
                for (String type : types) if ("EC".equals(type)) return ALERTS;
                return null;
            }
            @Override public String[] getClientAliases(String type, Principal[] issuers) {
                return "EC".equals(type) ? new String[]{ALERTS} : null;
            }
            @Override public String chooseServerAlias(String type, Principal[] issuers, Socket socket) { return null; }
            @Override public String[] getServerAliases(String type, Principal[] issuers) { return null; }
            @Override public X509Certificate[] getCertificateChain(String alias) {
                return ALERTS.equals(alias) ? new X509Certificate[]{cert} : null;
            }
            @Override public PrivateKey getPrivateKey(String alias) { return ALERTS.equals(alias) ? key : null; }
        };
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(new KeyManager[]{manager}, null, null);
        conn.setSSLSocketFactory(ssl.getSocketFactory());
    }
}
