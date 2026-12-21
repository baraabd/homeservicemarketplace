# Remote ClamAV for private uploads

Run this stack on a dedicated Linux scanner host with Docker Compose v2. The API sends the bytes of a single upload over mutually authenticated TLS 1.3. Only the API needs Backblaze credentials. The scanner receives no API token, filename, storage URL or bucket key.

## Provision the certificates

Use Bash 4+ and OpenSSL 3 on a trusted administration machine. Run from this directory. Replace the DNS name with the remote host's fully qualified name and choose a new absolute directory outside the repository.

```bash
bash generate-certs.sh scan.example.org /secure/scanner-v1
```

The script generates a dedicated CA and separate 90-day server and client certificates with different extended key usages. It refuses to overwrite an existing directory. Transfer the directories over a private authenticated channel.

| Directory    | Destination                 | Contents                                         |
| ------------ | --------------------------- | ------------------------------------------------ |
| `authority/` | Offline secret storage only | CA signing key, certificate and issuance records |
| `server/`    | Remote scanner host only    | `ca.pem`, `server.pem`, `server.key`             |
| `client/`    | API or scanner worker only  | `ca.pem`, `client.pem`, `client.key`             |

Restrict key access to the relevant service account. Never place the CA signing key on a server or in an application environment. Use a separate CA for each environment.

## Start the remote host

Point the DNS name at the scanner host. In its upstream firewall allow TCP 443 from the API and worker egress addresses only. The gateway speaks a binary protocol over TLS. Use direct TCP or TCP pass-through with end-to-end TLS. Reserve the port for this service.

Copy this directory to the scanner host. Place the server files under `/etc/hsm-scanner/server`. The gateway runs as UID 1000 inside the container. Adjust ownership for any container user namespace mapping.

```bash
export SCANNER_TLS_DIR=/etc/hsm-scanner/server
sudo chown -R 1000:1000 "$SCANNER_TLS_DIR"
sudo chmod 700 "$SCANNER_TLS_DIR"
sudo find "$SCANNER_TLS_DIR" -type f -exec chmod 600 {} +
docker compose config --quiet
docker compose up -d --wait --wait-timeout 900
docker compose ps
```

The isolated scanner has no published port and only joins the internal network. Its working directory is a memory-backed temporary filesystem. Disable unencrypted swap on the scanner host. The updater has separate network access for DNS and signature downloads. It shares only the signature database with the scanner. Permit access to the official ClamAV update service. Initial downloads and loading signatures can take several minutes.

## Connect the application

Set these values once in the API and worker environment. Use the actual absolute client directory, for example `C:/secure/scanner/client` on Windows. The application opens the connection to the name in the server certificate.

```dotenv
EVIDENCE_SCANNER_DRIVER=clamav
CLAMAV_HOST=scan.example.org
CLAMAV_PORT=443
CLAMAV_TLS_DIR=/secure/scanner-v1/client
CLAMAV_TIMEOUT_MS=60000
```

From the application repository root, configure [private B2 storage](../../docs/development/backblaze-b2.md), run `pnpm b2:prepare`, then run `pnpm dev:review --require-scanner`. This starts the development API only after B2 access, a gateway ping and a synthetic scan succeed. The launcher reads the shell first, followed by `apps/api/.env.local`, `apps/api/.env`, `.env.local` and `.env`. Avoid preloading a root file with `--env-file`, which can override API-specific values.

For daily use, `pnpm dev:review` warns and pauses scanning when settings are missing or the client cannot initialize. If the client initializes but the gateway probe fails, the worker keeps retrying pending documents. Unscanned identity documents stay locked. After changing credentials, restart with `--require-scanner` to verify the connection. Test without a client key separately and confirm that the connection is rejected. Never send identity documents or real receipts to a test endpoint.

## Operation

