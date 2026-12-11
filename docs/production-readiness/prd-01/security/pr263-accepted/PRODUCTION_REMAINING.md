# الأعمال المتبقية للاعتماد الإنتاجي بعد دمج PR #263

**القرار الحالي: NO_GO للإطلاق الإنتاجي الكامل.** أُصلح طلب السحب واندُمج؛ ما تبقى هو استعادة تشغيل آمنة قابلة للإثبات، وقبول مستضاف على مصدر محدد، وإتمام بوابات التكامل المالي والإصدار. هذه قائمة عمل تنفيذية، وليست شهادة بأن النسخة المستضافة تعمل الآن.

## 1. خط الأساس المكتمل وحدود هذه القائمة

- أُدمج PR #263 بالطريقة العادية على الفرع المحمي `develop` في **11 ديسمبر 2026، 02:46:10 UTC / 03:46:10 ستوكهولم**. رأسه المقبول `9394ab024d3446d2ba940fe677247f2d055f80d3`، ودمجه `c9a21f5f118ac89fe394eb856bf8dba328b7461c`. إيصال الدمج يثبت تطابق الشجرة مع المرشح المقبول. سجل القبول الموسع للرأس النهائي هو `PASS` عبر 11 عائلة workflows و40 وظيفة، دون أخطاء في ذلك السجل. [إيصال الدمج](merge-receipt.json)، [حكم الرأس النهائي](extended-verdict.json).
- تعريفات البوابات والملفات أدناه قورنت بشجرة المصدر المقبول. سجل مطابقة workflows يثبت أن شجرة الفحص المحلي مطابقة لشجرة الدمج. نتائج PR لا تُنقل تلقائيًا إلى قبول نشر أو إلى قبول G3. [مطابقة الشجرة](post-merge/workflow-applicability.json).
- شروط الاستخدام `ksa-terms-2026-11-29.v1` والخصوصية `ksa-privacy-2026-11-29.v1` مسجلتان بالفعل `APPROVED` بالمرجع `HSM-LEGAL-OWNER-2026-11-29-01`. المطلوب اختبار نشرهما وتسجيل الإصدار في دورة التسجيل، لا طلب اعتماد النصين مجددًا. [السجل القانوني الحالي][legal].
- تصحيح تعليمات rollback في دليلي R18 وR28 **مكتمل ضمن PR #263**: كلاهما يحذر الآن من استخدام `--apply` بمانيفست قديم لأن المشغّل يعيد `api-migrate`، ويشترط مسارًا مراجعًا بلا migration. التنفيذ الفعلي لذلك المسار ودليل استعادته ما يزالان من أعمال R36 غير المنفذة. [دليل R18 المصحح][r18-rollback]، [دليل R28 المصحح][r28-rollback].
- لا توجد حاجة إلى إعادة طلب الإذن لإصلاحات الكود أو فحوصه أو الدمج العادي التي فوّضها المستخدم بالفعل. تُستكمل السجلات والمراجعات المطلوبة ضمن التفويض القائم. لا تُنشأ موافقة مالية أو قرار تجاري أو مورد مدفوع من مجرد وجود تفويض بالتطوير.
- هذه الوثيقة لم تنفذ تغييرًا في الاستضافة أو المصدر، ولم تعاود الاستعلام عن المزودين. تعتمد على القراءات المؤرخة التالية؛ وجود وثيقة أو أمر جاهز لا يساوي تنفيذًا.

### آخر حقائق الاستضافة المثبتة

| السطح                     | وقت القراءة UTC / ستوكهولم    | النتيجة المثبتة                                                                                                                                                                  | الدليل                                                         |
| ------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Railway، التجربة والإنتاج | 11 ديسمبر 02:12:50 / 03:12:50 | لكل بيئة 10 سجلات خدمات `OFFLINE`، وصفر نشر نشط. قوائم نسخ PostgreSQL وMinIO الأصلية وجداولها فارغة في البيئتين. النسخ الخارجية غير معلومة؛ لم يُعد اختبار رفض الاستحقاق السابق. | [قراءة Railway](hosted/hosted-refresh-2026-12-11-021250z.json) |
| وحدات التخزين             | التوقيت نفسه                  | هويات الوحدات الثماني ومواصفاتها تطابق الجرد السابق. ذلك يثبت بقاء الموارد، ولا يثبت سلامة محتواها أو إمكانية الاستعادة.                                                         | [تقرير Railway](hosted/HOSTED_REFRESH_2026-12-11_021250Z.md)   |
| Vercel الإنتاج            | 11 ديسمبر 02:34:44 / 03:34:44 | `findservice.site` مرتبط بنشر READY من `main@3a73ff52b7d19a67c6c30279ea31038c186abb27`.                                                                                          | [قراءة Vercel](hosted/vercel-readback.json)                    |
| Vercel التجربة            | التوقيت نفسه                  | `app.staging.findservice.site` مرتبط بنشر READY من `develop@b95e6b9dff689bab5257183fccd3376a2de04245`. محاولات الفروع الأحدث الملغاة ليست النشر المرتبط بالنطاق.                 | [تقرير Vercel](hosted/vercel-readback.md)                      |
| CD بعد الدمج              | حدث دفع `c9a21f5f…`           | الوظائف الثلاث لسير Vercel CD مسجلة `skipped`. هذا ليس دليل نشر جديد ولا اختبارًا مستضافًا.                                                                                      | [وظائف CD المحفوظة](post-merge/cd-skipped-jobs.json)           |

