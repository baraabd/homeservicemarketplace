import { AppError } from '../../../../shared/errors/app-error';
import { StorageFaultError } from '../../../../infrastructure/storage/storage-diagnostics';
import { AVATAR_KEY_PREFIX, avatarOwnerRef } from './avatar-policy';
import type { OnboardingStepPersistenceEffect } from '../provider-onboarding-wizard.service';
import {
  AVATAR_MAX_BYTES,
  ProviderAvatarService,
  mimeForAvatarKey,
} from './provider-avatar.service';

// Sprint 9B.17 — finalize: the only point at which an uploaded object becomes
// a provider's avatar, and the only point at which this server sees the bytes.
//
// Every test here is a refusal the brief names as a release blocker: ownership,
// spoofed MIME, oversized content, cross-user access, and the retry that must
// not turn into a conflict.

const SECRET = 'test-secret-that-is-long-enough-for-hmac';
const USER = 'u-1';
const OTHER = 'u-2';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0,
]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const HTML = new Uint8Array(Buffer.from('<!doctype html><script>x</script>', 'utf8'));

const ownKey = (name = 'photo.png') =>
  `${AVATAR_KEY_PREFIX}${avatarOwnerRef(USER, SECRET)}/${name}`;

interface StoredFixture {
  sizeBytes: number;
  head: Uint8Array;
}

function build(
  options: {
    stored?: StoredFixture | null;
    currentImageUrl?: string | null;
    version?: number;
  } = {},
) {
  const { stored = { sizeBytes: 2048, head: PNG }, currentImageUrl = null, version = 3 } = options;

  const view = (imageUrl: string | null) => ({
    version,
    data: { profileImageUrl: imageUrl },
  });

  const storage = {
    presignUpload: jest.fn(),
    readObjectHead: jest.fn(async () => stored),
    publicUrlForKey: jest.fn((key: string) => `https://cdn.test/${key}`),
  };
  const trx = { transaction: 'avatar-write' };
  const wizard = {
    get: jest.fn(async () => view(currentImageUrl)),
    patchStep: jest.fn(
      async (
        _u: string,
        _s: string,
        body: { profileImageUrl?: string | null },
        persistRelated?: OnboardingStepPersistenceEffect,
      ) => {
        await persistRelated?.(trx as never, { profileImageUrl: currentImageUrl });
        return view(body.profileImageUrl ?? null);
      },
    ),
  };
  const config = { get: (k: string) => (k === 'JWT_ACCESS_SECRET' ? SECRET : undefined) };

  // Sprint 09B.29 Phase 4 — the reservation ledger. A no-op double here: this
  // suite is about the FINALIZE contract (key ownership, size, signature,
  // idempotent replay), and the ledger's own conditional-claim behaviour is
  // covered by its own spec rather than asserted twice from here.
  const ledger = {
    claim: jest.fn(async (): Promise<{ id: string } | null> => ({ id: 'asset-1' })),
    retire: jest.fn(async () => undefined),
    reserve: jest.fn(async () => undefined),
  };

  const service = new ProviderAvatarService(
    storage as never,
    config as never,
    ledger as never,
    wizard as never,
  );
  return { service, storage, wizard, ledger, trx };
}

async function refusal(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn();
  } catch (err) {
    return err as AppError;
  }
  throw new Error('expected a refusal, got none');
}

describe('ProviderAvatarService.finalize — what it accepts', () => {
  it('links an object it owns, whose bytes match the key it minted', async () => {
    const { service, wizard } = build();
    const key = ownKey();

    await service.finalize(USER, { key, version: 3 });

    // Written through the SAME versioned step path as every other field.
    expect(wizard.patchStep).toHaveBeenCalledWith(
      USER,
      'IDENTITY',
      { version: 3, profileImageUrl: `https://cdn.test/${key}` },
      expect.any(Function),
    );
  });

  it('recomputes the URL from the key rather than trusting one from the client', async () => {
    const { service, storage } = build();
    await service.finalize(USER, { key: ownKey(), version: 3 });
    expect(storage.publicUrlForKey).toHaveBeenCalledWith(ownKey());
  });

  it('reads only a short head, not the whole object', async () => {
    // An avatar route that pulled entire files into memory would be a trivially
    // reachable memory-pressure lever, and on S3 an egress bill.
    const { service, storage } = build();
    await service.finalize(USER, { key: ownKey(), version: 3 });
    const [, byteCount] = storage.readObjectHead.mock.calls[0] as unknown as [string, number];
    expect(byteCount).toBeLessThanOrEqual(64);
  });
});

