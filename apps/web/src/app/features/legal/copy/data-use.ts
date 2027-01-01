import type { LegalLang } from './legal-navigation.copy';

// Operational information, kept apart from the immutable, versioned policy
// and its consent record. Both account surfaces use the same deletion copy.
export const deletionPath = '/legal/delete-account';
export const deletionLogin = '/login?returnTo=' + encodeURIComponent(deletionPath);

export const deletionCopy = {
  en: {
    title: 'Delete your BAmrak account',
    intro:
      'Your BAmrak account covers your customer and professional profiles. You can delete it here in your browser or in the app under Settings → Delete account.',
    before: 'Before you confirm',
    steps:
      'Complete or cancel open requests, withdraw pending quotes and resolve active bookings, disputes and pending payments or refunds. Sign in again if more than ten minutes have passed. Select Delete account, check the account shown, type DELETE and confirm.',
    removed: 'What deletion removes',
    effect:
      'Deletion is permanent. You lose both profiles and any remaining plan time. All sessions end. Manage any recurring store subscription separately in your app store. We remove sign-in details, device notification registrations, saved addresses, unpublished drafts and public profile details. Avatar and portfolio files are scheduled for removal.',
    retained: 'What stays on record',
    records:
      'We retain a disabled account reference for submitted requests and bookings. Their details, including any saved address snapshots, may remain alongside messages, support and dispute history, verification evidence, financial records, consent and audit logs. These records have no automatic deletion date in this process.',
    login: 'Sign in to delete your account',
    loading: 'Checking your session…',
    staff: 'Staff members need to contact an administrator to remove their account.',
    privacy: 'Read the Privacy Notice',
  },
  ar: {
    title: 'حذف حسابك في بأمرك',
    intro:
      'يشمل حسابك في «بأمرك» ملفّي العميل والمهني. يمكنك حذفه هنا من المتصفح أو من «الإعدادات» ثم «حذف الحساب» داخل التطبيق.',
    before: 'قبل تأكيد الحذف',
    steps:
      'أكمل الطلبات المفتوحة أو ألغها، واسحب العروض المعلّقة، وأنهِ الحجوزات والنزاعات وانتظر تسوية المدفوعات والمبالغ المستردة. سجّل الدخول مجددًا إذا مرّت أكثر من عشر دقائق. اختر «حذف الحساب»، وراجع الحساب المعروض، ثم اكتب «حذف» وأكّد العملية.',
    removed: 'ما يُحذف',
    effect:
      'الحذف نهائي. تفقد ملفّي العميل والمهني وما تبقّى من مدة الباقة، وتنتهي جميع جلساتك. يمكنك إدارة اشتراك المتجر المتجدّد بشكل منفصل من متجر التطبيقات. نحذف بيانات الدخول وتسجيلات الإشعارات والعناوين المحفوظة والمسودات غير المنشورة وبيانات الملف العام. نُدرج صورة الملف وصور معرض الأعمال ضمن الملفات المقرّر حذفها.',
    retained: 'ما نحتفظ به',
    records:
      'نحتفظ بمعرّف حساب معطّل لربط الطلبات المقدّمة والحجوزات. قد تبقى تفاصيلها بما فيها نسخ العناوين وقت الحجز، إلى جانب الرسائل وسجلّ الدعم والنزاعات وأدلة التحقق والسجلات المالية والموافقات وسجلات التدقيق. لا تُحدّد هذه العملية موعدًا تلقائيًا لحذف تلك السجلات.',
    login: 'سجّل الدخول لحذف حسابك',
    loading: 'جارٍ التحقق من جلستك…',
    staff: 'لحذف حساب موظف، يُرجى التواصل مع الإدارة.',
    privacy: 'اقرأ إشعار الخصوصية',
  },
} satisfies Record<LegalLang, Record<string, string>>;

type Topic =
  | 'identity'
  | 'photos'
  | 'location'
  | 'trip'
  | 'communication'
  | 'subscriptions'
  | 'diagnostics'
  | 'choices';
type Guide = {
  title: string;
  topics: Record<Topic, [heading: string, text: string]>;
};