لا يشير أي alias مرصود إلى الرأس المقبول `9394…`؛ المقارنة هي مقارنة SHA فقط، دون ادعاء بشأن ancestry أو وجود تغيير معين داخل مصدر قديم. حالة واجهة READY تتوافق مع توقف الباك إند، ولا تثبت نجاح وظائف التطبيق.

## 2. ترتيب التنفيذ والأولوية

| الأولوية | العمل التالي                                                               | المسؤول التنفيذي                      | شرط الإغلاق القابل للفحص                                                                              |
| -------- | -------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| P0       | تحديد النسخة الخارجية/وجهة الحفظ وهدف الاستعادة المستقل، ثم حماية البيانات | مشغّل البنية والبيانات + منسق الإصدار | نسخة كاملة قابلة للفك والاستعادة خارج وحدة المصدر، وهويات أصل/نسخة مثبتة، دون الكتابة على الأصل       |
| P0       | اعتماد artifact MinIO ثابت ومتوافق وتجربة الحماية على نسخة                 | منسق التخزين/الأمن                    | إثبات artifact حقيقي ونسخة بيانات قابلة للاسترجاع؛ فحص شبكة/TLS ورفع/قراءة فعليان                     |
| P1       | استعادة التجربة الحالية بالترتيب الصحيح                                    | مشغّل الإصدار                         | توافق PostgreSQL 18/Redis 8.2، ثم المهاجر/API/Web من مصدر الإصدار المقبول، مع هوية وreadiness صحيحتين |
| P1       | إثبات دورات الأدمن والمهني والعميل والتكاملات الخارجية على التجربة         | فريق API/Web + مشغّل حسابات الاختبار  | سجل رحلة متصلة، بيانات مستمرة، صلاحيات سلبية، وصول OTP فعلي، ونتائج الخدمات المطلوبة                  |
| P1       | استكمال G3 على مصدر واحد                                                   | منسق G3 + مشغّل sandbox المعتمد       | الفئات السبع PASS بدليل أصلي، نشر سجل قبول منفصل والتحقق من دمجه                                      |
| P1       | تنفيذ R34–R38 بعد فتح البوابة                                              | الكتّاب المعينون لكل مسار             | تنفيذ واعتماد كل مسار؛ R38 Phase B/G4 يجمع R34–R37 على مرشح نهائي مجمّد                               |
| P1       | حزمة إطلاق محددة والقرار التشغيلي النهائي                                  | منسق الإصدار + صاحب القرار            | Gates A/B/C/D وفق القسم 8؛ تفعيل الأموال الحقيقية منفصل                                               |

يمكن تجهيز خطط الإصدار والمدخلات ومراجعة الأدلة بالتوازي. **حفظ بيانات قائمة قبل تغييرها ليس شهادة R36، ولا يسمح بكتابة تنفيذ R36 أو بديله تحت اسم آخر قبل بوابة G3.** [حدود R36][r36]، [خطة Wave 4][wave4].

## 3. P0 — النسخ الاحتياطي والاستعادة الآمنة

### المدخل المفتوح الذي سُئل عنه بالفعل

السؤال السابق للمستخدم عن **وجود نسخة خارج Railway واسم وجهة الاستعادة المنفصلة** ما يزال دون إجابة مسجلة. لا يُعاد طرحه هنا. يكفي اسم الخدمة/الوجهة ومعرّف الوصول المحمي؛ لا حاجة إلى كلمات مرور أو مفاتيح في المحادثة.

القائمة الفارغة لدى Railway لا تنفي وجود نسخ خارجية. كما أن بقاء volume أو وجود snapshot للمصدر أو جرد كائنات لا يساوي نسخة بيانات قابلة للاستعادة. محاولة النسخ الأصلية السابقة رُفضت بسبب استحقاق الخطة؛ لا تُكرر المحاولة نفسها ولا يُفترض ترقية الاشتراك. المساران الحقيقيان هما نسخة خارجية قائمة يمكن إثباتها، أو ترتيب نسخ واستعادة محدد ضمن الموارد المصرح بها. [خطة الحفظ][preserve]، [قراءة النسخ الحالية](hosted/hosted-refresh-2026-12-11-021250z.json).

### قائمة قبول الحفظ قبل أي مهاجر جديد أو تغيير تنسيق التخزين

