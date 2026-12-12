# النشر اليدوي المعتمد على Vercel

آخر تحديث: 2026-12-12. النطاق: **التطوير المحلي حتى اعتماد الإصدار المستضاف**.

## سياسة المرحلة الحالية

تستمر فحوص CI عند رفع الكود ودمج طلبات السحب، لكن ذلك لا يشغّل نشر Vercel.
ملف `cd-vercel.yml` يقبل التشغيل اليدوي فقط، ويتطلب اختيار
`confirm_deployment=true` مع مفتاح البيئة المفعّل ومصدر اجتاز جميع الفحوص.
يبقى الخيار غير محدد افتراضيًا، ويظل `git.deploymentEnabled=false` في
`apps/web/vercel.json`. اترك `HSM_STAGING_CD_ENABLED` و
`HSM_PRODUCTION_CD_ENABLED` غائبين أو `false` طوال التطوير المحلي.

لا يوجد workflow في المستودع ينشر إلى Railway. ربط GitHub الأصلي في Railway
إعداد مستقل عن ملفات المستودع؛ يجب أن يبقى Auto Deploy معطّلًا أو المصدر
مفصولًا خلال هذه المرحلة. تعديل YAML لا يغيّر حالة هذا الربط في حساب الاستضافة.
عند اعتماد الاختبار المستضاف لاحقًا يُنشر API والواجهة من المصدر المقبول نفسه
وفق المتطلبات أدناه، وبإجراء نشر صريح.

هذه تعليمات CD الحالية للواجهة. وجود الملفات لا يعني إعداد حسابات الاستضافة
أو GitHub Environments أو نجاح نشر مستضاف. المسار الجديد ينشر الواجهة بعد
التحقق من API منشور مسبقًا؛ لا ينشئ خدمات Railway أو قاعدة بيانات ولا يطبق
migrations. إكمال CD للـAPI يتطلب ربط حساب الاستضافة وتحديد خدمة التطبيق
وخدمة migration والموارد الموجودة لكل بيئة.

## 1. سبب التعطيل واختيار طريقة النشر

- كان `apps/web/vercel.json` يحتوي `git.deploymentEnabled=false`.
- كانت workflows الحالية للتحقق فقط، دون مسار نشر بديل.
- المشروع يفرض Node `24.21.0` بالضبط وpnpm `10.32.1`. اختيار `24.x`
  في لوحة Vercel لا يضمن نفس patch الذي يفحصه `preinstall`.
- جلسات واجهة `*.vercel.app` لا تعمل مباشرة مع API على `*.railway.app`
  بعقد الكوكيز الحالي؛ راجع [ADR 0001](../adr/0001-web-api-deployment-topology.md).

المسار الجديد يستخدم **GitHub Actions مالكًا وحيدًا للنشر**، ويبني بالإصدارات
الدقيقة ثم يرفع output جاهزًا بـ`--prebuilt`.
يبقى `git.deploymentEnabled=false` مقصودًا لمنع نشر Git أصلي مكرر.
هذا الإعداد لا يمنع نشر Vercel CLI.

تثبّت أوامر `installCommand` و`buildCommand` في `apps/web/vercel.json`
الإصدار نفسه عبر `--config.use-node-version=24.21.0`. ينزّل pnpm الإصدار
الدقيق ويستخدمه في lifecycle scripts والبناء، حتى لو غيّر Vercel إصدار
`24.x` المضيف. يبقى فحص `preinstall` الصارم مفعّلًا، وكذلك
`--frozen-lockfile`. الصيغة `--use-node-version` وحدها لا يقبلها أمر
`pnpm install`؛ يجب استخدام السابقة `--config.`. يتحقق فحص toolchain من
الأمرين لمنع عودة اختلاف الإصدار.

إذا استُخدم إعداد `npm_config_use_node_version` أو
`ENABLE_EXPERIMENTAL_COREPACK` في لوحة Vercel، فهدف المتغير هو هدف Vercel
الفعلي (`Preview` أو `Production`)، وليس اسم المشروع. تسمية المشروع
`hsm-staging-web` لا تجعل نشره إلى `Production` يقرأ متغيرات `Preview`.
يستمر Corepack في اختيار pnpm من `packageManager` المثبّت بالمستودع؛ لا
تُعطّل فحص Node أو scripts لتجاوز فشل التثبيت.

