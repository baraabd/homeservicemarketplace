# أول نسخة محلية لـ Home Services Marketplace

تاريخ الإعداد: 11 ديسمبر 2026. مصدر التطبيق الذي تمت مراجعته: `83989c484dae4c53b0fce96735bb29738559b3d9`.

## الحالة الحالية

أكد المالك أنه لا توجد أي نسخ احتياطية، وأن المتاح هو PostgreSQL وDocker المحليان. لم تتصل هذه الجلسة بجهاز المالك، ولم تنفذ نسخة أو استعادة لبياناته. لا تغير هذه الإفادة السجلات التاريخية لوحدات Railway؛ لم تُفحص محتوياتها مجددًا، ولم يُفترض أنها فارغة أو يمكن حذفها.

هذا إجراء لحفظ أول نسخة محلية. لا يُسجل إكمال R36 أو القبول المستضاف أو الاعتماد الإنتاجي. نسخة داخل الكمبيوتر نفسه تفيد في الاسترجاع من خطأ محلي، وتبقى هناك حاجة إلى نسخة مشفرة على وسيط مستقل عن ذلك الكمبيوتر.

## ما الذي نحتاج حفظه؟

| البيانات | موضعها حسب إعداد المستودع | ما يغطيها |
| --- | --- | --- |
| قاعدة التطبيق كاملةً | حاوية `hsm-postgres`، قاعدة `homeservicemarketplace`، المستخدم `postgres` | ملف الأداة المرفق يأخذ `pg_dump` بصيغة custom |
| الصور والأعمال | التخزين المحلي، وليس صفوف PostgreSQL | نسخ مجلدات الوسائط كما في الخطوات أدناه |
| مستندات الهوية والأدلة المقيدة | مجلد تخزين مستقل | نسخ كامل المجلد، بما في ذلك بيانات هوية جذر التخزين |
| Redis | وحدة Docker محلية؛ AOF مفعّل | تُحفظ الوحدة الأصلية؛ الأداة الحالية لا تنسخ Redis |
| إعدادات التشغيل والأسرار | ملفات الإعداد أو مدير الأسرار المحلي | يلزم حفظها محليًا بصورة مشفرة؛ لا تجمعها الأداة ولا تطبعها |
| أدوار PostgreSQL العامة وكلمات مرورها وملكية الكائنات وصلاحياتها التشغيلية | مستوى cluster / إعدادات الأدوار | ليست مثبتة باختبار الاستعادة المبسط؛ يلزم إجراء مستقل لاحقًا |

الأسماء أعلاه من المستودع، وليست قراءة لجهازك. الأداة ترفض المتابعة إذا لم تجد الحاوية أو القاعدة المحددتين، ولا تبدأ حاوية المصدر أو تطبق ترحيلات.

## قبل التشغيل

1. افتح Docker Desktop الموجود على جهازك. لا تحدث قاعدة البيانات أو صور Docker من أجل هذه النسخة.
2. أوقف الكتابة من API والعاملين مؤقتًا، إن كنت ستنسخ قاعدة البيانات والملفات في فترة واحدة: استخدم `Ctrl+C` في طرفيات تشغيلها أو **Stop** للحاويات المعنية فقط. اترك PostgreSQL يعمل. أوقف عمليات حذف الأدلة ورفع الملفات حتى نهاية النسخ. الأداة لا توقف أي خدمة تلقائيًا ولا تثبت خلو المصدر من الكتّاب.
3. لا تحذف أو تعيد إنشاء حاوية API الحالية قبل حفظ مستنداتها. لا تستخدم `docker compose down` أو `down -v` أو `docker system prune` أو إعادة ضبط Docker أثناء هذه المرحلة. إعداد `pnpm docker:up:app` يشغّل مهمة ترحيلات، ولذلك لا تستخدمه لمجرد تجهيز النسخ.
4. اختر مجلدًا خارج مستودع Git وغير مشارك للعامة، مع مساحة كافية للنسخة والاستعادة. الأداة لا تشفر الملفات ولا تدعي أنها تضبط أذونات Windows؛ استخدم قرصًا أو مجلدًا محميًا وتأكد من من يمكنه فتحه.