- [ ] **ثبّت حدود المصدر:** مشروع/بيئة/خدمة/volume PostgreSQL وMinIO، mount، النسخة الفعلية للبرنامج، وحالة الكتابة. أبقِ patch الإنتاج `d58872c9-51ad-42d3-973d-da7402b1296a` منفصلًا دون تطبيق عرضي. لا تعِد ربط وحدة PostgreSQL 18 بصورة PostgreSQL 16.
- [ ] **اختر وصولًا محافظًا إلى البيانات:** إذا لزم تشغيل container صيانة على خدمة MinIO الحالية، يجب ألا يشغل MinIO أو bootstrap أو migrator أو يكتب في `/data` أو يعرضها للعامة. ثبّت صورة الصيانة ودالة health مختلفة، وراجع diff الخدمة كاملًا قبل أي تشغيل. لا تستبدل أو تصفّر أو تعِد تهيئة volume الأصلية.
- [ ] **احفظ PostgreSQL بوصفه قاعدة كاملة متسقة:** استخدم تصديرًا/آلية استعادة متوافقة مع الإصدار وبهوية مصادق عليها؛ احفظ schema وتاريخ/checksums الهجرات وملكية/grants/sequences والبيانات المالية والخصوصية والوظائف. لا تُؤرشف data directory لقاعدة تعمل باعتباره backup صالحًا.
- [ ] **احفظ MinIO بالكامل:** كل namespaces العامة وportfolio-staging وrestricted، وجميع versions وdelete markers وmetadata وسياسات bucket/IAM وholds/lifecycle ومراجع مفاتيح التشفير. `mc mirror` وحده لا يثبت حفظ التاريخ والسياسات. سجل digest وحجم الأرشيف المشفر ونافذة الاستخراج وهوية المصدر؛ لا تضع مفاتيح/أسماء خاصة أو bytes المستخدمين في Git أو artifacts عامة.
- [ ] **اربط القاعدة والملفات بحد اتساق واحد:** حدّد نافذة إيقاف/تثبيت كتابة التطبيق، وطابق سجلات الحذف/سحب الصلاحية والبيانات المالية مع نسخ الكائنات. امتلاك dump منفرد لا يثبت PITR/WAL أو RPO مقداره 300 ثانية.
- [ ] **استعد إلى هدف مستقل موجود ومعروف:** عرّف المضيف والمسار والشبكة والسعة والتشفير؛ يجب أن يختلف عن التجربة والإنتاج. فك الأرشيف إلى موضع فارغ مخصص، ثم افحص محتواه قبل تشغيل خادم التخزين. تجري التجربة على نسخة، مع الاحتفاظ بالأصل والأرشيف.
- [ ] **امنع الآثار الخارجية قبل الإقلاع:** افصل DB/Redis/buckets/queues/cookies؛ أوقف outbox وmail schedulers، وأبقِ تفويض refund معطلًا وإعداد Stripe فارغًا، وافرض منع SMTP/payment/refund egress ومسار webhook منفصلًا. تعطيل العاملين وحده غير كافٍ لأن البريد الفوري بعد commit مسار مستقل.
- [ ] **تحقق من النتيجة:** فك التشفير بمراجع إصدارات المفاتيح الصحيحة، وطابق كل versions/deletion state/hashes، وارفض الزيادات غير المفسرة، واختبر منع الوصول المجهول والعابر للأدوار وعدم إحياء ملف محذوف أو صلاحية مسحوبة.
- [ ] **احتفظ بهويات العمليات الغامضة:** استعلم عن نتيجة الدفع/refund/البريد الأصلية قبل replay، مع المحافظة على idempotency keys؛ لا تُنشئ محاولة جديدة لإخفاء نتيجة مجهولة.
- [ ] **قِس ولا تفترض:** بعد فتح R36، قِس فقد الكتابات الملتزمة ووقت العودة لخدمة مفيدة، مع أهداف RPO/RTO وretention معتمدة. أرقام 300 ثانية/14,400 ثانية/سبعة أيام في الوثائق القديمة مقترحات، وليست أهدافًا معتمدة أو قياسات ناجحة.

الأداة الحالية `verifyRestore` في R20 تتحقق من أحدث الكائنات الحية ولا تجعل الزيادة غير المتوقعة فشلًا في verdict؛ لذا لا تكفي وحدها لقبول الاستعادة الكاملة. معالجة ذلك جزء محدد من R36، مع الحفاظ على معنى تقارير v1. [تفاصيل الحفظ][preserve]، [عقد R36 ومجموعة البيانات][r36]، [متطلبات التصحيح][r36cr].

**شرط الخروج:** لا يُكتب `backupVerified=true` أو `restoreVerified=true` لمجرد نجاح أمر export؛ يلزم إثبات فك/استخراج مستقل ومقارنة البيانات والصلاحيات. احتفظ بفشل أو نقص واضح إذا لم يتوفر الهدف أو artifact المناسب.

## 4. P0 — MinIO: إكمال الحماية المدمجة على artifact فعلي

إصلاح PR #263 يقدّم ingress guard وتوافق رفع SDK واختبارات لهما. المصدر نفسه يصرح بأن ذلك **احتواء مؤقت، وليس binary OSS مصححًا ولا نشرًا مستضافًا ولا دليل استعادة**. لا تُشغّل قالب `golang:latest/minio@latest` القديم، ولا تستخدم fixture الخاص بـCI كبديل إنتاجي. [عقد guard الحالي][minio-guard]، [خطة الحفاظ على البيانات][preserve].

- [ ] استرجع صورة MinIO موجودة بمرجع كامل `repository@sha256:…`، وافحص binary hash وmoduleVersion وsourceCommit وprovenance فعليًا. لا تستنتج نسخة binary من cache hit أو source commit وحده.
- [ ] اختر NGINX runtime ثابتًا ومتوافقًا بالعمارة/libc والملفات اللازمة. تحقق من provenance للصورتين ثم ابنِ bundle وفق Dockerfile الموجود دون fallback إلى build عائم.
- [ ] شغّل فاحص المدخلات الموجود:
      `node scripts/production/storage/minio-deployment.cjs --check /secure/minio-artifact-plan.json`.
      النتيجة `ARTIFACT_INPUTS_CHECKED` مقارنة بنيوية فقط؛ تبقى `provenanceAuthenticated:false` حتى يثبت artifact خارج هذا الفاحص.