يتحكم متغيران على مستوى المستودع في النشر. للبدء على التجهيز اضبط
`HSM_STAGING_CD_ENABLED=true` بعد تجهيز API وPreview وتقييد GitHub Environment
إلى `develop`. يتطلب النشر من `main` موافقة منفصلة وضبط
`HSM_PRODUCTION_CD_ENABLED=true` بعد تفعيل حماية بيئة الإنتاج.
ينطبق الفصل على التشغيل اليدوي المؤكد فقط. عندما يغيب مفتاح البيئة تُتخطى
المهمة. لا يشغّل push أو دمج PR هذا المسار حتى لو بقي مفتاح بيئة قديم مفعّلًا.

أثناء انتقال الفرعين راجع قيمة المفتاح القديم `HSM_CD_ENABLED` واتركه معطلاً
ما دام أحد الفرعين يشغل النسخة القديمة. طابق فرع Railway الفعلي قبل الدمج في
`develop` إذا كانت خدمة إنتاج مرتبطة بالمستودع.

## 2. البيئات والفروع

| البيئة        | المصدر    | هدف Vercel                            | بيانات التشغيل            |
| ------------- | --------- | ------------------------------------- | ------------------------- |
| Development   | محلي      | غير منشور                             | Docker محلي               |
| Staging       | `develop` | Preview، بمتغيرات develop ودومين ثابت | موارد اختبار مستقلة       |
| Production    | `main`    | Production                            | موارد وأسرار إنتاج منفصلة |
| Pull requests | CI على PR | لا نشر تلقائي في هذا المسار           | لا أسرار استضافة في PR    |

تستخدم staging بيئة Preview الاعتيادية؛ لا يلزم شراء Custom Environment
إضافية. رابط artifact العشوائي في vercel.app ليس الدومين الوظيفي الذي
تعمل عليه جلسات الدخول.

الفرع الافتراضي للمستودع هو develop، لكن المسار يخصص main للإنتاج. لا ينسخ
الكود إلى main ولا يدمج تلقائيًا. يجب أن يصل الإصدار المقصود إلى main
بالطريقة المعتادة وأن يجتاز فحوص push على SHA الناتج نفسه.

## 3. استعادة مشروع Vercel الموجود

تم التحقق من وجود `homeservicemarketplace-web` داخل
`baraa-abdullatifs-projects` بتاريخ 2026-11-03. بيانات الربط الحالية:

- `VERCEL_ORG_ID=team_LGL2uTTsmbGU72EMvonS1E5j`
- `VERCEL_PROJECT_ID=prj_YPWCvQrGCiVIweinDodgBXIPFxtH`
- دومين Production الموجود: `https://findservice.site`.

هذه معرّفات وليست أسرارًا. كانت نشرة Production الموجودة من main عند
`433165af7fa8a6a733e2d59873fcacbb0d5387c6`، وأجاب الدومين HTTP `200`.
قُبل تحديث إعدادات البناء التالية في المشروع؛ تحقق منها بـ`vercel pull`
قبل أول نشر جديد. راجع [سجل الحالة](./VERCEL_CD_STATUS_2026-11-03.md).

1. إن كان Paused، استخدم Resume Project في Settings → General.
2. تحقق من ربط `baraabd/homeservicemarketplace`.
3. طابق الإعدادات التالية:

| الإعداد                                     | القيمة                                                                                          |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Framework                                   | Vite                                                                                            |
| Root Directory                              | `apps/web`                                                                                      |
| Include source files outside Root Directory | مفعّل لحزم workspace                                                                            |
| Install Command                             | `pnpm --config.use-node-version=24.21.0 install --frozen-lockfile`                              |
| Build Command                               | `pnpm --config.use-node-version=24.21.0 exec node ../../scripts/deploy/vercel-hosted-build.mjs` |
| Output Directory                            | `dist`                                                                                          |
| Node major في اللوحة                        | `24.x`؛ Actions يختار `24.21.0` بالضبط                                                          |
| Production Branch                           | `main`                                                                                          |