export const dataUse: Record<LegalLang, Guide> = {
  en: {
    title: 'How the app uses data and permissions',
    topics: {
      identity: [
        'Account and sign-in',
        'We use your name and contact details for your account. The selected delivery service sends a verification code by email or WhatsApp. Browsers use session cookies. The installed app stores the refresh credential in secure device storage.',
      ],
      photos: [
        'Camera and files',
        'Take a photo or choose a saved file for a request or chat. The people who can view that request or conversation can see its attachments. Professionals can also submit a public profile photo, work samples and restricted identity or receipt images for review.',
      ],
      location: [
        'Addresses and work area',
        'You can enter an address or city manually. Device location can place a pin. With permission, an empty professional work area can fill automatically and save as a draft. OpenStreetMap receives coordinates for address or city lookup and requests for the map area you view.',
      ],
      trip: [
        'Live location',
        'A professional can choose to share their precise location with the booked customer. Sharing stops on leaving the booking screen, switching to the background or starting work. The last live point expires within 45 seconds of the last update.',
      ],
      communication: [
        'Calls and alerts',
        'The microphone carries audio in voice calls. If you choose voice search, your browser may send audio to its speech service. BAmrak receives the text you decide to include in a request. If you enable alerts, we register a device token or browser subscription. Apple, Google or your browser’s push service delivers order and chat alerts without message text.',
      ],
      subscriptions: [
        'Paid subscriptions',
        'For in-app subscriptions, the app store handles payment. When enabled, RevenueCat processes an opaque billing ID, store and product details and receipt status to verify purchases and restore access. The app does not collect card details directly.',
      ],
      diagnostics: [
        'Activity and reliability',
        'We use account and device identifiers, IP addresses, security events, app errors and performance details to secure accounts, troubleshoot failures and support you. An open app can retry pending chat messages after reconnection. For a related support or safety ticket or booking dispute, authorised reviewers can open messages for up to ten minutes at a time. Only an authorised primary administrator can open a saved draft for a related ticket. We log who accessed the record, when and why, without copying its text. Review notes and pinned references follow the dispute retention schedule.',
      ],
      choices: [
        'Your choices',
        'Change camera, microphone and location permissions in device or browser settings. Turn off device alerts in Settings. Deleting your account removes access to both profiles. Some records remain, including bookings, messages, verification and financial records.',
      ],
    },
  },
  ar: {
    title: 'كيف يستخدم التطبيق بياناتك والأذونات',
    topics: {
      identity: [
        'الحساب وتسجيل الدخول',
        'نستخدم اسمك وبيانات التواصل لإدارة حسابك. تُرسل خدمة التوصيل المحددة رمز التحقق عبر البريد الإلكتروني أو واتساب. يستخدم المتصفح ملفات تعريف ارتباط للجلسة، ويحفظ التطبيق المثبّت مفتاح تجديد الجلسة في مخزن الجهاز الآمن.',
      ],
      photos: [
        'الكاميرا والملفات',
        'يمكنك التقاط صورة أو اختيار ملف محفوظ للطلب أو المحادثة. يستطيع من يطّلع على الطلب أو المحادثة رؤية مرفقاتهما. يمكن للمهني أيضًا تقديم صورة عامة لملفه ونماذج لأعماله وصور هوية أو إيصالات يقتصر الاطلاع عليها على المراجعين المخوّلين.',
      ],
      location: [
        'العناوين ومنطقة العمل',
        'يمكنك كتابة العنوان أو المدينة يدويًا أو تحديد نقطة باستخدام موقع الجهاز. إذا سبق منح الإذن، قد تُملأ منطقة عمل المهني الفارغة تلقائيًا وتُحفظ كمسوّدة. تتلقّى خدمة OpenStreetMap الإحداثيات لمعرفة العنوان أو المدينة، وطلبات عرض المنطقة على الخريطة.',
      ],
      trip: [
        'الموقع المباشر',
        'يستطيع المهني اختيار مشاركة موقعه الدقيق مع عميل الحجز. تتوقف المشاركة عند مغادرة شاشة الحجز أو انتقال التطبيق إلى الخلفية أو بدء العمل. تنتهي صلاحية آخر نقطة مباشرة خلال ٤٥ ثانية من آخر تحديث.',
      ],
      communication: [
        'المكالمات والتنبيهات',
        'ينقل الميكروفون صوتك في المكالمات. عند اختيار البحث الصوتي قد يرسل متصفّحك الصوت إلى خدمة الإملاء، وتتلقى بأمرك النص الذي تقرّر تضمينه في الطلب. إذا فعّلت التنبيهات، نسجّل رمز الجهاز أو اشتراك المتصفح. توصل آبل أو جوجل أو خدمة إشعارات المتصفح تنبيهات الطلبات والمحادثات دون نص الرسالة.',
      ],
      subscriptions: [
        'الاشتراكات المدفوعة',
        'يتولّى متجر التطبيقات دفع الاشتراكات داخل التطبيق. عند تفعيل خدمة RevenueCat، تعالج معرّف فوترة لا يكشف اسمك وبيانات المتجر والمنتج وحالة الإيصال للتحقق من المشتريات واستعادة الوصول. لا يجمع التطبيق بيانات البطاقة مباشرةً.',
      ],
      diagnostics: [
        'النشاط وموثوقية الخدمة',
        'نستخدم معرّفات الحساب والجهاز وعنوان الإنترنت وأحداث الأمان وأخطاء التطبيق وبيانات الأداء لحماية الحسابات وحل الأعطال وتقديم الدعم. قد يعيد التطبيق المفتوح إرسال رسائل الدردشة المعلّقة عند عودة الاتصال. يمكن للمراجعين المخوّلين الاطلاع على الرسائل لمدة لا تتجاوز عشر دقائق في كل مرة لمعالجة تذكرة دعم أو سلامة مرتبطة أو نزاع على الحجز. يقتصر فتح نص المسودة المحفوظة على المسؤول الرئيسي المخوّل عند وجود تذكرة مرتبطة. نسجّل هوية المراجع ووقت الاطلاع وسببه دون نسخ النص إلى السجل. تخضع ملاحظات المراجعة ومراجع الرسائل المثبّتة لمدة الاحتفاظ ببيانات النزاع.',
      ],
      choices: [
        'خياراتك',
        'يمكنك تغيير أذونات الكاميرا والميكروفون والموقع من إعدادات الجهاز أو المتصفح، وإيقاف تنبيهات الجهاز من الإعدادات. يُنهي حذف الحساب الوصول إلى ملفّيك مع بقاء بعض السجلات، ومنها الحجوزات والرسائل وسجلات التحقق والمعاملات المالية.',
      ],
    },
  },
};
