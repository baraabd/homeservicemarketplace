# تشغيل مدوّنة بأمرك ولوحة التحرير محليًا على Windows

اتّبع الخطوات بعد دمج تغييرات المدونة في `develop`. ستشغّل الواجهة وواجهة البرمجة محليًا، وتراجع مقالًا تجريبيًا بحسابين، وتتحقق مما يراه الزائر. لا تُرسل خريطة الموقع المحلية إلى Google. نشر المقال هنا يغيّر بيانات قاعدة التجربة وحدها.

## ١. تجهيز نسخة المشروع

استخدم PowerShell مع Git وDocker Desktop بوضع حاويات Linux وNode.js بالإصدار المثبّت في `.nvmrc`، وهو `24.21.0` عند كتابة الدليل. اختر أحد المسارين، وشغّل الأوامر من جذر المشروع حيث يوجد `pnpm-workspace.yaml`. توقّف عند أي خطأ قبل الانتقال إلى الأمر التالي.

**لنسخة جديدة** افتح مجلدًا مناسبًا على جهازك ثم نفّذ الآتي.

```powershell
git clone --branch develop https://github.com/baraabd/homeservicemarketplace.git bamrak-blog
Set-Location .\bamrak-blog
```

**لنسخة موجودة** انتقل أولًا إلى مجلدها وأوقف خوادم التطوير السابقة، ثم افحص حالة الملفات.

```powershell
git status --short --branch
```

إذا ظهر عمل محلي غير محفوظ، فاحتفظ به واستخدم نسخة جديدة منفصلة. إذا كانت الشجرة نظيفة، حدّث الفرع دون فرض الدمج.

```powershell
git fetch origin
git switch develop
git pull --ff-only origin develop
```

**في الحالتين** سجّل مسار المشروع ورقم النسخة. إذا لم يظهر ملف محرّر الإعلان، فتحقّق من الفرع ومن وصول الدمج قبل المتابعة.

```powershell
Get-Location
git rev-parse --short HEAD
Test-Path .\apps\web\src\app\features\editorial\SponsorPanel.tsx
node --version
docker compose version
corepack enable
corepack prepare pnpm@10.32.1 --activate
pnpm --version
pnpm runtime:check
pnpm install --frozen-lockfile
```

## ٢. بناء بيئة تطوير معزولة

خصّص هذه النسخة للتطوير وحده. استخدم Docker المحلي على جهاز موثوق، لأن ملف Compose ينشر منافذ الخدمات على الجهاز. لا تستخدم سياق Docker بعيدًا أو إعدادات الإنتاج أو بيانات عملاء حقيقية. افحص `docker context ls` وتأكد من أن السياق النشط محلي. إذا كنت تستخدم ملفات بيئة خاصة لمشروع آخر، اختر نسخة منفصلة.

انسخ المثال مرة واحدة فقط. راجع الملف قبل تشغيل أي أمر يكتب في قاعدة البيانات.

```powershell
if (-not (Test-Path -LiteralPath .\.env)) {
  Copy-Item -LiteralPath .\.env.example -Destination .\.env
}
notepad .\.env
```

عدّل القيم الموجودة في `.env` واحتفظ ببقية إعدادات التطوير. سننشئ قاعدة مستقلة اسمها `bamrak_blog_local` في الخطوة التالية. خصّص رقم قاعدة Redis غير مستخدم للتجربة، مثل `14`.

```dotenv
NODE_ENV=development
APP_ENV=dev
PORT=4000
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/bamrak_blog_local
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_DB=14
FRONTEND_URL=http://localhost:5173
CORS_ORIGINS=http://localhost:5173
PUBLIC_API_URL=http://localhost:4000
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
REQUEST_INTAKE_AI_ENABLED=false
SPECIALTY_AI_ENABLED=false
STORAGE_DRIVER=b2
```