- [ ] جرّب bundle على **نسخة البيانات** أولًا. لا تغيّر ownership أو permissions للوحدة الأصلية لإجبار UID/GID `65532:65532` على العمل. اختيار migration أو منتج آخر يتطلب قرار compatibility/terms محددًا وتجربة نسخة؛ لا ينفذ upgrade غير قابل للعكس على الأصل.
- [ ] أثبت أن API وconsole يستمعان إلى `127.0.0.1:19000/19001` وأن ingress الوحيد خارج loopback هو 9000؛ لا توجد public domains أو TCP proxies على خدمة التخزين، ولا وصول داخلي يتجاوز guard. افحص TLS edge الفعلي، لا config فقط.
- [ ] قارن readback المستقل بالهدف المعروف عبر `--check-deployment`. معنى النجاح `DEPLOYMENT_DECLARATIONS_MATCH`؛ الأداة لا تجري network probe ولا restore، ولا تمنح hosted acceptance.
- [ ] نفّذ رفع/قراءة فعليين من API وworkers بعد نشر المصدر المطابق عبر TLS، مع `S3_PORTFOLIO_PRIVACY_MODE=minio`. أثبت فحص bucket privacy عند كل presign، ومنع المجهول، وعدم امتلاك التطبيق تعديل bucket policy، ورفض unsigned-trailer requests وعدم وجود مسار تجاوز.
- [ ] اختبر shutdown وإعادة التشغيل/سلامة البيانات على النسخة ضمن زمن stop grace مناسب، ثم اربط الأدلة بالـdigest النهائي والـvolume والـTLS origin الفعليين.

[الفاحص وحدوده البرمجية][minio-check]، [عقد خصوصية MinIO][minio-privacy].

## 5. P1 — تشغيل التجربة وقبول دورات المستخدمين

### ترتيب الاستعادة والنشر

1. **احتفظ بقبول المصدر المدمج مع هوية كل فحص:** احتفظ بنتائج push المنطبقة على `c9a21f5f…` ونتائج/skips كاملة. أكد منسق الإصدار نجاح [workflow CodeQL الخاص بالدفع](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700720083)، لكن لم يصدر في push فحص مستقل من تطبيق official CodeQL. قبول فحص التطبيق الرسمي على PR عند `9394…` موثق بصورة مستقلة؛ لا تنسبه إلى push ولا تعتبِر workflow وofficial-app check سجلًا واحدًا. لا تعاود الاختبارات الخضراء بلا سبب، ولا تفترض ظهور check غير صادر. تبقى متطلبات الأدلة المحددة لمرشح G3/الإصدار اللاحق كما هي.
2. **استعد الخدمات الحالية فقط بعد بوابات البيانات/artifact:** PostgreSQL وRedis وMinIO وClamAV وTLS test-mail ثم storage TLS edge. تحقق من هويات وحدات التخزين وCA trust؛ لا تشغّل db-bootstrap أو storage-bootstrap تلقائيًا، لأنهما يغيران grants/policies/markers.
3. **أثبت توافق الإصدارات الفعلية:** CI الحالي يستخدم PostgreSQL 16 وRedis 7، بينما إعداد البيانات المحتفظ بها PostgreSQL 18 وRedis 8.2. نفذ migration/constraints/roles/outbox/cache/realtime على بيئة منفصلة بالنسخ الفعلية أو دليل معادل. هذه فجوة إثبات، لا خطأ توافق مثبت، ولا مبررًا لخفض إصدار البيانات.
4. **نفّذ مهاجر المصدر المقبول مرة واحدة:** بعد backup/readback وقبول التوافق، استخدم نقطة الدخول canonical في `packages/database/src/deploy.ts` أو أثبت أن متطلباتها مكافئة في إعداد الخدمة. المصدر المفحوص يحوي **88 migration**؛ تحقق من أسمائها/checksums وحالتها، لا العدد وحده. API role لا يملك DDL/TRUNCATE أو تعديل سجل الهجرات.
5. **انشر API المطابق بعد نجاح المهاجر:** نفذ strict release preflight على build نفسه؛ الأمر في المستودع `node infra/production/check-runtime.cjs <built-api-root> --release`. تحقق من `/health/live` و`/health/ready` وsourceSha ومن namespaces/scan/outbox/mail باستخدام إعداد العملية نفسها.
6. **انشر Web المطابق بعد صحة API:** المسار الحالي يستخدم `HSM_STAGING_CD_ENABLED` و`HSM_PRODUCTION_CD_ENABLED` والـsecrets/variables المحددة في CD؛ لا يكفي legacy flag. استعمل مشروع Vercel الحالي ونطاقه. تحقق من `/build-info.json` وCSP/deep links وalias، وAPI origin دون `/v1`، وCORS/cookies و`hsm_staging`. حافظ على deployment protection واستخدم وصولًا مخولًا.
7. **ثبّت حالة الخدمة الصحيحة:** المقصود سبع خدمات serving، ونجاح one-shot jobs عند الحاجة؛ ليس إبقاء جميع سجلات الخدمات العشرة Online.