4. افحص Ignored Build Step وأي إيقاف قديم في اللوحة. لا تُفعّل Native Git
   deployment بالتوازي مع المسار الجديد.
5. استخرج Project ID وTeam/Org ID الفعليين؛ اسم المشروع ليس Project ID.
6. اربط دومين staging بـPreview/develop، ودومين الإنتاج بـProduction.
   عند استعمال مشروع واحد، **لا تترك دومين staging ضمن production domains**
   كي لا يعيد promote تعيينه.
7. انسخ سجلات DNS التي يعرضها Vercel للدومين والمشروع الحاليين؛ لا توجد
   سجلات A/CNAME ثابتة مخمّنة في هذا الدليل.

تنفذ أوامر CLI من **جذر monorepo**، وليس من داخل apps/web.

## 4. GitHub Environments

في Settings → Environments أنشئ أو أعد استخدام `staging` و`production`.
قيد فروع النشر إلى develop للأولى وmain للثانية. احتفظ بأي reviewers أو
deployment protection قائمة؛ سيحترمها المسار.

لكل بيئة أضف Variables:

| الاسم               | مصدره                                               |
| ------------------- | --------------------------------------------------- |
| `VERCEL_ORG_ID`     | معرف فريق Vercel الحالي                             |
| `VERCEL_PROJECT_ID` | معرف مشروع الواجهة                                  |
| `HSM_WEB_ORIGIN`    | HTTPS origin للدومين الوظيفي الثابت، دون slash أخير |
| `HSM_API_ORIGIN`    | HTTPS origin للـAPI، دون `/v1` أو slash أخير        |
| `HSM_COOKIE_DOMAIN` | parent domain مملوك مشترك، مطابق لإعداد API         |

والـSecrets:

| الاسم                             | الاستخدام                                               |
| --------------------------------- | ------------------------------------------------------- |
| `VERCEL_TOKEN`                    | النشر إلى المشروع/الفريق المصرح به                      |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | اختياري عندما تمنع Deployment Protection فحص HTTP الآلي |

ضع الأسرار مباشرة في Secrets أو عبر مدير أسرار. لا ترسلها في chat أو
commit أو PR. لا تستخدم account token كـHTTP bypass secret.
لا تحفظ DATABASE_URL أو مفاتيح S3/SMTP في مشروع الواجهة.

يفشل workflow عند نقص الإعدادات. إنشاء أسماء Environments آليًا لا يزودها
بالقيم أو الحماية ولا يثبت عزل مواردها.

## 5. متغيرات Vercel العامة للبناء

أضف القيم لكل من Production وPreview، مع تخصيص Preview لفرع develop.
يسحب المسار هذه القيم بـ`vercel pull` ويفحصها قبل البناء.

| المتغير                       | العقد                                       |
| ----------------------------- | ------------------------------------------- |
| `VITE_API_URL`                | يطابق HSM_API_ORIGIN تمامًا؛ بلا `/v1`      |
| `VITE_PROVIDER_ONBOARDING_V2` | `true` أو `false` صراحة وفق rollout المعتمد |
| `VITE_REALTIME_SOCKET_IO`     | `true` أو `false` صراحة، مطابق لإعداد API   |
| `VITE_REALTIME_TRANSPORTS`    | `websocket` عندما يكون realtime مفعّلًا     |
| `VITE_STRIPE_SANDBOX_ENABLED` | `false` ما لم يكن sandbox مقصودًا           |
| `VITE_CSP_MEDIA_ORIGINS`      | origins دقيقة لعرض S3/CDN، مفصولة بفواصل    |
| `VITE_CSP_UPLOAD_ORIGINS`     | origins دقيقة لرفع S3، مفصولة بفواصل        |

كل VITE\_\* عام ويمكن أن يظهر داخل JavaScript الذي ينزله المتصفح.
تغيير متغير في اللوحة لا يغيّر نشرة قديمة؛ يلزم build/deploy جديد.
المسار لا يفعّل المدفوعات الحقيقية أو سياسات سحب الأموال.

## 6. الدومينات والكوكيز

يدعم المسار HTTPS web وAPI على hosts مختلفة تحت parent مملوك واحد
لكل بيئة (Topology B في ADR 0001). لا يضيف reverse proxy غير مختبر.

