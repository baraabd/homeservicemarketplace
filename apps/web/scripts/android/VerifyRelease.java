import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.jar.*;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;

// JDK 21 source-file mode gives both the generated project and bundletool's
// decoded base manifest the same namespace-aware, no-network XML policy.
record VerifyRelease(Path dir, String id, String versionCode, String versionName,
                     String targetSdk, String host, Set<String> paths, List<String> plugins,
                     String bundle, String uploadFingerprint) {
    static final String NS = "http://schemas.android.com/apk/res/android";

    static VerifyRelease parse(String[] args) {
        require(args.length == 8 || args.length == 10, "Incomplete Android verification policy");
        return new VerifyRelease(Path.of(args[0]), args[1], args[2], args[3], args[4], args[5],
                Set.of(args[6].split(",")), List.of(args[7].split(",")),
                args.length == 10 ? args[8] : null, args.length == 10 ? args[9] : null);
    }

    static void require(boolean valid, String reason) {
        if (!valid) throw new IllegalArgumentException(reason);
    }

    static List<Element> elements(Element root, String tag) {
        var nodes = root.getElementsByTagName(tag);
        var result = new ArrayList<Element>();
        for (int i = 0; i < nodes.getLength(); i++) result.add((Element) nodes.item(i));
        return result;
    }

    static Element unique(Element root, String tag) {
        var matches = elements(root, tag);
        require(matches.size() == 1, "Missing or duplicate " + tag);
        return matches.getFirst();
    }

    static String attr(Element element, String name) {
        return element.getAttributeNS(NS, name);
    }

    static Set<String> names(Element root, String tag) {
        var result = new HashSet<String>();
        for (var item : elements(root, tag)) result.add(attr(item, "name"));
        return result;
    }

    void checkLinks(Element application) {
        int verified = 0;
        for (var filter : elements(application, "intent-filter")) {
            if (!names(filter, "action").contains("android.intent.action.VIEW")) continue;
            var activity = (Element) filter.getParentNode();
            require(Set.of(id + ".MainActivity", ".MainActivity").contains(attr(activity, "name"))
                    && attr(activity, "exported").equals("true")
                    && attr(filter, "autoVerify").equals("true")
                    && names(filter, "category").containsAll(Set.of("android.intent.category.DEFAULT",
                        "android.intent.category.BROWSABLE")), "Unverified deep link handler");
            var values = new HashMap<String, Set<String>>();
            for (var data : elements(filter, "data")) {
                var attributes = data.getAttributes();
                for (int i = 0; i < attributes.getLength(); i++) {
                    var item = attributes.item(i);
                    if (NS.equals(item.getNamespaceURI()))
                        values.computeIfAbsent(item.getLocalName(), k -> new HashSet<>()).add(item.getNodeValue());
                }
            }
            var expected = new HashMap<String, Set<String>>();
            expected.put("scheme", Set.of("https"));
            expected.put("host", Set.of(host));
            for (var path : paths) {
                boolean prefix = path.endsWith("/*");
                expected.computeIfAbsent(prefix ? "pathPrefix" : "path", k -> new HashSet<>())
                        .add(prefix ? path.substring(0, path.length() - 1) : path);
            }
            require(values.equals(expected), "Unexpected App Links scope");
            verified++;
        }
        require(verified == 1, "Expected a single verified App Links handler");
    }

    void checkManifest(InputStream stream) throws Exception {
        var factory = DocumentBuilderFactory.newNSInstance();
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
        var manifest = factory.newDocumentBuilder().parse(stream).getDocumentElement();
        var app = unique(manifest, "application");
        require(attr(app, "usesCleartextTraffic").equals("false") &&
                !app.hasAttributeNS(NS, "networkSecurityConfig"), "Insecure network policy");
        require(attr(app, "allowBackup").equals("false") && attr(app, "supportsRtl").equals("true"),
                "Invalid backup or RTL policy");
        for (String flag : List.of("debuggable", "testOnly"))
            require(!app.hasAttributeNS(NS, flag) || attr(app, flag).equals("false"),
                    "Debug or test build is forbidden");
        checkLinks(app);
        var permissions = names(manifest, "uses-permission");
        for (var item : List.of("INTERNET", "CAMERA", "ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION",
                "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "POST_NOTIFICATIONS"))
            require(permissions.contains("android.permission." + item), "Missing runtime permission");
        require(!permissions.contains("android.permission.ACCESS_BACKGROUND_LOCATION"),
                "Unexpected background location access");
        if (bundle != null) {
            require(manifest.getAttribute("package").equals(id) &&
                    attr(manifest, "versionCode").equals(versionCode) &&
                    attr(manifest, "versionName").equals(versionName) &&
                    attr(unique(manifest, "uses-sdk"), "targetSdkVersion").equals(targetSdk),
                    "Wrong Android bundle identity or target");
            boolean billing = plugins.stream().anyMatch(name -> name.startsWith("com.revenuecat."));
            require(permissions.contains("com.android.vending.BILLING") == billing,
                    "Billing capability does not match packaged plugins");
            require(names(app, "service").contains("com.capacitorjs.plugins.pushnotifications.MessagingService"),
                    "Missing FCM receiver");
        }
    }

    // Only defined classes count. A stale type reference to a removed or
    // renamed plugin does not establish that Class.forName will find it.
    static void checkDex(byte[] bytes, Set<String> missing) {
        var dex = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        int strings = dex.getInt(60), types = dex.getInt(68);
        int count = dex.getInt(96), classes = dex.getInt(100);
        for (int i = 0; i < count && !missing.isEmpty(); i++) {
            int type = dex.getInt(classes + i * 32);
            int string = dex.getInt(types + type * 4);
            int start = dex.getInt(strings + string * 4);
            while (bytes[start++] < 0) { /* skip unsigned LEB128 string length */ }
            int end = start;
            while (bytes[end] != 0) end++;
            missing.remove(new String(bytes, start, end - start, StandardCharsets.UTF_8));
        }
    }

    void verifyBundle() throws Exception {
        var missing = new HashSet<String>();
        for (var name : plugins) missing.add("L" + name.replace('.', '/') + ";");
        var metadata = "BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map";
        var reports = dir.resolve("app/build/outputs/mapping/release");
        var mapping = reports.resolve("mapping.txt");
        var assets = Set.of("base/assets/capacitor.config.json", "base/assets/capacitor.plugins.json",
                            "base/assets/public/index.html");
        var names = new HashSet<String>();
        try (var jar = new JarFile(bundle, true)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                var name = entry.getName();
                require(names.add(name), "Duplicate archive path");
                if (entry.isDirectory() || name.matches("(?i)META-INF/(MANIFEST\\.MF|[^/]+\\.(SF|RSA|DSA|EC))")) continue;
                require(!name.matches("(?i).*(/google-services\\.json|/\\.env[^/]*|\\.(keystore|jks|p12|pfx|mobileprovision|pem|key)|/local\\.properties|/bamrak_unused_probe\\.txt)$"),
                        "Private material or unused probe present in bundle");
                // Reading to EOF triggers the JDK's JAR verification for every payload.
                try (var input = jar.getInputStream(entry)) {
                    if (name.matches("base/dex/classes[0-9]*\\.dex")) checkDex(input.readAllBytes(), missing);
                    else if (name.equals(metadata)) {
                        require(Arrays.equals(input.readAllBytes(), Files.readAllBytes(mapping)),
                                "R8 mapping does not match signed bundle");
                    } else if (assets.contains(name)) {
                        var local = dir.resolve("app/src/main").resolve(name.substring(5));
                        require(Arrays.equals(input.readAllBytes(), Files.readAllBytes(local)), "Packaged assets changed");
                    } else input.transferTo(OutputStream.nullOutputStream());
                }
                var signers = entry.getCodeSigners();
                require(signers != null && signers.length == 1, "Unsigned or multiply signed bundle entry");
                var leaf = (X509Certificate) signers[0].getSignerCertPath().getCertificates().getFirst();
                leaf.checkValidity();
                var digest = MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded());
                require(HexFormat.of().formatHex(digest).equalsIgnoreCase(uploadFingerprint) &&
                        !leaf.getSubjectX500Principal().getName().toLowerCase(Locale.ROOT).contains("android debug"),
                        "Unexpected or debug signing certificate");
            }
        }
        require(names.containsAll(assets) && missing.isEmpty(), "Missing runtime assets or native plugin classes");
        require(names.contains(metadata) && Files.size(mapping) > 0 &&
                Files.size(reports.resolve("usage.txt")) > 0,
                "Missing R8 mapping or code removal evidence");
        var resources = Files.readString(reports.resolve("resources.txt"));
        for (var key : List.of("xml:config", "xml:file_paths", "string:google_app_id",
                "string:google_api_key", "string:gcm_defaultSenderId", "string:project_id")) {
            require(resources.contains(key + ":"), "A bridge or push resource was removed");
        }
    }

    public static void main(String[] args) throws Exception {
        var release = parse(args);
        var source = release.dir.resolve("app/src/main/AndroidManifest.xml");
        try (var stream = release.bundle == null ? Files.newInputStream(source) : System.in) {
            release.checkManifest(stream);
            if (release.bundle != null) release.verifyBundle();
        } catch (IllegalArgumentException ex) {
            System.out.println("REJECT: " + ex.getMessage());
            System.exit(1);
        }
    }
}