- The gateway accepts one `zPING` or `zINSTREAM` command per authenticated connection. Limits are 32 connections, a 5-second handshake, 10 seconds of upload inactivity and 60 seconds total after the handshake. Scans allow at most 25 MiB in up to 8192 chunks of at most 64 KiB. Invalid framing, an unavailable scanner or an ambiguous reply closes the connection without a clean verdict.
- Monitor update success via `docker compose logs updates`. FreshClam checks 12 times a day. Clamd checks for changes every five minutes and refuses to start with signatures older than seven days. Alert on missed updates and suspend scans if signatures are stale. A successful ping only confirms responsiveness.
- Renew both leaf certificates before day 90. For a full rotation, generate a fresh directory, distribute its two endpoint directories in a scheduled maintenance window and update both paths. Recreate the gateway with `docker compose up -d --force-recreate gateway` and restart API and worker processes to load the new trust material. Verify a synthetic scan before resuming uploads. Rotate immediately if any private key is exposed.
- Review the pinned engine digest and versioned Node image for updates independently of signature refreshes. Run `node --test gateway.test.mjs` with Node 24.21+, Bash and OpenSSL before deploying changes. The test generates ephemeral certificates and uses only loopback sockets.

From a built checkout on Linux, `pnpm b2:test` also exercises the compiled API against this gateway with ephemeral certificates, including a rejected hostname. It does not need a B2 account.

## خادم محلي مؤقت لاختبار مراجعة الهوية على Windows

استخدم Docker Desktop بوضع حاويات Linux مع Compose 2.24.4 أو أحدث. أوقف خادم API وPrisma Studio قبل التحضير. من جذر المشروع بعد تثبيت الاعتماديات نفّذ الأوامر التالية.

```powershell
pnpm docker:up
pnpm b2:prepare
node scripts/dev/clamav-local.cjs
```

يبدأ الأمر الأخير خادم ClamAV الحقيقي وبوّابة TLS مؤقتة ثم يشغّل API المحلي بعد نجاح اختبار الاتصال وفحص عينة سليمة. يحتاج تشغيل التطبيق إلى قاعدة تطوير محلية محدّثة وإعدادات B2 خاصة بالتجربة. لا تعدّل ملفات البيئة ولا تضف مدخلًا إلى ملف hosts. في نافذة ثانية شغّل الواجهة.

```powershell
pnpm --filter @homeservicemarketplace/web dev
```

افتح إعدادات الأدمن واختبر اتصال ClamAV ثم اختر الفحص الآلي واحفظه. استخدم حسابات وملفات مصطنعة فقط، فالتشغيل الآلي قد يعالج أيضًا الملفات المعلّقة على قاعدة الاختبار. لا تشغّل خادم API آخر بالتوازي. أوقف نافذة الخادم باستخدام Ctrl+C عند الانتهاء. لإعادة الاختبار شغّل أمر الخادم المحلي مجددًا.

### اختبار الخادم وحده

بعد بناء API شغّل الأمر التالي على جهاز التطوير أو مشغّل CI دون مفاتيح B2 ودون قاعدة بيانات.

```powershell
node scripts/dev/clamav-local.cjs --smoke
```

يتحقق الاختبار من استجابة PING وسلامة عيّنة اصطناعية واكتشاف توقيع EICAR التجريبي في الذاكرة. تُزال حاويات الاختبار ومجلد الشهادات المؤقت عند انتهاء التشغيل العادي. يحتاج التشغيل الأول إلى تنزيل صور Docker وقد يستغرق عدة دقائق.

تستخدم الحاويات نسخة ClamAV المستقرة المبنية على Debian بتواقيعها المضمّنة. عند إخفاق فحص الجاهزية راجع حالة Docker وموارد الذاكرة والاتصال بسجل الصور. تُرفض التواقيع القديمة. أعد تشغيل الأمر للحصول على الصورة المحدّثة. لا تستخدم هذا التشغيل المؤقت للنشر المستمر.

تستمع البوابة محليًا على منفذ متغيّر في <bdi>127.0.0.1</bdi>. يتحقق التطبيق من اسم الشهادة <bdi>scan.hsm.test</bdi> ويتصل بالعنوان المحلي فقط عند ضبط بيئة التطوير صراحة. لا ينشر Docker منفذ clamd. ينشئ مُصدِر الشهادات المفاتيح بداخل حاوية معزولة ويترك مفتاح سلطة التصديق في الذاكرة المؤقتة فقط. يحصل API والبوّابة كل منهما على ملفات الطرف الخاص به. تبقى إعدادات الخدمة المستضافة مستقلة.