- ولّد قيمة خاصة لـ `JWT_ACCESS_SECRET` إذا كانت فارغة أو ما زالت قيمة المثال. ينقل الأمر التالي القيمة إلى حافظة Windows. الصقها بعد علامة المساواة واحفظ الملف ثم امسحها من الحافظة.
- يتطلب تشغيل API محليًا حاوية Backblaze B2 خاصة بالتطوير ومفتاح تطبيق مقيّد بها، حتى عند تجربة مقال نصّي. ضع القيم الحقيقية لـ `B2_BUCKET` و`B2_KEY_ID` و`B2_APPLICATION_KEY` في `apps/api/.env.local` فقط. راجع [إعداد B2 للتطوير](development/backblaze-b2.md). يتطلب هذا الاعتماد اتصالًا خارجيًا. لا تحتاج التجربة إلى رفع ملفات أو تشغيل فحص الوثائق.
- تأكد من عدم وجود قيم متعارضة في متغيرات PowerShell أو `apps/api/.env.local` أو `apps/api/.env` أو `.env.local`، خصوصًا للاتصال بقاعدة البيانات وتحديد المدير الرئيسي. لا تضع أسرارًا في `VITE_` أو في Git. اترك مفاتيح الرسائل الخارجية والتتبّع فارغة.

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))" | Set-Clipboard
```

## ٣. بدء الخدمات وإعداد قاعدة التجربة

في النافذة الأولى ثبّت وجهة أدوات قاعدة البيانات صراحةً على القاعدة المحلية. شغّل PostgreSQL وRedis وMailpit فقط. انتظر جاهزية PostgreSQL وRedis قبل المتابعة.

```powershell
$env:NODE_ENV = 'development'
$env:APP_ENV = 'dev'
$env:DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/bamrak_blog_local'
pnpm docker:up
docker compose -f infra/docker/docker-compose.yml ps
docker compose -f infra/docker/docker-compose.yml exec -T postgres pg_isready -U postgres
```

**لأول تشغيل فقط** أنشئ قاعدة فارغة. إذا كانت موجودة مسبقًا ولم تكن متأكدًا من محتواها، توقّف واختر اسمًا جديدًا متطابقًا في جميع الأوامر والملفات. إذا كانت قاعدة تجربتك المهيّأة سابقًا فتجاوز الإنشاء وتهيئة الحسابات وقناة البريد.

```powershell
docker compose -f infra/docker/docker-compose.yml exec -T postgres createdb -U postgres bamrak_blog_local
```

**عند التأسيس وبعد تحديث المشروع** ولّد عميل Prisma وابنِ حزمة قاعدة البيانات ثم طبّق الترحيلات المعلّقة على قاعدة التجربة.

```powershell
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/database build
pnpm --filter @homeservicemarketplace/database migrate:deploy
```

**للقاعدة الفارغة التي أنشأتها للتو فقط** أضف بيانات التطوير. إعادة `seed` قد تعيد تعيين كلمات مرور الحسابات التجريبية وصلاحياتها. لا تستخدم إعادة ضبط قاعدة البيانات عند التحديث.

```powershell
pnpm --filter @homeservicemarketplace/database seed
```

تستخدم المنصة واتساب افتراضيًا عند غياب إعداد قناة التحقّق. لاختيار البريد في هذه القاعدة التجريبية الجديدة دون استبدال إعداد سابق، شغّل المقطع كاملًا قبل بدء API. يجب أن يعرض الاستعلام `email`. تصل رسائل التحقق إلى [Mailpit المحلي](http://localhost:8025/) عبر المنفذ `1025`.

```powershell
@'
INSERT INTO "PlatformSetting" ("key", "value", "updatedAt", "updatedBy")
VALUES ('auth.otpChannel', '"email"'::jsonb, NOW(), NULL)
ON CONFLICT ("key") DO NOTHING;
SELECT "value" FROM "PlatformSetting" WHERE "key" = 'auth.otpChannel';
'@ | docker compose -f infra/docker/docker-compose.yml exec -T postgres psql -U postgres -d bamrak_blog_local -v ON_ERROR_STOP=1
```

## ٤. تعيين حساب الاعتماد

تُنشئ التهيئة حسابَي إدارة تجريبيين. سنستخدم `admin@admin.com` للتحرير و`test1@admin.com` لاعتماد النشر. كلمات مرورهما التجريبية موثّقة بجانب كل حساب في [ملف تهيئة التطوير](../packages/database/src/seed.ts). استخدمها في هذه القاعدة المحلية فقط.

للتأكد من دور المدير واستخراج معرّف حساب الاعتماد شغّل الأمر التالي في النافذة الأولى.

```powershell
pnpm --filter @homeservicemarketplace/database grant:admin test1@admin.com
notepad .\.env
```

انسخ قيمة `userId` من النتيجة دون علامتَي الاقتباس وضعها بعد `PRIMARY_ADMIN_USER_ID=` في `.env`. استخدم المعرّف الداخلي للحساب. عنوان البريد ودور الإدارة وحدهما لا يمنحان صلاحية النشر. احفظ الملف وأعد تشغيل API إذا كان يعمل. عند العودة إلى قاعدة مهيّأة احتفظ بالمدير الرئيسي الذي عيّنته لها.

## ٥. تشغيل الخادم والواجهة

**النافذة الأولى** شغّل API واتركها مفتوحة.

```powershell
pnpm --filter @homeservicemarketplace/api dev
```

**النافذة الثانية** افتح PowerShell في جذر نسخة المشروع نفسها. انتظر استجابة `200` من فحص الجاهزية وتحقّق من ظهور `"otpChannel":"email"` قبل تسجيل الدخول. إذا ظهرت قناة مختلفة، راجع اسم قاعدة البيانات وإعداد البريد وأعد تشغيل API.

```powershell
(Invoke-WebRequest -UseBasicParsing http://localhost:4000/health/ready).StatusCode
curl.exe -fsS http://localhost:4000/v1/auth/config
$env:VITE_API_URL = 'http://localhost:4000'
pnpm --filter @homeservicemarketplace/web dev
```

استخدم `localhost` باستمرار في النوافذ. يحجز Vite المنفذ `5173`. عند تعارض المنافذ تأكد من عدم تشغيل نسخة ثانية من API داخل Docker. افتح [الصفحة الرئيسية](http://localhost:5173/) و[إدارة المقالات](http://localhost:5173/admin/tracking?report=editorial).

## ٦. تجربة التحرير والمراجعة والإعلان

1. سجّل الدخول بحساب المحرّر `admin@admin.com` وافتح مساحة الإدارة. إذا طُلب رمز تحقق افتح [Mailpit](http://localhost:8025/) واختر الرسالة الموجهة إلى هذا الحساب.
2. اختر **مقال جديد** وحدّد **ديكور**. اختر رابطًا فريدًا مثل `paint-alep-01` بحروف إنجليزية صغيرة وأرقام وشرطات. يثبت الرابط بعد أول حفظ. اكتب عنوانًا ووصفًا ونصًا من عدة فقرات، وافصل بينها بسطر فارغ. ابدأ فقرة مستقلة بـ `## ` لعنوان فرعي.
3. اختر **إضافة إعلان**. جرّب الاسم «ألوان للتجربة» والنص «اكتشف مجموعة الألوان المناسبة لغرفة الجلوس» والزر «استكشف الألوان» والرابط `https://paint.example.com/offers` دون فتحه. اختر وسط المقال أو نهايته، وحدّد فترة تشمل اليوم بتوقيت دمشق. يشمل العرض يومَي البداية والنهاية. الإعلان اختياري، ويقبل رابط HTTPS مباشرًا دون شيفرة إعلانية.
4. افتح **معاينة المقال** وتحقّق من الصورة والنص وموضع الإعلان. تعرض المعاينة الإعلان حتى خارج فترته لمراجعته. اختر **حفظ المسوّدة** ثم **إرسال للمراجعة**. تُقفل المسوّدة إلى حين قرار المدير الرئيسي.
5. في نافذة خاصة منفصلة، سجّل الدخول بحساب `test1@admin.com` وافتح [إدارة المقالات](http://localhost:5173/admin/tracking?report=editorial). افتح المسوّدة وراجع النص ووجهة الإعلان وتواريخه. اختر **إعادة للتحرير** لتجربة دورة تصحيح، أو **نشر المقال**، ثم أقرّ بمراجعة الإعلان واضغط **تأكيد**.
6. تحقّق كزائر من [الصفحة الرئيسية](http://localhost:5173/) و[المدونة](http://localhost:5173/guides) و[صفحة المقال](http://localhost:5173/guides/paint-alep-01). بعد انتهاء الفترة يختفي الإعلان وحده. لإزالته يدويًا اختر **حذف الإعلان** ثم احفظ وأرسل واعتمد التعديل. تبقى النسخة السابقة ظاهرة حتى اعتماد التعديلات أو سحب المقال.

## ٧. اختبار ما يصل إلى الزائر من الخادم

في نافذة ثالثة نفّذ الأوامر قبل النشر وبعده، ثم أعدها بعد **سحب المقال** إن أردت اختبار السحب. استبدل الرابط المختصر إذا اخترت اسمًا مختلفًا. استخدم مقالًا جديدًا لهذا الاختبار.

```powershell
$slug = 'paint-alep-01'
$site = 'http://localhost:5173'
curl.exe -sS -o NUL -w "%{http_code}\n" "$site/guides/$slug"
$map = Invoke-WebRequest -UseBasicParsing "$site/sitemap-guides.xml"
$map.Content.Contains("/guides/$slug")
```

| حالة المقال                | صفحة المقال | رابط المقال في الخريطة |
| -------------------------- | ----------- | ---------------------- |
| مسوّدة جديدة أو أول مراجعة | `404`       | `False`                |
| منشور                      | `200`       | `True`                 |
| مسحوب                      | `404`       | `False`                |

بعد النشر تحقّق من وصول المقال داخل HTML وظهور وسم الإعلان ضمن فترته.

```powershell
$page = Invoke-WebRequest -UseBasicParsing "$site/guides/$slug"
$page.Headers['Content-Type']
$page.Content.Contains('<article')
$page.Content.Contains('rel="sponsored')
```

يمرّ الطلبان عبر [وكيل Vite](../apps/web/publishing-proxy.ts) إلى `/v1/editorial/guides/<slug>` و`/v1/editorial/sitemap` على المنفذ `4000`. إذا ظهرت واجهة التطبيق مكان XML، فتأكد من أنك شغّلت نسخة الويب المحدّثة بأمر `dev` وبعنوان API المحلي. لا يثبت نجاح الفحص المحلي أن نسخة الإنتاج نُشرت أو فُهرست.

## ٨. الإيقاف والعودة للعمل

اضغط `Ctrl+C` في نافذتَي الواجهة وAPI. إذا كنت أنت من بدأ خدمات Docker ولا يستخدمها مشروع آخر، أوقفها مع الاحتفاظ بالبيانات.

```powershell
docker compose -f infra/docker/docker-compose.yml stop postgres redis mailpit
```

في التشغيل اللاحق أعد تشغيل الخدمات بـ `pnpm docker:up` ثم اتبع الخطوة ٥. بعد جلب تحديثات جديدة كرّر تثبيت الاعتمادات وتوليد العميل والبناء والترحيلات في الخطوتين ١ و٣. لا تعِد إنشاء القاعدة أو ملء البيانات أو منح الصلاحيات كل مرة.
