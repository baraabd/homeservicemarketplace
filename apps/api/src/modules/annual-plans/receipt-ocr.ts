import { execFile } from 'node:child_process';
import { AppError } from '../../shared/errors/app-error';
import { MAX_RECEIPT_BYTES, settlementInput } from './shamcash.policy';

const MAX_CONCURRENT = 2;
let running = 0;

function unavailable() {
  return new AppError('DEPENDENCY_UNAVAILABLE', 'Receipt analysis unavailable.', 503, {
    reason: 'OCR_UNAVAILABLE',
  });
}

/** Tesseract loads available models, including English alone on hosts without ara.
 * The child receives the re-encoded receipt on stdin and a minimal environment.
 * Keep diagnostics and raw OCR text out of logs and API responses. */
function readText(bytes: Buffer) {
  return new Promise<string>((resolve, reject) => {
    const { PATH, SystemRoot, TESSDATA_PREFIX } = process.env;
    const child = execFile(
      'tesseract',
      ['stdin', 'stdout', '-l', 'eng+ara', '--psm', '6'],
      {
        shell: false,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 8000,
        killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024,
        env: { PATH, SystemRoot, TESSDATA_PREFIX, OMP_THREAD_LIMIT: '1', OMP_NUM_THREADS: '1' },
      },
      (error, text) => (error ? reject(unavailable()) : resolve(text)),
    );
    // An early process exit can close the pipe before the complete input is written.
    child.stdin?.on('error', () => child.kill('SIGKILL')).end(bytes);
  });
}

const referenceLabel =
  /(?:transaction|transfer|payment|receipt) (?:id|no\.?|number|ref(?:erence)?)|ref(?:erence)?(?: (?:id|number|no\.?))?|(?:رقم|معرف) (?:العملية|المعاملة|الحوالة|التحويل|المرجع|الدفع|الإيصال|الايصال)|الرقم المرجعي/iu;
const amountLabel =
  /(?:total |transfer |payment )?amount(?: paid| received)?|المبلغ(?: المحول| المستلم| المدفوع)?|مبلغ (?:التحويل|الحوالة|الدفع)/iu;
const dateLike =
  /^(?:\d{1,4}[-./]\d{1,2}[-./]\d{1,4}|(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))$/u;
const syp = /^(?:SYP|ل\. ?س\.?|ليرة سورية) *| *(?:SYP|ل\. ?س\.?|ليرة سورية)$/iu;

function receiptAmount(value: string) {
  if (!syp.test(value)) return null;
  const digits = value.replace(syp, '').trim();
  // A single period could be a decimal point. Accept dotted grouping only
  // with multiple complete groups, and never round an actual fraction.
  const dotted = /^\d{1,3}(?:\.\d{3}){2,3}$/u.test(digits);
  if (!dotted && !/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:[.٫]0{1,2})?$/u.test(digits)) return null;
  const whole = dotted ? digits.replaceAll('.', '') : digits.replaceAll(',', '').split(/[.٫]/u)[0];
  const result = settlementInput.shape.amountSyp.safeParse(Number(whole));
  return result.success ? result.data : null;
}

function field(line: string, label: RegExp): string | null {
  const match = label.exec(line);
  if (!match) return null;
  // Some RTL images produce the amount/reference before its Arabic label.
  const before = line.slice(0, match.index);
  const after = line.slice(match.index + match[0].length);
  if (!before && /^[ :#]/u.test(after)) return after.replace(/^[ :#]+/u, '');
  if (!after && /[ :#]$/u.test(before) && /\p{Script=Arabic}/u.test(match[0]))
    return before.replace(/[ :#]+$/u, '');
  return null;
}

function single<T>(values: Set<T>) {
  return values.size === 1 ? [...values][0] : null;
}

/** Suggestions only. Ambiguous values, unlabeled numbers and non-SYP amounts
 * must stay blank for the reviewer to check against the receiving account. */
export function receiptSuggestions(text: string) {
  const references = new Set<string>();
  const amounts = new Set<number>();
  let uncertainAmount = false;
  const normalized = text
    .normalize('NFKC')
    .replace(/\p{Bidi_Control}|\u0640|[\u064b-\u065f]/gu, '')
    .replace(/[٠-٩۰-۹]/gu, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/٬/gu, ',');
  for (const raw of normalized.split(/\r?\n/u)) {
    if (raw.length > 256) continue;
    const line = raw
      .trim()
      .replace(/\s+/gu, ' ')
      .replace(/\(SYP\) *:?|SYP *:/iu, 'SYP ');
    const ref = field(line, referenceLabel);
    if (ref && /\d/u.test(ref) && !dateLike.test(ref)) {
      const result = settlementInput.shape.transactionRef.safeParse(ref);
      if (result.success) references.add(result.data);
    }
    const value = field(line, amountLabel);
    if (!value) continue;
    const amount = receiptAmount(value);
    if (amount === null) uncertainAmount = true;
    else amounts.add(amount);
  }
  return {
    transactionRef: single(references),
    amountSyp: uncertainAmount ? null : single(amounts),
  };
}

export async function analyzeReceiptNumbers(bytes: Buffer) {
  if (!bytes.length || bytes.length > MAX_RECEIPT_BYTES || running >= MAX_CONCURRENT)
    throw unavailable();
  running++;
  try {
    return receiptSuggestions(await readText(bytes));
  } catch {
    throw unavailable();
  } finally {
    running--;
  }
}
