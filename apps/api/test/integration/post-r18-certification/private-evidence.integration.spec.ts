import { createR35Fixture, type R35Fixture, type Purchase } from './fixture';
import { R24_PERMISSIONS } from '../../support/r24-money-http.fixture';

const real =
  process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_R35_INTEGRATION === '1'
    ? describe
    : describe.skip;
real('R35 private evidence across independently authenticated roles', () => {
  let f: R35Fixture;
  let payment: Purchase;
  beforeAll(async () => {
    f = await createR35Fixture();
    payment = await f.purchase('CANCEL_SUBSCRIPTION');
  }, 120_000);
  afterAll(async () => {
    await f?.dispose();
  }, 30_000);
  const content = () => '/v1/money/manual/receipts/' + payment.receiptAssetId + '/content';
  const origin = { origin: 'http://127.0.0.1:5324' };

  it('R35 evidence: genuine scanned bytes are private, audited and never a public media object', async () => {
    const own = await f.owner.request<Uint8Array>(content(), {
      responseType: 'bytes',
      headers: origin,
    });
    const reviewed = await f.reviewer.request<Uint8Array>(content(), {
      responseType: 'bytes',
      headers: origin,
    });
    expect(own.status).toBe(200);
    expect(reviewed.status).toBe(200);
    expect(Buffer.from(own.body)).toEqual(Buffer.from(reviewed.body));
    for (const response of [own, reviewed]) {
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(response.headers.get('content-type')).toContain('image/png');
    }
    expect(reviewed.headers.get('x-receipt-inspection-id')).toBeTruthy();
    const asset = await f.h.prisma.mediaAsset.findUniqueOrThrow({
      where: { id: payment.receiptAssetId },
    });
    expect(asset).toMatchObject({ visibility: 'RESTRICTED', scanState: 'CLEAN' });
    const publicResponse = await f.h
      .session()
      .request('/v1/media/files/' + asset.storageKey, { responseType: 'bytes' });
    expect(publicResponse.status).toBe(404);
  });

  it('R35 evidence: anonymous, foreign provider and unauthorized independent admin cannot read the receipt', async () => {
    expect((await f.h.session().request(content(), { headers: origin })).status).toBe(401);
    expect((await f.outsider.request(content(), { headers: origin })).status).toBe(404);
    expect((await f.recorder.request(content(), { headers: origin })).status).toBe(404);
    expect((await f.owner.request('/v1/money/operations/summary')).status).toBe(403);
    expect((await f.outsider.request('/v1/money/manual/intents/' + payment.intent.id)).status).toBe(
      404,
    );
  });

  it('R35 evidence: a revoked permission takes effect on an already authenticated session', async () => {
    expect(
      (await f.reviewer.request(content(), { headers: origin, responseType: 'bytes' })).status,
    ).toBe(200);
    await f.h.revoke('reviewer', R24_PERMISSIONS.receiptView);
    try {
      expect((await f.reviewer.request(content(), { headers: origin })).status).toBe(404);
    } finally {
      await f.h.grant('reviewer', R24_PERMISSIONS.receiptView);
    }
    expect(
      (await f.reviewer.request(content(), { headers: origin, responseType: 'bytes' })).status,
    ).toBe(200);
    await f.h.revoke('reviewer', R24_PERMISSIONS.review);
    try {
      expect((await f.reviewer.request('/v1/money/operations/summary')).status).toBe(403);
    } finally {
      await f.h.grant('reviewer', R24_PERMISSIONS.review);
    }
    expect((await f.reviewer.request('/v1/money/operations/summary')).status).toBe(200);
  });
});
