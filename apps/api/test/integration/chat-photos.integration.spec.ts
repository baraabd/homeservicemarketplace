import { randomUUID } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import sharp from 'sharp';
import type {
  CreateConversationResponse,
  MessageListResponse,
  SendMessageResponse,
} from '@homeservicemarketplace/contracts';
import {
  RESTRICTED_OBJECT_STORAGE,
  type RestrictedObjectStoragePort,
} from '../../src/infrastructure/storage/restricted-object-storage.port';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

const enabled = process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;
const seekerBase = '/v1/me/conversations';
const providerBase = '/v1/provider/conversations';
type Session = ReturnType<typeof httpSession>;

function multipart(photo: Blob, key: string | null = randomUUID()) {
  const form = new FormData();
  form.set('body', 'Kitchen sink');
  if (key) form.set('idempotencyKey', key);
  form.set('photo', photo, 'photo');
  return form;
}

suite('Private chat photos over HTTP with isolated restricted storage', () => {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp;
  let provider: Session;
  let customer: Session;
  let stranger: Session;
  let png: Blob;
  let jpeg: Blob;

  beforeAll(async () => {
    h = await disputeHttpApp();
    const { db, users } = h.fixture;
    await db.providerProfile.update({
      where: { userId: users.provider },
      data: { status: 'ACTIVE' },
    });
    customer = await httpSession(h).login(users.seeker);
    provider = await httpSession(h).login(users.provider);
    stranger = await httpSession(h).login(users.outsider);
    const image = sharp({
      create: { width: 1800, height: 900, channels: 3, background: '#137761' },
    });
    png = new Blob([new Uint8Array(await image.clone().png().toBuffer())], { type: 'image/png' });
    const tagged = await image
      .withExif({ IFD0: { Artist: 'Synthetic fixture' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(tagged).metadata()).exif).toBeDefined();
    jpeg = new Blob([new Uint8Array(tagged)], { type: 'image/jpeg' });
  });

  afterAll(async () => {
    if (!h) return;
    try {
      await h.fixture.db.conversation.deleteMany({
        where: { bookingId: { startsWith: h.fixture.prefix } },
      });
    } finally {
      await h.dispose();
    }
  });

  async function room() {
    const bookingId = await h.fixture.booking();
    const open = { method: 'POST', body: { bookingId } };
    const response = await customer.request<CreateConversationResponse>(seekerBase, open);
    expect(response.status).toBe(200);
    const id = response.body.conversation.id;
    return {
      id,
      bookingId,
      open,
      client: `${seekerBase}/${id}/messages`,
      pro: `${providerBase}/${id}/messages`,
    };
  }

  it('keeps JSON chat working and serves only re-encoded photos to participants of this exact room', async () => {
    const { id, open, client, pro } = await room();
    const text = await customer.request<SendMessageResponse>(client, {
      method: 'POST',
      body: { body: 'Hello', idempotencyKey: randomUUID() },
    });
    expect(text.status).toBe(201);
    expect(text.body.message.body).toBe('Hello');
    expect(text.body.message).not.toHaveProperty('hasPhoto');
    const joined = await provider.request<CreateConversationResponse>(providerBase, open);
    expect(joined.status).toBe(200);
    expect(joined.body.conversation.id).toBe(id);
    expect((await provider.request(`${pro}/${text.body.message.id}/photo`)).status).toBe(404);

    const other = await room();
    for (const [sender, recipient, from, to, photo] of [
      [customer, provider, client, pro, png],
      [provider, customer, pro, client, jpeg],
    ] as const) {
      const sent = await sender.request<SendMessageResponse>(from, {
        method: 'POST',
        form: multipart(photo),
      });
      expect(sent.status).toBe(201);
      const messageId = sent.body.message.id;
      expect(sent.body.message).toMatchObject({ hasPhoto: true, sentByMe: true });
      const received = await recipient.request<MessageListResponse>(to);
      expect(received.body.items.find((item) => item.id === messageId)).toMatchObject({
        hasPhoto: true,
        sentByMe: false,
        body: 'Kitchen sink',
      });
      expect(JSON.stringify([sent.body, received.body])).not.toMatch(
        /chat-photos|digest|objectKey/,
      );
      const suffix = `/${messageId}/photo`;
      const read = await recipient.request(to + suffix);
      expect(read.status).toBe(200);
      expect(read.headers.get('content-type')).toContain('image/jpeg');
      expect(read.headers.get('cache-control')).toContain('no-store');
      expect(read.headers.get('x-content-type-options')).toBe('nosniff');
      expect((await sender.request(from + suffix)).status).toBe(200);
      expect((await httpSession(h).request(client + suffix)).status).toBe(401);
      expect((await stranger.request(client + suffix)).status).toBe(404);
      expect((await provider.request(client + suffix)).status).toBe(404);
      expect((await customer.request(other.client + suffix)).status).toBe(404);

      const record = await h.fixture.db.messagePhoto.findUniqueOrThrow({ where: { messageId } });
      expect(read.headers.get('content-length')).toBe(String(record.sizeBytes));
      const storage = h.app.get<RestrictedObjectStoragePort>(RESTRICTED_OBJECT_STORAGE);
      const bytes = await buffer(await storage.openReadStream(record.objectKey, record));
      const metadata = await sharp(bytes).metadata();
      expect(metadata).toMatchObject({ format: 'jpeg', width: 1600, height: 800 });
      expect(metadata.exif).toBeUndefined();
      await h.fixture.db.message.update({
        where: { id: messageId },
        data: { deletedAt: new Date() },
      });
      expect((await recipient.request(to + suffix)).status).toBe(404);
    }
  });

  it('replays the same upload exactly once and rejects a different attachment or missing photo under that key', async () => {
    const { id, client } = await room();
    const key = randomUUID();
    const upload = (photo: Blob) =>
      customer.request<SendMessageResponse>(client, {
        method: 'POST',
        form: multipart(photo, key),
      });
    const first = await upload(jpeg);
    expect(first.status).toBe(201);
    const again = await upload(jpeg);
    expect(again.status).toBe(201);
    expect(again.body).toEqual({ message: first.body.message, replayed: true });
    expect((await upload(png)).status).toBe(409);
    expect(
      (
        await customer.request(client, {
          method: 'POST',
          body: { body: 'Kitchen sink', idempotencyKey: key },
        })
      ).status,
    ).toBe(409);
    expect(await h.fixture.db.message.count({ where: { conversationId: id } })).toBe(1);
    expect(
      await h.fixture.db.messagePhoto.count({ where: { message: { conversationId: id } } }),
    ).toBe(1);
  });

  it('rejects invalid images, missing keys, unauthorised uploads, and writes after the booking closes', async () => {
    const { id, bookingId, client } = await room();
    const upload = (form: FormData) => customer.request(client, { method: 'POST', form });
    expect((await stranger.request(client, { method: 'POST', form: multipart(png) })).status).toBe(
      404,
    );
    expect(
      (await customer.request(client, { method: 'POST', form: multipart(png), csrf: false }))
        .status,
    ).toBe(403);
    expect((await upload(multipart(png, null))).status).toBe(400);
    expect((await upload(multipart(new Blob([png], { type: 'image/jpeg' })))).status).toBe(400);
    expect((await upload(multipart(jpeg.slice(0, 20, 'image/jpeg')))).status).toBe(400);
    expect(
      (
        await upload(
          multipart(new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'image/jpeg' })),
        )
      ).status,
    ).toBe(413);
    await h.fixture.db.booking.update({ where: { id: bookingId }, data: { status: 'COMPLETED' } });
    expect((await upload(multipart(png))).status).toBe(403);
    expect(await h.fixture.db.message.count({ where: { conversationId: id } })).toBe(0);
  });
});