## 1. اعرض أسماء الحاويات فقط

في PowerShell:

```powershell
docker ps -a --format "table {{.Names}}\t{{.Image}}\t{{.Status}}"
```

يمكن مشاركة هذا الجدول لتحديد المصدر الصحيح. لا ترسل `docker inspect` الكامل أو محتوى ملفات `.env` أو قاعدة البيانات. إذا كانت `hsm-postgres` غير موجودة أو متوقفة، أرسل الجدول قبل محاولة إنشاء بديل؛ الحاوية الجديدة لا تعيد بيانات القديمة تلقائيًا.

## 2. شغّل أداة أول نسخة PostgreSQL

نزّل [HSM_First_Postgres_Backup.cjs](HSM_First_Postgres_Backup.cjs) إلى مجلد تعرفه. تحتاج الأداة Node الموجود لديك وDocker CLI فقط؛ لا تحتاج تثبيت حزم المشروع أو تشغيل API.

افتح PowerShell في المجلد الذي نزّلت إليه الأداة، ثم اختر مجلد النسخ خارج المستودع. تنشئ الأداة داخله مجلد تشغيل جديدًا وفريدًا، ولا تكتب فوق نسخة سابقة:

```powershell
$HsmBackupRoot = Join-Path $env:USERPROFILE 'HSM-Backups'
node .\HSM_First_Postgres_Backup.cjs --container hsm-postgres --database homeservicemarketplace --user postgres --out "$HsmBackupRoot" --verify-restore
if ($LASTEXITCODE -ne 0) { throw 'Backup or restore verification did not complete. Keep the output folder and review the reported step.' }
```

استبدل اسم الحاوية أو القاعدة فقط إذا أظهر فحص جهازك أسماء مختلفة. لا تمرر رابط اتصال يحتوي على كلمة مرور. لا تعالج رفض المصادقة بإضعاف إعدادات قاعدة المصدر.

الأداة تفحص أن اتصال Docker محلي، وتثبت هدفه لبقية التنفيذ. تقرأ تعريف الحاوية وحالة قاعدة البيانات دون عرض بيانات المستخدمين. تكتب الأرشيف كبايتات مباشرةً، فتتجنب تحويله إلى نص عبر إعادة توجيه PowerShell. يحتوي مجلد التشغيل على `database.dump` و`archive-list.txt` و`manifest.json`. تُحفظ بصمة SHA-256 وحجم الملف في التقرير، وتُختبر إمكانية قراءة فهرس الأرشيف.

عند طلب `--verify-restore`، تستخدم صورة PostgreSQL الموجودة نفسها لإنشاء حاوية اختبار جديدة باسم عشوائي، دون منافذ منشورة، وبشبكة `none`، وبلا ربط وحدات المصدر. لا يبدأ معها API أو عمال أو اتصالات WhatsApp أو دفع. الأداة لا تحذف الحاوية أو الملفات بعد الاختبار، حتى عند الفشل. هوية حاوية الاختبار تظهر في التقرير لتتم مراجعتها لاحقًا.

الاستعادة المبسطة تختبر قبول PostgreSQL للأرشيف في قاعدة معزولة مع تجاهل تطبيق المالك والصلاحيات أثناء هذا الاختبار. لا تثبت استعادة كلمات مرور الأدوار أو جميع سياسات الوصول أو النسخ المتزامن مع الوسائط. ولا تقارن أعداد الصفوف الحية على أنها لقطة واحدة؛ المصدر قد يتغير خارج فترة التوقف التي يديرها المشغل.

إذا فشل اختبار الاستعادة بعد نجاح إنشاء الملف، احتفظ بالمجلد كله. وجود ملف أو نجاح `pg_restore --list` وحده لا يكفي لتسجيل استعادة ناجحة. لا تعدّل الأصل لتجعل اختبار النسخة يمر.

## 3. احفظ ملفات الصور والهوية

### إذا كان API يعمل من PowerShell على Windows

