import type { PrismaClient } from '@homeservicemarketplace/database';

// Keys are digests of the namespace and object key. Each upload attempt must
// have its own unpredictable token, including retries after lease expiry.
export interface B2VersionStore {
  reserve(key: string): Promise<void>;
  hasBinding(key: string): Promise<boolean>;
  lookup(key: string): Promise<string | null>;
  begin(key: string, token: string): Promise<'claimed' | 'exists' | 'busy'>;
  commit(key: string, token: string, version: string): Promise<boolean>;
  release(key: string, token: string): Promise<void>;
  retire(key: string): Promise<boolean>;
}

// No open transaction while talking to B2. PostgreSQL serializes changes to
// each digest, and its own clock fences late responses from expired writers.
export class PrismaB2VersionStore implements B2VersionStore {
  constructor(
    private readonly client: PrismaClient,
    private readonly bucketId: string,
  ) {
    if (!bucketId.trim()) throw new Error('b2-bucket-required');
  }

  private async binding(key: string) {
    const row = await this.client.b2ObjectVersion.findUnique({
      where: { keyHash: key },
      select: { bucketId: true, versionId: true, retiredAt: true },
    });
    if (row && row.bucketId !== this.bucketId) throw new Error('b2-bucket-mismatch');
    return row;
  }

  async reserve(key: string): Promise<void> {
    // Pin the bucket before handing out a public upload grant. If the client
    // never starts its PUT, erasure can still identify the intended bucket.
    const count = await this.client.$executeRaw`
      INSERT INTO "B2ObjectVersion" ("keyHash", "bucketId")
      VALUES (${key}, ${this.bucketId})
      ON CONFLICT ("keyHash") DO NOTHING
    `;
    if (count === 1) return;
    const row = await this.binding(key);
    if (!row || row.retiredAt) throw new Error('b2-reservation-unavailable');
  }

  async hasBinding(key: string): Promise<boolean> {
    return (await this.binding(key)) !== null;
  }

  async lookup(key: string): Promise<string | null> {
    const row = await this.binding(key);
    return row && !row.retiredAt ? row.versionId : null;
  }

  async begin(key: string, token: string): Promise<'claimed' | 'exists' | 'busy'> {
    const count = await this.client.$executeRaw`
      INSERT INTO "B2ObjectVersion" AS current_row
        ("keyHash", "bucketId", "leaseToken", "leaseUntil")
      VALUES (${key}, ${this.bucketId}, ${token}, clock_timestamp() + INTERVAL '2 minutes')
      ON CONFLICT ("keyHash") DO UPDATE SET
        "leaseToken" = EXCLUDED."leaseToken",
        "leaseUntil" = clock_timestamp() + INTERVAL '2 minutes'
      WHERE current_row."bucketId" = EXCLUDED."bucketId"
        AND current_row."versionId" IS NULL AND current_row."retiredAt" IS NULL
        AND (current_row."leaseUntil" IS NULL OR current_row."leaseUntil" <= clock_timestamp())
    `;
    if (count === 1) return 'claimed';

    // Only the successful CAS grants a write. This second read classifies the
    // conflict, never authorizes reuse, even if the winner has since released.
    const row = await this.binding(key);
    return row?.versionId || row?.retiredAt ? 'exists' : 'busy';
  }

  async commit(key: string, token: string, version: string): Promise<boolean> {
    const count = await this.client.$executeRaw`
      UPDATE "B2ObjectVersion"
      SET "versionId" = ${version}, "leaseToken" = NULL, "leaseUntil" = NULL
      WHERE "keyHash" = ${key} AND "bucketId" = ${this.bucketId}
        AND "leaseToken" = ${token} AND "leaseUntil" > clock_timestamp()
        AND "retiredAt" IS NULL AND "versionId" IS NULL
    `;
    return count === 1;
  }

  async release(key: string, token: string): Promise<void> {
    // Preserve the bucket pin even if the original network request failed.
    await this.client.$executeRaw`
      UPDATE "B2ObjectVersion"
      SET "leaseToken" = NULL, "leaseUntil" = NULL
      WHERE "keyHash" = ${key} AND "bucketId" = ${this.bucketId} AND "leaseToken" = ${token}
    `;
  }

  async retire(key: string): Promise<boolean> {
    // Retirement must precede sweeping B2 versions. It is idempotent, including
    // when an erasure worker retries after a crash or finds no previous claim.
    const count = await this.client.$executeRaw`
      INSERT INTO "B2ObjectVersion" AS current_row ("keyHash", "bucketId", "retiredAt")
      VALUES (${key}, ${this.bucketId}, clock_timestamp())
      ON CONFLICT ("keyHash") DO UPDATE SET
        "retiredAt" = COALESCE(current_row."retiredAt", EXCLUDED."retiredAt"),
        "versionId" = NULL, "leaseToken" = NULL, "leaseUntil" = NULL
      WHERE current_row."bucketId" = EXCLUDED."bucketId"
        AND (current_row."leaseUntil" IS NULL OR current_row."leaseUntil" <= clock_timestamp())
    `;
    return count === 1;
  }
}