هذه الخطوات موجودة في [خطة التجربة][staging] و[CD الحالي][cd] و[فاحص runtime][runtime]. لا تُنفّذ الهجرة أو API بالتزامن في patch واحد يجعل ترتيب الاعتماد غير مضمون.

### رحلة القبول المستضافة المطلوبة

| الدور/الربط      | ما يجب تنفيذه فعليًا على التجربة                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| العميل           | تسجيل/OTP يصل إلى مستلم الاختبار، قبول إصدارات الشروط الحالية، إنشاء طلب بخدمة/مدينة صحيحتين، رفع bytes حقيقية، ظهور الطلب، قبول عرض واحد، حجز ومراسلة، إكمال/تقييم، استمرارية بعد reload وتسجيل دخول جديد                     |
| المهني           | تسجيل ثم onboarding كامل، identity evidence خاصة ومفحوصة، مراجعة أدمن حقيقية وقرار نهائي/work access، اختيار الخدمات/العمل/العملة، ساعات/توفر محفوظة، اكتشاف الطلب وتقديم عرض، بدء/إتمام الحجز، reputation وقيود الحساب        |
| الأدمن           | دور وصلاحيات حالية، موافقة الهوية/الطلب النهائي، preview آمن مع audit، portfolio moderation، تغيير work area، إدارة الحسابات والطلبات والدعم والنزاعات المفعلة، رفض reads/actions فور سحب الصلاحية وإخفاء البيانات المحتفظ بها |
| بين الأدوار      | أحداث/إشعارات ورسائل تصل لصاحبها فقط؛ support assignment/closure/feedback؛ سياسات حالات النزاع الفعلية؛ durable outbox؛ رفض الدور الآخر/المالك الآخر/المستخدم الموقوف                                                          |
| المظهر والوصول   | العربية/الإنجليزية وRTL والموبايل/لوحة المفاتيح على السيناريوهات المطلوبة، دون اعتبار screenshots أو mock HTTP بديلًا عن API/DB فعليين                                                                                         |
| الخدمات الخارجية | وصول WhatsApp الحقيقي، وربط live AI العربي/الإنجليزي إن كان داخل النطاق؛ إثبات البريد/scanner/التخزين/الإشعارات بالنتيجة، لا بمجرد إعداد متغير                                                                                 |

اختبار R18 عبر CI مفيد، لكنه يزرع حالة الموافقة المسبقة للمهني في fixture؛ لا يحل محل رحلة onboarding→review→approval مستضافة متصلة. اختبارات الأدمن المنفصلة تبقى أدلة مصدر مكملة. [مصفوفة تدقيق الخلفية](FINAL_LIFECYCLE_REVIEW.md)، [خطة قبول التجربة][staging].

## 6. P1 — G3: سبعة أدلة على مصدر واحد قبل Wave 4

المانيفست الحالي يسجل `decision: BLOCKED`، بلا candidate/frozen source، و`publication.state: NOT_PREPARED`، وجميع الفئات التالية `NOT_RUN`. إصلاح PR #263 ونجاح CI لا يغيران هذه الدلالة تلقائيًا. [المانيفست الحالي][g3-manifest].

| اسم الفئة الحرفي                                   | دليل الإغلاق                                                                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `combined-wave3-checks`                            | source/tree مجمدان، تثبيت pinned، فحوص المصدر وPG/Redis/storage/scanner/browser/security، نتائج كاملة مع failures/skips، CI وofficial CodeQL الفعليان           |
| `r29-real-stripe-sandbox`                          | حساب test معتمد، webhook حقيقي وتحقق bytes/signature، payer/amount/currency/mode، inbox قبل ACK، replay/out-of-order، failures/crash وambiguous remote success  |
| `r30-real-manual-review`                           | API/PG/private storage/ClamAV فعلي، receipt/reupload/relogin، no-self-review/revocation، dedupe وdouble-approval/rollback؛ يبقى settlement المحاكى موسومًا كذلك |
| `r31-atomic-subscription-entitlements`             | plan versions/periods/usage حقيقية، activation ذرية، concurrency/rollback، expiry/renewal، My Plan بالعربية/الإنجليزية وRTL/mobile/keyboard                     |
| `r32-refund-ambiguity-recovery`                    | policy/permission/currency/ownership، reservations متزامنة، query-before-retry بنفس outbound keys، duplicate outcomes، compensation/entitlement/outbox          |
| `r33-financial-operations`                         | controller/UI فعليان، الصلاحيات والاستمرارية، صيغ مبالغ كبيرة لكل عملة، paging/query bounds، CSV/privacy، إظهار reconciliation-not-run بصدق                     |
| `integrated-confirmation-activation-refund-outbox` | R29/R30 الحقيقيان داخل R24/R31، وR32/R33 على السلطة نفسها؛ لا نجاح جزئي عند rollback/retry/concurrency ولا fake adapters                                        |

