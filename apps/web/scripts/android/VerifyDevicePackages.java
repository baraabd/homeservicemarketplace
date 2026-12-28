import com.android.apksig.ApkVerifier;
import com.android.apksig.apk.ApkUtils;
import com.android.apksig.util.DataSources;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.security.cert.*;
import java.util.*;
import java.util.jar.JarFile;

// JDK 21 source-file mode with Android SDK Build Tools' apksigner.jar.
// Android upload keys are typically self-signed. Trust comes from the pinned
// leaf, never from a CA supplied by the bundle or the platform Web PKI.
final class VerifyDevicePackages {
    static void require(boolean valid) throws GeneralSecurityException {
        if (!valid) throw new GeneralSecurityException("Android signing or identity policy mismatch");
    }

    static String fingerprint(X509Certificate certificate) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
    }

    static String verifyChain(CertPath chain, String pin) throws Exception {
        var certificates = chain.getCertificates();
        var leaf = (X509Certificate) certificates.getFirst();
        require(pin.equalsIgnoreCase(fingerprint(leaf)));
        require(!leaf.getSubjectX500Principal().getName().toLowerCase(Locale.ROOT).contains("android debug"));
        var hashes = new StringJoiner(",");
        for (var certificate : certificates) {
            var cert = (X509Certificate) certificate;
            cert.checkValidity();
            hashes.add(fingerprint(cert));
        }
        var root = (X509Certificate) certificates.getLast();
        require(root.getSubjectX500Principal().equals(root.getIssuerX500Principal()));
        root.verify(root.getPublicKey());
        if (certificates.size() > 1) {
            require(root.getBasicConstraints() >= 0);
            var path = CertificateFactory.getInstance("X.509")
                    .generateCertPath(certificates.subList(0, certificates.size() - 1));
            var params = new PKIXParameters(Set.of(new TrustAnchor(root, null)));
            params.setRevocationEnabled(false); // Local QA keys have no online revocation service.
            CertPathValidator.getInstance("PKIX").validate(path, params);
        }
        return hashes.toString();
    }

    // Authenticate the exact private AAB copy before it reaches the APK signer.
    static String verifyBundle(File bundle, String pin) throws Exception {
        var names = new HashSet<String>();
        CertPath expected = null;
        try (var jar = new JarFile(bundle, true)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                var name = entry.getName();
                require(names.add(name));
                if (entry.isDirectory() || name.matches("(?i)META-INF/(MANIFEST\\.MF|[^/]+\\.(SF|RSA|DSA|EC))")) continue;
                try (var input = jar.getInputStream(entry)) {
                    input.transferTo(OutputStream.nullOutputStream());
                }
                var signers = entry.getCodeSigners();
                require(signers != null && signers.length == 1);
                var actual = signers[0].getSignerCertPath();
                if (expected == null) expected = actual;
                require(expected.equals(actual));
            }
        }
        require(expected != null && names.contains("base/manifest/AndroidManifest.xml"));
        return verifyChain(expected, pin);
    }

    // apksig validates the bytes and signer block across supported APIs. Bind
    // every verified scheme to the exact chain already authenticated above.
    static void verifyApk(File apk, String chain, String id, long version, int sdk) throws Exception {
        var result = new ApkVerifier.Builder(apk).build().verify();
        require(result.isVerified() && result.getSignerCertificates().size() == 1);
        require(result.isVerifiedUsingV2Scheme() || result.isVerifiedUsingV3Scheme() ||
                result.isVerifiedUsingV31Scheme());
        var signers = new ArrayList<List<X509Certificate>>();
        for (var signer : result.getV1SchemeSigners()) signers.add(signer.getCertificateChain());
        for (var signer : result.getV2SchemeSigners()) signers.add(signer.getCertificates());
        for (var signer : result.getV3SchemeSigners()) signers.add(signer.getCertificates());
        for (var signer : result.getV31SchemeSigners()) signers.add(signer.getCertificates());
        require(!signers.isEmpty());
        var factory = CertificateFactory.getInstance("X.509");
        for (var signer : signers) {
            var certPath = factory.generateCertPath(signer);
            require(chain.equals(verifyChain(certPath, chain.substring(0, 64))));
        }
        try (var file = new RandomAccessFile(apk, "r")) {
            var manifest = ApkUtils.getAndroidManifest(DataSources.asDataSource(file));
            require(id.equals(ApkUtils.getPackageNameFromBinaryAndroidManifest(manifest.duplicate())));
            require(ApkUtils.getLongVersionCodeFromBinaryAndroidManifest(manifest.duplicate()) == version);
            require(ApkUtils.getMinSdkVersionFromBinaryAndroidManifest(manifest.duplicate()) <= sdk);
            require(!ApkUtils.getDebuggableFromBinaryAndroidManifest(manifest.duplicate()));
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length == 3 && args[0].equals("bundle")) {
            System.out.println(verifyBundle(new File(args[1]), args[2]));
            return;
        }
        require(args.length >= 6 && args[0].equals("apks"));
        for (int i = 5; i < args.length; i++)
            verifyApk(new File(args[i]), args[1], args[2], Long.parseLong(args[3]), Integer.parseInt(args[4]));
    }
}
