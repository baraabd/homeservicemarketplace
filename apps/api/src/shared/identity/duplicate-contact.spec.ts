import { duplicateContact } from './duplicate-contact';

describe('duplicate authentication contact', () => {
  it.each([
    [{ code: '23505', constraint: 'user_email_lower_uniq' }, 'email'],
    [{ code: 'P2002', meta: { target: 'User_email_key' } }, 'email'],
    [{ code: 'P2002', meta: { target: ['email'] } }, 'email'],
    [{ code: 'P2002', meta: { target: ['phoneNumber'] } }, 'phoneNumber'],
    [{ code: '23505', constraint: 'User_phoneNumber_key' }, 'phoneNumber'],
    [{ code: 'P2002', meta: { target: ['publicCode'] } }, null],
    [{ code: 'P2002', meta: { target: ['email', 'phoneNumber'] } }, null],
    [{ code: 'P2003', meta: { target: ['email'] } }, null],
    [{ code: 'P2002', meta: { target: 'unrelated' } }, null],
    [null, null],
  ])('recognizes only known unique contact errors %j', (error, field) => {
    expect(duplicateContact(error)).toBe(field);
  });
});