المدخل المالي الناقص مثبت في المانيفست: **خطة/سياسة refund immutable معتمدة، وتحديد أثر refund الكامل صراحةً `SUSPEND_SUBSCRIPTION` أو `CANCEL_SUBSCRIPTION`، مع حساب Stripe test وتوجيه webhook حقيقيين**. الكود لا يختار الأثر نيابة عن صاحب السياسة. يحدد `G3ExternalInput` مقدار الاختبار الأعلى، مدة صلاحية لا تتجاوز 24 ساعة، plan/account/currency binding، authorization reference والـforwarder. استخدم المراجع المحمية ولا تنسخ القيم إلى التقرير. [runbook ومدخلاته][g3-runbook]، [مصدر السياسة][refund-policy].

بعد توافرها، شغّل المسار الخارجي الموجود، ثم **Payment Element الحقيقي في المتصفح وحالات 3DS/decline/cancel/pending/process interruption** كما تطلب المتطلبات. نجاح runner عبر SDK لا يغطي تلقائيًا كل سيناريوهات المتصفح والفشل. عند نتيجة remote مجهولة، احفظ قاعدة الاختبار وهويات dispatch الأصلية للمصالحة قبل cleanup أو retry.

بعد PASS للفئات السبع على نفس الهوية، أكمل source archive/tree وartifact digests/run IDs وقائمة checks كاملة، ثم سجل ونشر قبول منفصل والتحقق من دمجه. نفّذ النشر/الدمج العادي ضمن تفويض الدمج القائم بعد استيفاء الأدلة؛ لا حاجة لإعادة طلب إذن الإصلاح/الدمج نفسه. حدّث السجل بالوقائع، لا بملء حقول PASS افتراضيًا.

**البوابة البرمجية الدقيقة:**

- `node .github/scripts/g3-record.mjs --check` يتحقق من الاتساق فقط؛ نجاحه لا يثبت G3.
- `node .github/scripts/g3-record.mjs --ready R34`، وبالمثل R35–R38، يتطلب `ACCEPTED` + publication `MERGED` + `verifiedMerge:true` + wave/lane `READY_TO_START` + العضوية في `startableLanes` مع قواعد registry/plan/ownership الصحيحة. لا تعدّل validator لتجاوزها. [الكود][g3-code]، [المتطلبات][g3].

## 7. P1 — إتمام R34–R38 بعد قبول G3 ونشره

فحص `exactFiles` في الخطة الحالية وجد **58/58 ملف تشغيل/اختبار مخططًا غير موجود**. وثائق preflight الموجودة لا تعني تنفيذ هذه الملفات. الأعداد التالية تستثني وثائق Markdown وملفات infrastructure المشروطة. [خطة Wave 4][wave4].

| المسار | الاسم الحرفي في الخطة                                                     | ملفات runtime/test غير الموجودة | التسليم المطلوب                                                                                                                                       |
| ------ | ------------------------------------------------------------------------- | ------------------------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| R34    | Cross-rail reconciliation, settlement exceptions and financial acceptance |                           18/18 | reconciliation/statement import/exception workflow وAPI/UI وأدلة actual external statements؛ استبدال status port غير المتاح بعد تنفيذ السلطة الحقيقية |
| R35    | Three-application and subscription lifecycle acceptance                   |                           12/12 | رحلات التطبيقات الثلاثة، الاشتراك/refund، private evidence، اللغة والوصول على API/DB فعليين؛ جمع الأدلة والتحقق منها                                  |
| R36    | Backup restore, disaster recovery and compatible rollback                 |                           10/10 | backup/restore/verification وrollback دون migrator، lineage للبيانات والمفاتيح، RPO/RTO مقاسان، منع replay غير الآمن                                  |
| R37    | Hosted security, load and operational failure acceptance                  |                           10/10 | target authorization، security/load/failure probes وevidence validator؛ حدود طلبات/مدة/أعطال/on-call محددة                                            |
| R38    | Release-candidate packaging and final launch certification                |                             8/8 | Phase A لجمع/فحص الأدلة وتجهيز rollout؛ Phase B/G4 بعد اكتمال R34–R37 وتجميد المرشح وإعادة الفحوص المنطبقة                                            |

الحالة الحالية في R33 تستعمل `UnavailableFinancialReconciliationStatus` فعلًا؛ سجل حالات reconciliation الفارغ لا يعني أن المطابقة أُجريت. [ربط reporting][reporting].

**المتبقي في rollback هو التنفيذ والإثبات، وتصحيح الوثائق مكتمل:** مقارنة الدمج `84ee6861df8fa75a3cf05da1ed300e4e6635f65c` → `c9a21f5f118ac89fe394eb856bf8dba328b7461c` تثبت تصحيح دليلي R18 وR28 ضمن PR #263. يصرحان الآن بأن `infra/production/staging.cjs` ينفذ `api-migrate` أثناء كل `--apply`، ويحذران من manifest قديم كـrollback للتطبيق فقط. **يبقى مسار R36 التنفيذي غير منفذ**: يجب أن يثبت صفر استدعاءات للمهاجر وتوافق API/Web السابقين مع schema الحالي والاستعادة العملية؛ لا يوجد flag migration-free يمكن افتراضه. يُحتفظ بـCR-001 مرجعًا لمتطلبات التنفيذ، ولا تُقرأ حالة طلبه التاريخية بوصفها بقاء تصحيح الدليلين مفتوحًا. [دليل R18 المصحح][r18-rollback]، [دليل R28 المصحح][r28-rollback]، [الموضع البرمجي][launcher]، [متطلبات R36][r36cr].