describe('ProviderAvatarService.finalize — ownership', () => {
  it("REFUSES another provider's key, and never touches storage", async () => {
    const { service, storage, wizard } = build();
    const foreign = `${AVATAR_KEY_PREFIX}${avatarOwnerRef(OTHER, SECRET)}/photo.png`;

    const err = await refusal(() => service.finalize(USER, { key: foreign, version: 3 }));

    expect(err.status).toBe(400);
    // Refused on the key alone: reading first would confirm to a prober that
    // some other provider's object exists.
    expect(storage.readObjectHead).not.toHaveBeenCalled();
    expect(wizard.patchStep).not.toHaveBeenCalled();
  });

  it('REFUSES a key in the restricted evidence namespace', async () => {
    const { service, wizard } = build();
    const err = await refusal(() =>
      service.finalize(USER, { key: 'verification/case-1/passport.png', version: 3 }),
    );
    expect(err.status).toBe(400);
    expect(wizard.patchStep).not.toHaveBeenCalled();
  });

  it('REFUSES a portfolio key belonging to the same user', async () => {
    // Public, and theirs — but not an avatar. Namespaces are not
    // interchangeable just because the owner matches.
    const { service, wizard } = build();
    const err = await refusal(() =>
      service.finalize(USER, { key: 'portfolio/abc/photo.png', version: 3 }),
    );
    expect(err.status).toBe(400);
    expect(wizard.patchStep).not.toHaveBeenCalled();
  });
});

describe('ProviderAvatarService.finalize — what actually landed', () => {
  it.each(['denied', 'misconfigured', 'unavailable'] as const)(
    'keeps a %s storage failure retryable without changing the existing avatar',
    async (outcome) => {
      const h = build();
      h.storage.readObjectHead.mockRejectedValueOnce(new StorageFaultError(outcome));
      await expect(h.service.finalize(USER, { key: ownKey(), version: 3 })).rejects.toMatchObject({
        status: 503,
        code: 'DEPENDENCY_UNAVAILABLE',
      });
      expect(h.wizard.patchStep).not.toHaveBeenCalled();
      expect(h.ledger.claim).not.toHaveBeenCalled();
      expect(h.ledger.retire).not.toHaveBeenCalled();
      await expect(h.service.finalize(USER, { key: ownKey(), version: 3 })).resolves.toBeDefined();
    },
  );

  it('REFUSES when nothing is there', async () => {
    // A dropped PUT must not leave a profile pointing at a 404.
    const { service, wizard } = build({ stored: null });
    const err = await refusal(() => service.finalize(USER, { key: ownKey(), version: 3 }));
    expect(err.status).toBe(400);
    expect(wizard.patchStep).not.toHaveBeenCalled();
  });

  it('REFUSES an object larger than the ceiling, measured by the BACKEND', async () => {
    // The declared size was a claim made at presign; this is the measurement.
    const { service, wizard } = build({
      stored: { sizeBytes: AVATAR_MAX_BYTES + 1, head: PNG },
    });
    const err = await refusal(() => service.finalize(USER, { key: ownKey(), version: 3 }));
    expect(err.status).toBe(400);
    expect(wizard.patchStep).not.toHaveBeenCalled();
  });

  it('REFUSES a SPOOFED type: .png key, JPEG bytes', async () => {
    const { service, wizard } = build({ stored: { sizeBytes: 2048, head: JPEG } });
    const err = await refusal(() =>
      service.finalize(USER, { key: ownKey('photo.png'), version: 3 }),
    );
    expect(err.status).toBe(400);
    expect(wizard.patchStep).not.toHaveBeenCalled();
  });

  it('REFUSES a script payload uploaded to an image key', async () => {
    // The one that matters: this URL is served publicly and cached for a year.
    const { service, wizard } = build({ stored: { sizeBytes: 40, head: HTML } });
    const err = await refusal(() =>
      service.finalize(USER, { key: ownKey('photo.png'), version: 3 }),
    );
    expect(err.status).toBe(400);
    expect(wizard.patchStep).not.toHaveBeenCalled();
  });

  it('accepts JPEG bytes under a .jpg key', async () => {
    const { service, wizard } = build({ stored: { sizeBytes: 2048, head: JPEG } });
    await service.finalize(USER, { key: ownKey('photo.jpg'), version: 3 });
    expect(wizard.patchStep).toHaveBeenCalled();
  });
});

