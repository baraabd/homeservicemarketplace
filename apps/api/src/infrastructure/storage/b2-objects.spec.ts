import { Readable } from 'node:stream';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { B2Objects, type B2Session } from './b2-objects';
import { RestrictedObjectIntegrityError } from './restricted-object-storage.port';

const key = 'verification/case-fixture/asset-fixture.pdf';
const pinned = 'B2_opaque-id.123';

function fixture(version: string | null = pinned) {
  const versions = {
    lookup: jest.fn().mockResolvedValue(version),
    begin: jest.fn().mockResolvedValue('claimed'),
    release: jest.fn(),
    commit: jest.fn().mockResolvedValue(true),
  };
  const send = jest.fn().mockResolvedValueOnce({
    Owner: { ID: 'owner' },
    Grants: [{ Permission: 'FULL_CONTROL', Grantee: { ID: 'owner' } }],
  });
  const session = { client: { send }, versions, bucket: 'fixture', bucketId: 'fixture-id' };
  const objects = new B2Objects(async () => session as unknown as B2Session);
  return { objects, versions, send };
}

describe('private B2 version binding', () => {
  it.each(['null', '', '  ', ' padded ', 'v'.repeat(1025)])(
    'does not issue a GET for an invalid persisted version (%#)',
    async (version) => {
      for (const operation of ['head', 'read'] as const) {
        const { send, objects } = fixture(version);
        await expect(objects[operation]('restricted', key, 1)).rejects.toBeInstanceOf(
          RestrictedObjectIntegrityError,
        );
        expect(send).toHaveBeenCalledTimes(1); // bucket privacy check only
      }
    },
  );

  it('distinguishes a retired or uncommitted binding from a corrupt one', async () => {
    const { send, objects } = fixture(null);
    await expect(objects.read('restricted', key)).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    { VersionId: 'different' },
    { VersionId: undefined },
    { DeleteMarker: true },
    { ContentRange: 'bytes 0-3/8' },
    { ContentLength: 3 },
  ])('disposes of an inconsistent full read before disclosure (%#)', async (metadata) => {
    const { objects, send } = fixture();
    const body = Readable.from(Buffer.from('test'));
    send.mockResolvedValueOnce({ VersionId: pinned, ContentLength: 4, Body: body, ...metadata });
    await expect(objects.read('restricted', key, 4)).rejects.toBeInstanceOf(
      RestrictedObjectIntegrityError,
    );
    expect(body.destroyed).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('returns the exact pinned version without consuming the authorized stream', async () => {
    const { objects, send } = fixture();
    const body = Readable.from(Buffer.from('test'));
    send.mockResolvedValueOnce({ VersionId: pinned, ContentLength: 4, Body: body });
    await expect(objects.read('restricted', key, 4)).resolves.toBe(body);
    expect(send.mock.calls[1][0]).toBeInstanceOf(GetObjectCommand);
    expect(send.mock.calls[1][0].input.VersionId).toBe(pinned);
    expect(body.destroyed).toBe(false);
    body.destroy();
  });

  it('releases the lease without binding an invalid upload response', async () => {
    const { objects, versions, send } = fixture();
    send.mockResolvedValueOnce({ VersionId: '  ' });
    await expect(
      objects.write('restricted', 'financial-receipts/fixture.png', {
        body: Buffer.from('test'),
        sizeBytes: 4,
        contentType: 'image/png',
      }),
    ).rejects.toMatchObject({ outcome: 'misconfigured' });
    expect(versions.commit).not.toHaveBeenCalled();
    expect(versions.release).toHaveBeenCalledWith(...versions.begin.mock.calls[0]);
  });
});