R37 يحتاج سجلًا محددًا لاختبار الأحمال/الأعطال: الهدف والـorigins، المستخدمون الاصطناعيون، source/digests، زمن الاختبار وRPS/connections/bytes، حدود الإيقاف والتعافي، والـon-call الذي يستقبل التنبيه التجريبي. لا يُحمّل مزوّد الدفع باختبار أداء للتطبيق. [عقد R37][r37].

يمكن تنفيذ المسارات المتوازية بعد تعيين ملفاتها وبيئاتها المستقلة. **R38 Phase B/G4 عمل تسلسلي بعد R34–R37**؛ لا يساوي `PHASE_A_READY` قبول إصدار أو نشرًا. [عقد R38][r38].

## 8. بوابات الإطلاق الدقيقة ونطاق الأموال

هذه أسماء البوابات الواردة في R18؛ حالات أكتوبر القديمة لا تُنسخ كحالة حالية. يُستخدم تعريف البوابة مع أدلة المصدر والبيئة الحالية. [تعريف البوابات][release-gates].

| البوابة                        | ما يسمح بالانتقال                              | الأدلة الباقية                                                                                                                                |
| ------------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Candidate eligible**      | بناء artifact محدد وتشغيله على التجربة المحددة | المصدر المدمج وفحوصه المنطبقة، نطاق الإصدار، artifact/registry/target معروفان، security ومخطط migrations/configuration، حفظ البيانات السابق   |
| **B. Hosted staging accepted** | اعتبار نفس مجموعة digests مرشحًا للإنتاج       | هوية API/Web، الرحلات الفعلية والأمان/workers/scanner/outbox، أداء مقابل حدود معتمدة، restore مع RPO/RTO، rollback، تنبيه وصل وتعافى          |
| **C. Ready for production**    | عرض حزمة إصدار نهائية محددة لصاحب القرار       | Gate B، إغلاق الموانع الداخلة في النطاق، manifest كامل، target/digests/config/migrations/backup/rollback/smoke/monitoring/stop conditions     |
| **D. Production live**         | إثبات تنفيذ الحزمة المقبولة                    | قرار `PRODUCTION_RELEASE_APPROVED=true` المتعلق بالحزمة المحددة، rollout فعلي ثم readiness/smoke/monitoring؛ لا يستنتج تفعيل الأموال الحقيقية |

ابنِ مرة واستخدم مجموعة digests نفسها؛ artifact معاد بناؤه مرشح جديد. لا تُطلب موافقة إطلاق عامة الآن قبل إعداد حزمة Gate C الملموسة، ولا يُعاد طلب تفويض أعمال الإصلاح أو الدمج الممنوح سابقًا.

### الفصل المالي الذي يجب أن يظهر في نطاق الإصدار

- **اشتراكات المهنيين المدفوعة للمنصة:** R29–R33 وG3 تخص collection/activation/refund للاشتراكات. يلزم sandbox خارجي وقبول مالي/تشغيلي على المرشح قبل أي ادعاء بإكمالها.
- **أموال حجوزات العملاء/escrow/سحوبات المهنيين:** سلطة مستقلة تحت R16. قيمة الحجز أو booked value ليست نقودًا محتفظًا بها، ولا تسوّغ payable أو withdrawal. إبقاء withdrawals معطلة ليس إنجازًا لنظام payouts.
- **الأموال الحقيقية:** G3 في sandbox وGate D لا يفتحان live rails. `LIVE_MONEY_GATE.md` يشترط أدلة نهاية الإصدار، الأمن وreconciliation وrunbooks/secrets/rollback والتمكين الصريح. Defaults تبقى fail closed.
- إذا اختير إطلاق تجريبي بلا تحصيل مالي، يجب أن يثبت نطاقه المحدد تعطيل/exclusion القدرات المستبعدة بوضوح؛ لا يُستخدم ذلك لتسجيل G3 أو R34–R38 مكتملة، أو لإلغاء بوابة بدء Wave 4، أو لتسمية التجربة إطلاقًا مدفوعًا كاملًا.

[سياسة الفصل المالي R16][payout]، [بوابة الأموال الحقيقية][live-money]، [شروط R38 للنطاق][r38].

## 9. المدخلات الناقصة فعلًا، والمسؤولية عنها