مثال توضيحي، وليس دومينات جرى إعدادها:

| البيئة     | Web                      | API                      | Cookie domain         |
| ---------- | ------------------------ | ------------------------ | --------------------- |
| Staging    | `app.staging.example.sa` | `api.staging.example.sa` | `.staging.example.sa` |
| Production | `app.prod.example.sa`    | `api.prod.example.sa`    | `.prod.example.sa`    |

يفحص المسار أن web وAPI يشتركان في registrable domain، وأن cookie parent
ليس public suffix، باستخدام snapshot مثبتة من Public Suffix List تشمل
القواعد الخاصة بمنصات الاستضافة. هذا الفحص لا يثبت ملكية DNS أو سلوك المتصفح.
ويتحقق من Vercel API أن دومين الواجهة موثق ومربوط بالمشروع والبيئة الصحيحين؛
دومين staging يجب أن يتتبع develop، ودومين production لا يتتبع Preview branch.
اختر scopes منفصلة؛ `.example.sa` يشمل hosts الاختبار التي تقع تحته.
إن اخترت app.example.sa وapi.example.sa للإنتاج، صمم فصل staging وفق ذلك.

على API تضبط القيم المطابقة لهذه البيئة:

```dotenv
COOKIE_SECURE=true
COOKIE_SAMESITE=lax
COOKIE_DOMAIN=<نفس HSM_COOKIE_DOMAIN>
FRONTEND_URL=<نفس HSM_WEB_ORIGIN>
CORS_ORIGINS=<HSM_WEB_ORIGIN وأي origins معتمدة بدقة>
PUBLIC_API_URL=<نفس HSM_API_ORIGIN>
```

يشترك REST وSocket.IO في VITE_API_URL؛ يتجه WSS إلى API مباشرة.
rewrite لـ`/v1/*` وحده لا يشغّل `/socket.io/`.
يبقى hsm_rt وhsm_csrf مضبوطين على SameSite=Strict. لا تغيّر عقد
SameSite أو تستخدم bearer tokens في المتصفح لحل اختلاف الدومينات.

## 7. API والبيانات المطلوبة قبل نشر الواجهة

أعد تشغيل الموارد الموجودة إن كانت محفوظة. وجود مشروع Vercel لا يثبت
بقاء قاعدة البيانات القديمة. إن حُذفت، يلزم backup محدد واستعادة مُتحقق
منها؛ redeploy لا يعيد بيانات محذوفة.

المراجع:
[runtime-policy.ts](../../apps/api/src/config/runtime-policy.ts) و
[STAGING.md](../../infra/production/STAGING.md).

| المجموعة   | المطلوب                                                                     |
| ---------- | --------------------------------------------------------------------------- |
| Runtime    | NODE_ENV=production وAPP_ENV=staging أو prod                                |
| PostgreSQL | TLS صارم: `sslmode=require&sslaccept=strict`؛ app/migration roles منفصلان   |
| Redis      | REDIS_HOST/PORT/PASSWORD/DB وREDIS_TLS=true؛ الكود لا يقرأ REDIS_URL        |
| الجلسات    | JWT قوي وفريد، email verification مفعّل                                     |
| الرسائل    | SMTP فعلي ومرسل موثق، OUTBOX_WORKER_ENABLED=true                            |
| الملفات    | STORAGE_DRIVER=s3 وثلاث buckets مختلفة: public/restricted/portfolio staging |
| فحص الهوية | ClamAV فعلي وEVIDENCE_SCAN_WORKER_ENABLED=true                              |
| Realtime   | متوافق مع الواجهة؛ Redis مشترك بين replicas داخل البيئة                     |
| MongoDB    | اختياري، ولا يُنشأ أو يُفعّل لمجرد النشر                                    |

افصل Redis instances بين البيئات؛ اختلاف REDIS_DB لا يعزل Pub/Sub.
طابق S3 CORS وCSP مع origins/headers المطلوبة للرفع.
اضبط TRUST_PROXY_HOPS وفق الشبكة المثبتة فعليًا.

تسلسل إصدار API:

1. نجاح جميع فحوص source SHA المقصود.
2. بناء runner وmigrator من apps/api/Dockerfile بنفس SOURCE_SHA،
   وتثبيت digests/provenance في وسيلة النشر الخلفية.
