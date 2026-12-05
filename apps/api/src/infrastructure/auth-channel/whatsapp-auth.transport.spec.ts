import {
  WhatsAppDeliveryError,
  whatsAppFailureLogFields,
  type WhatsAppFailureDetails,
} from './whatsapp-auth.transport';

describe('WhatsApp failure log boundary', () => {
  it('cannot copy untrusted error fields, causes, URLs, credentials or sender text into logs', () => {
    const secret = 'private-token +966500000001 012345 https://provider.example/token';
    const error = new WhatsAppDeliveryError('EAUTH', {
      provider: secret,
      operation: secret,
      reason: secret,
      senderState: secret,
      httpStatus: secret,
      url: secret,
    } as unknown as WhatsAppFailureDetails);
    Object.assign(error, { message: secret, stack: secret, cause: new Error(secret) });
    expect(whatsAppFailureLogFields(error)).toEqual({ errorCode: 'EAUTH' });
    expect(whatsAppFailureLogFields({ code: 'EAUTH', details: error.details })).toEqual({});
  });

  it.each([NaN, Infinity, 401.1, 0, 99, 600])('rejects invalid HTTP status %s', (httpStatus) => {
    expect(whatsAppFailureLogFields(new WhatsAppDeliveryError('EAUTH', { httpStatus }))).toEqual({
      errorCode: 'EAUTH',
    });
  });
});
