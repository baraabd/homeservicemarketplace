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