افتح طرفية في **جذر مستودعك المحلي**. جذرا التخزين الافتراضيان هما `.media-uploads` و`.restricted-uploads`. الإصدارات السابقة قد تستخدم نظيريهما داخل `apps/api`. إذا وجدت المسارين القديم والجديد فاحفظهما منفصلين حتى المراجعة. القيم المخصصة لـ`LOCAL_STORAGE_DIR` و`RESTRICTED_STORAGE_DIR` تتقدم على هذه الافتراضات؛ انسخ مساراتها الحقيقية كذلك. لا تغيّر قيم الإعداد لتطابق الأمثلة.

```powershell
$ErrorActionPreference = 'Stop'
$HsmRepo = (Get-Location).Path
$HsmMediaCopy = Join-Path (Join-Path $env:USERPROFILE 'HSM-Backups') ('media-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $HsmMediaCopy -ErrorAction Stop | Out-Null
$HsmMediaCandidates = [ordered]@{
  'public-root' = (Join-Path $HsmRepo '.media-uploads')
  'restricted-root' = (Join-Path $HsmRepo '.restricted-uploads')
  'public-legacy' = (Join-Path $HsmRepo 'apps\api\.media-uploads')
  'restricted-legacy' = (Join-Path $HsmRepo 'apps\api\.restricted-uploads')
}
foreach ($HsmEntry in $HsmMediaCandidates.GetEnumerator()) {
  if (Test-Path -LiteralPath $HsmEntry.Value -PathType Container) {
    $HsmDestination = Join-Path $HsmMediaCopy $HsmEntry.Key
    Copy-Item -LiteralPath $HsmEntry.Value -Destination $HsmDestination -Recurse -Force -ErrorAction Stop
    Write-Host ('Copied: ' + $HsmEntry.Key)
  } else {
    Write-Host ('Not found; custom path may apply: ' + $HsmEntry.Key)
  }
}
Write-Host ('Media copy folder: ' + $HsmMediaCopy)
```

هذه نسخة أولية للمجلدات الموجودة؛ يجب بعد ذلك مقارنة قائمة الملفات وأحجامها وبصماتها مع المصدر وهو متوقف عن الكتابة. غياب المجلد الافتراضي ليس إثباتًا لعدم وجود ملفات. إذا كان المسار رابطًا رمزيًا أو junction أو قرصًا غير متاح، يلزم تحديد المصدر الحقيقي قبل قبول النسخة.

### إذا كان API يعمل داخل Docker

في إعداد Compose الذي راجعناه، الصور العامة على `/var/lib/hsm/media` في وحدة دائمة. **لم يُضبط `RESTRICTED_STORAGE_DIR` ولم يُضف له mount**. بما أن مجلد تشغيل الصورة هو `/app`، فقد تكون المستندات المقيدة عند `/app/.restricted-uploads` في طبقة الحاوية القابلة للكتابة. هذا استنتاج من الكود وليس إثباتًا لوجود ملفات في جهازك. لا تعِد إنشاء الحاوية قبل نسخ موضع المستندات الفعلي.

حدد اسم حاوية API من الجدول السابق، وأبقها متوقفة دون حذف. يمكن لـ`docker cp` القراءة من حاوية متوقفة. في PowerShell، استخدم اسمها الحقيقي بدل القيمة التوضيحية:

```powershell
$HsmApiContainer = 'PUT_THE_EXISTING_API_CONTAINER_NAME_HERE'
if ($HsmApiContainer -eq 'PUT_THE_EXISTING_API_CONTAINER_NAME_HERE') { throw 'Set the actual existing API container name first.' }
$HsmContainerCopy = Join-Path (Join-Path $env:USERPROFILE 'HSM-Backups') ('api-files-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $HsmContainerCopy -ErrorAction Stop | Out-Null
docker cp "${HsmApiContainer}:/var/lib/hsm/media" (Join-Path $HsmContainerCopy 'public')
if ($LASTEXITCODE -ne 0) { throw 'Public media copy failed. Preserve the existing container and inspect its configured path.' }
docker cp "${HsmApiContainer}:/app/.restricted-uploads" (Join-Path $HsmContainerCopy 'restricted')
if ($LASTEXITCODE -ne 0) { throw 'Restricted copy is not complete. The configured path may differ or be absent; do not assume there are no documents.' }
```