describe('ProviderAvatarService.finalize — retries', () => {
  it('is IDEMPOTENT: re-finalizing the stored avatar is a no-op success', async () => {
    // A dropped response leaves the client unable to tell whether the save
    // landed, and its only sane move is to repeat the request. That repeat must
    // not come back as a 409 about a version it was never told about.
    const key = ownKey();
    const { service, wizard } = build({ currentImageUrl: `https://cdn.test/${key}` });

    const view = await service.finalize(USER, { key, version: 3 });

    expect(wizard.patchStep).not.toHaveBeenCalled();
    expect(view.data.profileImageUrl).toBe(`https://cdn.test/${key}`);
  });

  it('still writes when the stored avatar is a DIFFERENT object (replace)', async () => {
    const { service, wizard } = build({ currentImageUrl: 'https://cdn.test/avatars/old/x.png' });
    await service.finalize(USER, { key: ownKey(), version: 3 });
    expect(wizard.patchStep).toHaveBeenCalled();
  });
});

describe('ProviderAvatarService.remove', () => {
  it('clears the avatar through the same versioned write', async () => {
    const { service, wizard } = build({ currentImageUrl: 'https://cdn.test/avatars/a/b.png' });
    await service.remove(USER, 3);
    expect(wizard.patchStep).toHaveBeenCalledWith(
      USER,
      'IDENTITY',
      { version: 3, profileImageUrl: null },
      expect.any(Function),
    );
  });

  it('is a no-op when there is nothing to remove', async () => {
    const { service, wizard } = build({ currentImageUrl: null });
    await service.remove(USER, 3);
    expect(wizard.patchStep).not.toHaveBeenCalled();
  });
});

describe('ProviderAvatarService — atomic ledger writes', () => {
  it.each(['finalize', 'remove'] as const)(
    '%s never retires the current photo when the versioned write is refused',
    async (operation) => {
      const h = build({ currentImageUrl: `https://cdn.test/${ownKey('old.png')}` });
      h.wizard.patchStep.mockRejectedValueOnce(new AppError('CONFLICT', 'Edit refused', 409));
      const result =
        operation === 'finalize'
          ? h.service.finalize(USER, { key: ownKey(), version: 2 })
          : h.service.remove(USER, 2);
      await expect(result).rejects.toMatchObject({ status: 409 });
      expect(h.ledger.claim).not.toHaveBeenCalled();
      expect(h.ledger.retire).not.toHaveBeenCalled();
    },
  );

  it('storage failure cannot claim or retire any asset', async () => {
    const h = build({ currentImageUrl: `https://cdn.test/${ownKey('old.png')}` });
    h.storage.readObjectHead.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(h.service.finalize(USER, { key: ownKey(), version: 3 })).rejects.toThrow(
      'storage unavailable',
    );
    expect(h.wizard.patchStep).not.toHaveBeenCalled();
    expect(h.ledger.claim).not.toHaveBeenCalled();
    expect(h.ledger.retire).not.toHaveBeenCalled();
  });

  it('uses the transaction and its current predecessor for claim and retirement', async () => {
    const h = build({ currentImageUrl: `https://cdn.test/${ownKey('stale.png')}` });
    h.wizard.patchStep.mockImplementationOnce(async (_u, _s, body, effect) => {
      await effect?.(h.trx as never, {
        profileImageUrl: `https://cdn.test/${ownKey('actual.png')}`,
      });
      return { version: 4, data: { profileImageUrl: body.profileImageUrl ?? null } };
    });
    await h.service.finalize(USER, { key: ownKey(), version: 3 });
    expect(h.ledger.claim).toHaveBeenCalledWith(
      { userId: USER, storageKey: ownKey() },
      expect.any(Date),
      h.trx,
    );
    expect(h.ledger.retire).toHaveBeenCalledWith(
      { userId: USER, storageKey: ownKey('actual.png'), reason: 'PROVIDER_REPLACED_AVATAR' },
      expect.any(Date),
      h.trx,
    );
  });

  it('refuses an unavailable reservation rather than linking an unreadable photo', async () => {
    const h = build({ currentImageUrl: `https://cdn.test/${ownKey('old.png')}` });
    h.ledger.claim.mockResolvedValueOnce(null);
    await expect(h.service.finalize(USER, { key: ownKey(), version: 3 })).rejects.toMatchObject({
      status: 400,
      details: { reason: 'UPLOAD_UNAVAILABLE' },
    });
    expect(h.ledger.retire).not.toHaveBeenCalled();
  });
});

describe('mimeForAvatarKey', () => {
  it.each([
    ['a.jpg', 'image/jpeg'],
    ['a.png', 'image/png'],
    ['a.webp', 'image/webp'],
  ])('maps %s', (name, expected) => {
    expect(mimeForAvatarKey(`avatars/ref/${name}`)).toBe(expected);
  });

  it.each(['a.gif', 'a.mp4', 'a.svg', 'a.pdf', 'noextension'])(
    'returns null for %s, which finalize then refuses',
    (name) => {
      expect(mimeForAvatarKey(`avatars/ref/${name}`)).toBeNull();
    },
  );
});