| المدخل                                                                                   | لماذا يلزم                                                                                   | المعالجة دون إعادة أسئلة أو موافقات سابقة                                                                                           |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| اسم/مرجع النسخة الخارجية ووجهة الحفظ وهدف استعادة مستقل قائم                             | Railway لا يسجل native backups، والاستعادة لم تُثبت                                          | انتظار جواب السؤال المرسل بالفعل؛ تحقق من أي وجهة قائمة قبل اقتراح موارد جديدة. لا تطلب أسرارًا                                     |
| بيانات الوصول المشفر/مراجع المفاتيح اللازمة للاستعادة، وartifact MinIO قابل للتحقق       | hash وحده لا يجلب bytes، والنسخة المشفرة بلا key lineage لا تستعاد                           | يستخرجها المشغّل من secret/registry الموجودين؛ إذا لم تتوفر فدوّن المحدد الناقص، ولا تخمّن إصدارًا أو ترقية                         |
| sender WhatsApp صالح للتجربة ومستلمون مخولون؛ key/model ونطاق استخدام AI إذا شمله القبول | مدخلات التشغيل السابقة لم تثبت إرسالًا/استقبالًا أو AI حقيقيًا؛ CI يستخدم capture/simulation | أعد استخدام الحساب/secret store المصرح به إن كان موجودًا؛ اطلب فقط المرجع المفقود، لا حسابًا جديدًا افتراضيًا ولا تغيير قناة الدخول |
| حساب Stripe test/forwarder وخطة/refund policy immutable وأثرها المحدد                    | موانع صريحة حالية في G3، ولا تُنشئها fixtures                                                | صاحب السياسة يحدد القرار المالي الناقص؛ المشغّل يوفر وصول test محدد المدة عبر secret store                                          |
| أهداف recovery وأحمال/حدود الاختبار والمسؤول عن التنبيه والإيقاف                         | R36/R37 تتطلب قياسات مقابل حدود فعلية؛ الأرقام المقترحة ليست قبولًا                          | اجمع القرارات التشغيلية الموجودة أولًا؛ سجّل فقط ما لم يحدد، عند تجهيز حزمة الاختبار اللازمة                                        |
| قرار نطاق الإطلاق وحزمة Gate C والتمكين المالي إن طُلب                                   | يحدد ما سيعرض للمستخدمين وما سينفذ من أموال                                                  | يُطلب القرار النهائي على حزمة جاهزة قابلة للمراجعة؛ لا تُطلب إعادة اعتماد الشروط/الخصوصية أو إعادة إذن إصلاح/دمج الكود              |

أسماء Railway/Vercel والنطاقات والمشاريع موجودة في الأدلة؛ ليست مدخلات ناقصة. إعدادات runtime الحالية وعمليات القراءة/التهيئة الآمنة من مهام الفريق، وليست قائمة أسئلة تلقائية للمستخدم. لا تُنسخ جداول `pending owner` التاريخية كما هي: بعضها حُسم لاحقًا، ومنه حماية الفرع والدمج ووثائق Terms/Privacy. [خطة المدخلات التشغيلية][staging]، [السجل القانوني][legal]، [إيصال الدمج](merge-receipt.json).

## 10. سجل الإغلاق المطلوب

تُغلق القائمة عندما تربط حزمة واحدة: source SHA/tree، migrations/checksums، API/Web/migrator/storage artifact identities، configuration fingerprint بلا أسرار، هدف التشغيل، backup/restore identifiers، نتائج الأدوار الثلاثة، أدلة G3/R34–R38 المنطبقة، security/load/alerts، قرار النطاق، rollout وpost-deploy checks.

كل بند يسجل **منفذًا/مقبولًا/محجوبًا/مستبعدًا من نطاق معتمد** مع سبب ودليل. لا تعني خطة جاهزة تنفيذًا، ولا فحص source قبولًا مستضافًا، ولا مجموعة اختبارات ناجحة ضمانًا بعدم وجود أي خطأ تقني.

---

## مراجع المصدر المثبتة

كل روابط المستودع أدناه تشير إلى مصدر PR #263 المقبول `9394ab024d3446d2ba940fe677247f2d055f80d3`، الذي يثبت إيصال الدمج تطابق شجرته مع `c9a21f5f…`. أُبقيت أوقات قراءات الاستضافة الأصلية دون إعادة استعلام.

[legal]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/packages/contracts/src/iam/legal/legal-documents.ts#L36-L62
[preserve]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/prd-01/storage-recovery/MINIO_RECOVERY_PLAN.md
[minio-guard]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/infra/production/storage/minio/guard/README.md
[minio-check]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/scripts/production/storage/minio-deployment.cjs
[minio-privacy]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/infra/production/storage/minio/README.md
[staging]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/prd-01/STAGING_ACCEPTANCE_PLAN.md
[cd]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/.github/workflows/cd-vercel.yml
[runtime]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/infra/production/check-runtime.cjs
[g3]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/post-r18/gates/g3/REQUIREMENTS.md
[g3-manifest]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/post-r18/gates/g3/SOURCE_MANIFEST.json
[g3-runbook]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/post-r18/gates/g3/SANDBOX_RUNBOOK.md
[g3-code]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/.github/scripts/g3-record.mjs#L48-L85
[refund-policy]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/apps/api/src/modules/money/runtime/approved-refund-policy.source.ts
[wave4]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/post-r18/waves/wave-04.plan.json
[reporting]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/apps/api/src/modules/money/reporting/financial-reporting.module.ts#L12-L28
[r36]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/r36/IMPLEMENTATION.md
[r36cr]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/r36/shared-change-requests/CR-001-integration.md
[r37]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/r37/IMPLEMENTATION.md
[r38]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/r38/IMPLEMENTATION.md
[launcher]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/infra/production/staging.cjs#L458-L481
[release-gates]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/r18/RELEASE_GATES.md
[payout]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/r16/PAYOUT_POLICY.md
[live-money]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/money/LIVE_MONEY_GATE.md
[r18-rollback]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/r18/ROLLBACK_RUNBOOK.md
[r28-rollback]: https://github.com/baraabd/homeservicemarketplace/blob/9394ab024d3446d2ba940fe677247f2d055f80d3/docs/production-readiness/r28/ROLLBACK.md