3. preflight بالبيئة الحقيقية:
   `node deploy/check-runtime.cjs /app`.
4. migration منفصلة مرة واحدة باستخدام role خاص:
   `node_modules/.bin/prisma migrate deploy`.
5. نجاح migration قبل استبدال API، ثم تشغيل
   `node deploy/start-api.cjs /app`.
6. نجاح /health/ready وتطابق sourceSha في /health/live.
7. استمرار نشر Vercel على SHA نفسه.

لا تستخدم migrate reset أو db push أو seed تلقائيًا في الإنتاج.
لا تشغل migration أثناء build Vercel أو startup لكل replica.

**Railway:** runner الحالي لا يحتوي Prisma CLI؛ لا تضف pre-deploy
prisma migrate deploy بافتراض وجوده. يلزم مسار migrator مستقل أو صورة
وتكامل مصممان ومختبران لذلك. كما أن railway run ينفذ محليًا ولا يصل
تلقائيًا إلى شبكة Railway الخاصة. هذا المسار لا يدّعي تنفيذ ذلك الجزء
قبل معرفة الخدمات الفعلية.

الكود الحالي يرسل البريد عبر SMTP. وفق سياسة Railway الحالية، SMTP متاح
في Pro فأعلى فقط؛ Free وTrial وHobby تحتاج خدمة بريد عبر HTTPS API.
عند اختيار Hobby يلزم تنفيذ محول Resend HTTPS واختباره أولًا؛ إضافة
RESEND_API_KEY وحدها لا تغيّر محول البريد الحالي. راجع
[سياسة الاتصالات الصادرة](https://docs.railway.com/networking/outbound-networking).

## 8. تسلسل CD

`.github/workflows/cd-vercel.yml` يبدأ عند تشغيل يدوي مؤكد من الفرع الموافق
مع مفتاح البيئة المفعّل. بوابة الانتظار للقراءة فقط ومدتها القصوى
30 دقيقة؛ لا يبدأ deployment قبل نجاحها.

1. تثبيت full SHA وفرع الهدف.
2. فحص أحدث run/attempt لبوابات CI وCodeQL وProduction governance
   وWeb startup وStaging boundary وAuth lifecycle وR26 على نفس push.
   الفشل والإلغاء وartifact المنتهي يمنعون النشر.
3. رفض مصدر تحرك عنه رأس الفرع أو دليل يعود إلى PR/fork/محاولة قديمة.
4. احترام GitHub Environment، ثم إعادة التحقق من المصدر.
5. pull للمشروع الحالي وبيئته، والتحقق من ID وroot وVITE variables
   وربط دومين الواجهة بالمشروع والبيئة المستهدفة.
6. فحص API source/readiness/CORS ورفض anonymous /auth/me، دون تعديل بيانات.
7. كتابة deployment.json من SHA المحدد، ثم build مرة واحدة.
8. رفع prebuilt؛ الإنتاج يستخدم `--prod --skip-domain` ليبقى الدومين
   على الإصدار السابق إلى نجاح الفحوص.
9. فحص metadata وCSP وSPA deep links على artifact، وإعادة فحص API والمصدر.
10. promote للإنتاج أو alias set لـstaging، ثم فحص الدومين الفعلي.

نتيجة GitHub الرسمية المسماة CodeQL قد تظهر على PR دون أن تظهر كفحص مستقل
على push. في هذه الحالة تتحقق البوابة من merge commit ذي والدين، وPR مدمج
في الفرع والمستودع الصحيحين، وتطابق Git tree الكامل بين النسخة المدمجة
ورأس PR. ثم تتطلب أحدث workflow لـCodeQL على ذلك الرأس ونتيجته الرسمية
الناجحة ذات صفر annotations، مع إعادة قراءة الأدلة. تبقى جميع فحوص push
مطلوبة، ومنها CodeQL نفسه. اختلاف الشجرة أو غياب الإثبات يمنع النشر.
GitHub قد يفرغ قوائم pull_requests داخل نتائج الفحص بعد الدمج؛ إثبات PR
هنا يأتي من ربط merge commit وقراءة PR المدمج مباشرة. لا تُقبل نتيجة فاشلة
على push بالرجوع إلى نتيجة PR ناجحة. direct push أو squash لا يحصل على هذا
المسار البديل؛ يلزمه فحص رسمي على نفس SHA أو دمج اعتيادي جديد.

صفر annotations في فحص PR يعني نجاح بوابة التنبيهات الخاصة به، وليس أن
SARIF الكامل خالٍ من كل الملاحظات التاريخية. تقرير push للنسخة
`d9a3947c8e959bfcc573b0bc6c65d39515c2e05c` احتوى ثلاث ملاحظات متوسطة
`js/http-to-file-access` تخص كتابة تقرير GitHub JSON، ورفع الملفات المحلي
الموقّع والمقيّد بالمسار، وتنزيل أصول الاختبار مع التحقق من SHA-256.
هذه تدفقات كتابة مقصودة جرى فحص حماياتها؛ لم تُضف استثناءات ولم تُغلق
تنبيهات GitHub تلقائيًا. لا يغيّر هذا الإصلاح قواعد CodeQL أو استعلاماته.

قد يطبق Vercel branch alias لـstaging أثناء upload إذا كان branch tracking
مفعّلًا؛ ضمان تأجيل نقل الدومين حتى smoke يخص staged production.

لا ترفع .vercel كـartifact؛ يحتوي قيم env المسحوبة. يتجاهله Git وتنظفه
الخطوة النهائية. لا ينشر المسار logs خامًا تحتوي استجابات API.

النجاح يثبت **HTTP deployment smoke** فقط. لا يثبت وحده login/OTP،
refresh/logout، رفع هوية، فحص ClamAV، موافقة Admin، booking أو WSS
مصادقًا عليه. شغّل رحلات القبول الحقيقية على الدومين الثابت ببيانات
اختبار قبل إعلان المنصة جاهزة للعملاء.

## 9. أول تشغيل وإعادة المحاولة

بعد اعتماد الإصدار والإعداد وصحة API، أو لإعادة المحاولة بعد تصحيح إعداد
أو إعادة check فاشل، افتح Actions → Vercel manual release → Run workflow:

- فعّل `confirm_deployment` فقط عند اعتماد النشر المستضاف.
- Branch=develop وTarget=staging، أو Branch=main وTarget=production.
- source_sha هو SHA الكامل لرأس الفرع الذي اجتاز فحوص push.

أو من GitHub CLI المصادق:

```bash
gh workflow run cd-vercel.yml --repo baraabd/homeservicemarketplace \
  --ref develop -f confirm_deployment=true -f target=staging \
  -f source_sha=FULL_CURRENT_DEVELOP_SHA
```

استبدل FULL_CURRENT_DEVELOP_SHA بالقيمة الحقيقية.
إذا انتهت صلاحية artifacts القديمة، أعد الفحوص للحصول على أدلة حديثة.

## 10. الرجوع وإيقاف النشر

قبل promote يبقى production domain كما كان. إن فشل فحص الدومين بعده،
أو انتهت مهلة promote، افحص Current Deployment وpromotion status قبل
إعادة المحاولة؛ قد يستمر promote في الخلفية. ارجع إلى artifact معروف
ومتوافق مع API/schema. لا تخمّن deployment السابق ولا تعكس migrations آليًا.

لإيقاف CD مؤقتًا استخدم Disable workflow في GitHub للملف الجديد؛ لا
تغيّر فحوص الأمان ولا تفعّل نشر Git موازيًا.

## مراجع رسمية

- [GitHub Actions مع Vercel](https://vercel.com/kb/guide/how-can-i-use-github-actions-with-vercel)
- [Monorepos](https://vercel.com/docs/monorepos)
- [Environments](https://vercel.com/docs/deployments/environments)
- [Environment variables](https://vercel.com/docs/environment-variables)
- [CLI pull](https://vercel.com/docs/cli/pull)
- [CLI deploy](https://vercel.com/docs/cli/deploy)
- [Promoting deployments](https://vercel.com/docs/deployments/promoting-a-deployment)
- [Project domain API](https://vercel.com/docs/rest-api/projects/get-a-project-domain)
- [Public Suffix List](https://publicsuffix.org/list/)
- [Railway pre-deploy](https://docs.railway.com/deployments/pre-deploy-command)

## البناء المباشر من Vercel

يستخدم البناء المباشر نفس فحص مصدر الـAPI والجاهزية وCORS قبل البناء وبعده،
ويكتب `deployment.json` بالحقول العامة فقط. لا تعني علامة READY أن رحلات
المستخدم أو البريد أو الملفات قد اختُبرت.

يضبط المشغّل `DEPLOY_TARGET` و`HSM_WEB_ORIGIN` و`HSM_API_ORIGIN`
و`HSM_COOKIE_DOMAIN` في نطاق متغيرات البيئة المستخدم فعليًا. يجب أن يطابق
`VITE_API_URL` عنوان الـAPI، وتبقى أعلام الواجهة صريحة. يستمد البناء SHA
من checkout أو من `VERCEL_GIT_COMMIT_SHA`، ويرفض أي تعارض مع SHA المعلن.

- التجهيز: `DEPLOY_TARGET=staging`، فرع `develop`، هدف Vercel هو Preview.
- الإنتاج: `DEPLOY_TARGET=production`، فرع `main`، هدف Vercel هو Production.

يظل نشر Git التلقائي معطّلًا في إعداد المشروع لمنع وجود مسارين يتنافسان
على النطاق. يمكن إصدار بناء مباشر للـSHA المختبر عبر واجهة Vercel بعد
مراجعة فحوصه، مع نشر الـAPI المطابق أولًا. في الإنتاج يُنشأ البناء دون نقل
النطاق، ويُفحص عنوانه الثابت ثم يُرقّى. تبقى دورة CD الموجودة خاضعة
للتشغيل اليدوي المؤكد والمتغيرين `HSM_STAGING_CD_ENABLED` و
`HSM_PRODUCTION_CD_ENABLED` وأسرار GitHub Environments؛ إصلاح إعدادات Vercel
وحده لا يفعّلها، ولا يفعّل push أو الدمج النشر.

## أصل المصادقة في نشرات الإنتاج

تعتمد جلسات الإنتاج وCORS على الدومين الوظيفي المحدد في `HSM_WEB_ORIGIN`.
قد تشير صفحة `*.vercel.app` والدومين الوظيفي إلى النشرة نفسها، لكن المتصفح
يرسل أصلًا مختلفًا؛ نجاح HTTP دون ترويسات CORS المطابقة لا يثبت أن الواجهة
تستطيع قراءة `/v1/auth/config` أو استخدام الكوكيز.

يبني Vite وجهة تحويل من `HSM_WEB_ORIGIN` المتحقق منه فقط عند
`DEPLOY_TARGET=production` وأمر `build`، ومع `VERCEL_ENV=production` أو غيابه
في البناء من CI. تبقى القيمة فارغة في local وstaging وPreview، حتى إن ورثت
المعاينة متغيرات إنتاج. لا يُستخدم `VITE_CANONICAL_WEB_ORIGIN` المدخل يدويًا
كمصدر موثوق؛ يستبدله البناء بالقيمة المشتقة.

عند فتح artifact الإنتاج الجديد عبر HTTPS على `*.vercel.app`، ينتقل إلى
الدومين الوظيفي قبل تحميل التطبيق أو إرسال طلبات المصادقة. يحافظ على المسار
وquery وfragment، ولا يعامل مسارًا يبدأ بـ`//` كاسم نطاق جديد. لا يحوّل
الدومين الوظيفي أو نطاقات مخصصة أخرى أو localhost. يبقى مسار خطأ بدء التطبيق
والإعادة عبر HTML فعالًا إذا فشل تحميل bootstrap.

لا يعدل هذا الحارس نشرات قديمة غير قابلة للتغيير. عند تصحيح رابط نشرة قديمة،
يمكن للمشغّل تطبيق redirect لهذا hostname المؤكد وحده بعد مطابقة المشروع
وSHA وبيئة الإنتاج؛ يجب الاحتفاظ بـpath وquery ومنع حلقة التحويل. تبقى حماية
Vercel وقواعد CORS والكوكيز كما هي؛ قد تتطلب حماية Vercel تسجيل الدخول قبل
الوصول إلى redirect. تحقق من الدومين الوظيفي ومن Preview بصورة مستقلة.
