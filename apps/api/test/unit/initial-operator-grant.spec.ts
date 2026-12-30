import { parseInitialOperatorArgs } from '@homeservicemarketplace/database';

describe('initial operator command arguments', () => {
  const email = 'operator@example.test';
  const approval = { ALLOW_INITIAL_OPERATOR_GRANT: 'true' };

  it('defaults to read-only preview and normalizes the explicit email', () => {
    expect(parseInitialOperatorArgs(['--email', ' OPERATOR@example.test '], {})).toEqual({
      email,
      apply: false,
    });
  });

  it('requires both explicit approval and the original user ID', () => {
    const args = ['--email', email, '--apply', '--confirm-user-id', 'user-123'];
    expect(() => parseInitialOperatorArgs(args, {})).toThrow();
    expect(parseInitialOperatorArgs(args, approval)).toEqual({
      email,
      apply: true,
      confirmUserId: 'user-123',
    });
  });

  it('rejects adversarial and oversized email selectors without a backtracking pattern', () => {
    const invalid = [
      '!@!.' + '!.'.repeat(10_000),
      'a'.repeat(321),
      'a'.repeat(65) + '@example.test',
      'operator@@example.test',
      'operator@.test',
      'operator@example.',
      'operator@exam ple.test',
    ];
    for (const selector of invalid) {
      expect(() => parseInitialOperatorArgs(['--email', selector], approval)).toThrow();
    }
    expect(parseInitialOperatorArgs(['--email', 'operator+tag@example.test'], {})).toEqual({
      email: 'operator+tag@example.test',
      apply: false,
    });
  });

  it.each([
    [],
    ['--email', 'not-an-email'],
    ['--email', email, '--apply'],
    ['--email', email, '--provider'],
    ['--email', email, '--create-if-missing'],
    ['--email', email, '--apply', '--confirm-user-id', ''],
    ['--email', email, '--email', email],
    ['--email', email, '--apply', '--confirm-user-id', 'bad id'],
  ].map((args) => [args]))('refuses malformed or ambiguous arguments (%j)', (args: string[]) => {
    expect(() => parseInitialOperatorArgs(args, approval)).toThrow();
  });
});
