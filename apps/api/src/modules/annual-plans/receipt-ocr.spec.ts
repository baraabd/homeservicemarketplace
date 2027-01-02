import { execFile } from 'node:child_process';
import { analyzeReceiptNumbers, receiptSuggestions } from './receipt-ocr';
import { MAX_RECEIPT_BYTES } from './shamcash.policy';

jest.mock('node:child_process', () => ({ execFile: jest.fn() }));

describe('Receipt number suggestions', () => {
  it.each([
    ['Transaction ID: tx-2815\nAmount: SYP 1,000,000', 'TX-2815', 1_000_000],
    ['Transfer No. #AB126\nAmount (SYP): 1500000.00', 'AB126', 1_500_000],
    ['رقم المعاملة: ١٢٣٤٥\nAmount SYP: 1.800.000', '12345', 1_800_000],
    ['Ref: 55555\nAmount paid: 1000000 ل.س', '55555', 1_000_000],
    ['رَقْم العمليـة: ١٢٣٤٥٦\nالمبلغ: ١٬٠٠٠٬٠٠٠ ليرة سورية', '123456', 1_000_000],
    ['\u200fرقم الحوالة : ۱۲۳۴۵\r\nمبلغ التحويل: ۱٬۵۰۰٬۰۰۰٫۰۰ SYP', '12345', 1_500_000],
    ['٩٨٧٦٥٤ : الرقم المرجعي\n1,800,000 ل.س. : المبلغ', '987654', 1_800_000],
  ])('recognizes the labeled values in %s', (text, transactionRef, amountSyp) => {
    expect(receiptSuggestions(text)).toEqual({ transactionRef, amountSyp });
  });

  it.each([
    'Account number: 12345\nDate: 15/12/2026\nBalance: $123.45',
    'تاريخ الحوالة: ١٥/١٢/٢٠٢٦\nرقم الحساب: ١٢٣٤٥٦\nالمبلغ: ١٢٠ دولار أمريكي',
    'Account reference: 123456\nAmount: 120 SAR',
    'Transaction ID: 2026-12-15\nUSD 80',
    'Ref: 20261215\nAmount: 80',
    'Reference 12/15/2026\nAmount: $0.00',
    'Amount: SYP 1,000,000.01',
    'Amount: SYP 1,00,000',
    'Amount: SYP 1.000',
    'Amount: SYP 1,000,000,001',
    'Amount: SYP 0',
    'Amount: SYP 1,000,000\nAmount: SYP 1,500,000',
    'Amount: SYP 1,000,000\nAmount: USD 80',
    'Transfer ID: invalid\nAmount: USD 1.123',
    'Reference: 12\nAmount: USD 100001',
    'Reference: 1001\nReference: 1002\nAmount: $10\nAmount: $11',
    'Transaction ID: 1234 2026/01/01\nAmount: $80.00 + $10.00',
    'Account: 123456 Transaction ID: 45678\nUSD 65.00',
  ])('leaves uncertain fields blank for %s', (text) => {
    expect(receiptSuggestions(text)).toEqual({ transactionRef: null, amountSyp: null });
  });
});

describe('Private OCR process', () => {
  const shell = execFile as unknown as jest.Mock;
  const bytes = Buffer.from('synthetic receipt');
  const end = jest.fn();
  const unavailable = { status: 503, details: { reason: 'OCR_UNAVAILABLE' } };

  beforeEach(() => {
    shell.mockReturnValue({ stdin: { on: jest.fn().mockReturnThis(), end } });
  });

  it('uses a bounded local process and never returns raw text', async () => {
    const result = analyzeReceiptNumbers(bytes);
    expect(shell).toHaveBeenCalledWith(
      'tesseract',
      ['stdin', 'stdout', '-l', 'eng+ara', '--psm', '6'],
      expect.objectContaining({
        shell: false,
        maxBuffer: 65536,
        timeout: 8000,
        killSignal: 'SIGKILL',
        env: expect.objectContaining({ OMP_THREAD_LIMIT: '1' }),
      }),
      expect.any(Function),
    );
    expect(end).toHaveBeenCalledWith(bytes);
    shell.mock.calls[0][3](null, 'Amount: SYP 1,000,000\nAccount: 345555');
    await expect(result).resolves.toEqual({ transactionRef: null, amountSyp: 1_000_000 });
  });

  it('limits concurrency, hides process failures, and releases failed slots', async () => {
    const first = analyzeReceiptNumbers(bytes);
    const second = analyzeReceiptNumbers(bytes);
    await expect(analyzeReceiptNumbers(bytes)).rejects.toMatchObject(unavailable);
    expect(shell).toHaveBeenCalledTimes(2);
    shell.mock.calls[0][3](new Error('private data'));
    await expect(first).rejects.toMatchObject({
      ...unavailable,
      message: 'Receipt analysis unavailable.',
    });
    shell.mock.calls[1][3](new Error('ENOENT'));
    await expect(second).rejects.toMatchObject(unavailable);
    const retry = analyzeReceiptNumbers(bytes);
    shell.mock.calls[2][3](null, 'Reference: TEST01');
    await expect(retry).resolves.toEqual({ transactionRef: 'TEST01', amountSyp: null });
  });

  it('rejects empty or oversized inputs before starting a process', async () => {
    await expect(analyzeReceiptNumbers(Buffer.alloc(0))).rejects.toMatchObject(unavailable);
    await expect(analyzeReceiptNumbers(Buffer.alloc(MAX_RECEIPT_BYTES + 1))).rejects.toMatchObject(
      unavailable,
    );
    expect(shell).not.toHaveBeenCalled();
  });
});
