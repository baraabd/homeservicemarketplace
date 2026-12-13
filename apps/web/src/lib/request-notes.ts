import { INTAKE_WORK_TYPE_LABELS } from '@homeservicemarketplace/contracts';

type Language = 'ar' | 'en';
type Detail =
  | { kind: 'answer'; label: string; value: string }
  | { kind: 'item'; text: string }
  | { kind: 'text'; text: string };

export interface PublishedScope {
  language: Language;
  title: string;
  inspection?: string;
  details: Detail[];
  narrative?: { label: string; value: string };
}

// Published requests and bookings carry the frozen, single-language text of
// the review. Only interpret the known line format from intake-policy.ts.
// A handwritten note (including one containing questions) stays plain text.
const format = {
  ar: {
    multiple: / — عدد الأعمال: \d+$/u,
    item: /^العمل \d+: /u,
    inspection: 'يلزم تأكيد التفاصيل بمعاينة المهني قبل اعتماد التنفيذ أو السعر.',
    narrative: 'وصف العميل:',
  },
  en: {
    multiple: / — \d+ work items$/u,
    item: /^Item \d+: /u,
    inspection: 'Professional assessment is needed before final work or pricing is agreed.',
    narrative: 'Customer description:',
  },
};

// These historical labels have no terminal question mark. Match only a
// complete prompt, so punctuation in a user's answer cannot become its label.
const legacyPrompts = {
  ar: [
    'حدد الغرفة أو الموضع لتسهيل وصول المهني',
    'العلامة والطراز إن كنت تعرفهما',
    'العلامة والطراز للقطعة الجديدة إن كنت تعرفهما',
    'العلامة والطراز للقطعة البديلة إن كنت تعرفهما',
    'قياسات تقريبية إن كنت تعرفها',
    'الأبعاد التقريبية إن كانت معروفة',
    'حدد القطعة أو الخدمة المطلوبة',
    'صف الملاحظة الأخرى كما تراها',
    'قدرة النظام أو عدد البطاريات إن كنت تعرفه',
    'اكتب رمز الخطأ الظاهر إن وجد',
    'اسم الجهاز الطبي ونوع الخدمة الفنية المطلوبة',
    'اسم التطبيق أو النظام الحالي إن عُرف',
    'اسم القمر أو القنوات المطلوبة إن عُرف',
    'ما الذي لاحظته على الجزء المختار؟ يمكنك اختيار أكثر من عرض.',
  ],
  en: [
    'Identify the room or position for the professional',
    'Brand and model, if known',
    'Brand and model of the new item, if known',
    'Brand and model of the replacement item, if known',
    'Approximate dimensions, if known',
    'Specify the item or service needed',
    'Describe the other observation in your own words',
    'System capacity or battery count, if known',
    'Enter the displayed error code, if any',
    'Medical equipment name and technical service required',
    'Existing app or system name, if known',
    'Satellite or desired channels, if known',
    'What have you noticed about this item? Select all that apply.',
  ],
};

function languageOf(title: string): Language | undefined {
  return (['ar', 'en'] as const).find(
    (lang) =>
      format[lang].multiple.test(title) ||
      Object.values(INTAKE_WORK_TYPE_LABELS).some((label) => title.startsWith(`${label[lang]} — `)),
  );
}

export function readPublishedScope(description: string): PublishedScope | null {
  const [title, ...lines] = description.split(/\r?\n/u);
  if (!title || !lines.length) return null;
  const language = languageOf(title);
  if (!language) return null;
  const labels = format[language];
  const scope: PublishedScope = { language, title, details: [] };
  for (const [index, line] of lines.entries()) {
    if (line.startsWith(labels.narrative)) {
      // The rest belongs to the customer, even when it contains another
      // question, work-item heading, colon, blank line or mixed-direction text.
      scope.narrative = {
        label: labels.narrative,
        value: lines.slice(index).join('\n').slice(labels.narrative.length).trimStart(),
      };
      break;
    }
    if (index === 0 && line === labels.inspection) {
      scope.inspection = line;
    } else if (labels.multiple.test(title) && labels.item.test(line)) {
      scope.details.push({ kind: 'item', text: line });
    } else {
      const end =
        legacyPrompts[language].find((prompt) => line.startsWith(`${prompt} `))?.length ??
        line.search(/[؟?]\s/u) + 1;
      if (end > 0) {
        scope.details.push({
          kind: 'answer',
          label: line.slice(0, end),
          value: line.slice(end).trimStart(),
        });
      } else {
        // Older templates and free-text prompts have no dependable boundary.
        scope.details.push({ kind: 'text', text: line });
      }
    }
  }
  return scope.details.some((detail) => detail.kind === 'answer') ? scope : null;
}