تتبع هذه الأوامر إعداد Docker المحلي المتحقق منه في الخطوة السابقة؛ لا تبدّل context خلالها. لا تنسخ ملفات قاعدة PostgreSQL الحية من وحدة البيانات بواسطة `Copy-Item` أو `docker cp` بدل `pg_dump`.

أبقِ بيانات هوية جذر التخزين والملفات المرافقة ضمن النسخة؛ لا تنتقِ الصور وحدها. لا تجعل مستندات الهوية عامة، ولا ترفع محتويات النسخة إلى GitHub أو المحادثة. لا تُعد هذه النسخة إصلاحًا لمشكلة mount؛ يُحضّر إصلاح الاستمرارية بعد حفظ الموجود وتحديد مساره الفعلي.

## 4. نسخة مستقلة والتحقق النهائي

بعد اكتمال النسخ المحلية، انقل نسخة مشفرة إلى قرص مستقل أو خدمة تخزين خاصة يختارها المالك. قرص آخر داخل الكمبيوتر أو مجلد آخر على القرص نفسه لا يحمي من فقد الجهاز. احتفظ بمفتاح فك التشفير في مكان مستقل وآمن. قارِن بصمة النسخة الأصلية والمنقولة، ثم أثبت فك التشفير والاستعادة من النسخة المنقولة، وليس من الملف الذي بقي في المجلد الأول فقط.

الأداة لا تنشئ اشتراك تخزين، ولا ترفع بيانات، ولا تعتمد سياسة احتفاظ أو RPO/RTO. في المرحلة التالية تُحدد سياسة النسخ التلقائي لقاعدة البيانات والملفات والأسرار وRedis بحسب دوره، وتُختبر الاستعادة مع تقييد إرسال الرسائل والمدفوعات. لا يُرقّى أي بند إلى «مكتمل» قبل وصول نتيجة تشغيل فعلية.

## ما ترسله للمراجعة

أرسل ملخص النجاح أو اسم المرحلة التي فشلت، وحجم النسخة، ونتيجة فحص الأرشيف والاستعادة، وجدول أسماء الحاويات عند الحاجة. لا ترسل ملف `.dump` أو الصور أو مستندات الهوية أو كلمات المرور أو ملفات الإعداد أو مخرجات أخطاء SQL التي تعرض صفوف بيانات.

## مصادر الإجراء

- [إعداد Docker المحلي](https://github.com/baraabd/homeservicemarketplace/blob/83989c484dae4c53b0fce96735bb29738559b3d9/infra/docker/docker-compose.yml).
- [صورة API ومجلد التشغيل](https://github.com/baraabd/homeservicemarketplace/blob/83989c484dae4c53b0fce96735bb29738559b3d9/apps/api/Dockerfile).
- [تحديد جذر التخزين](https://github.com/baraabd/homeservicemarketplace/blob/83989c484dae4c53b0fce96735bb29738559b3d9/apps/api/src/infrastructure/storage/storage-root.ts).
- [التخزين المقيد](https://github.com/baraabd/homeservicemarketplace/blob/83989c484dae4c53b0fce96735bb29738559b3d9/apps/api/src/infrastructure/storage/local-disk-restricted-storage.adapter.ts).
- [PostgreSQL 16: pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html) و[pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html).
- [Docker: نسخ الملفات من الحاوية](https://docs.docker.com/reference/cli/docker/container/cp/) و[شبكة none](https://docs.docker.com/engine/network/drivers/none/).

وثائق PostgreSQL تبيّن أن dump لقاعدة واحدة يمثل لقطة متسقة لتلك القاعدة، ولا ينسخ أدوار cluster أو ملفات الوسائط الخارجية. وثائق Docker تثبت إمكانية النسخ من الحاوية المتوقفة وأن `none` يبقي اتصال loopback داخل الحاوية. تبقى تفاصيل الجهاز والنسخة المنفذة بحاجة إلى تحقق محلي.
