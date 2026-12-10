import { Mongoose, Types } from 'mongoose';

import {
  PROVIDER_PORTFOLIO_DRAFT_COLLECTION,
  PROVIDER_PORTFOLIO_DRAFT_MODEL,
  ProviderPortfolioDraftSchema,
  type ProviderPortfolioDraftDoc,
} from './schemas/provider-portfolio-draft.schema';
import {
  SERVICE_METADATA_DRAFT_COLLECTION,
  SERVICE_METADATA_DRAFT_MODEL,
  ServiceMetadataDraftSchema,
  type ServiceMetadataDraftDoc,
} from './schemas/service-metadata-draft.schema';

// Exercise the installed ODM and our actual schemas across the major upgrade.
// This isolated instance never connects or saves: index definitions are checked,
// but database persistence and unique-index enforcement are not claimed here.
const mongoose = new Mongoose();
mongoose.set('autoCreate', false);
mongoose.set('autoIndex', false);
const ServiceMetadataDraft = mongoose.model<ServiceMetadataDraftDoc>(
  SERVICE_METADATA_DRAFT_MODEL,
  ServiceMetadataDraftSchema.clone(),
);
const ProviderPortfolioDraft = mongoose.model<ProviderPortfolioDraftDoc>(
  PROVIDER_PORTFOLIO_DRAFT_MODEL,
  ProviderPortfolioDraftSchema.clone(),
);

describe('optional Mongo draft schema compatibility', () => {
  it('keeps the existing collections, owner indexes and timestamp paths', () => {
    expect(ServiceMetadataDraft.collection.name).toBe(SERVICE_METADATA_DRAFT_COLLECTION);
    expect(ProviderPortfolioDraft.collection.name).toBe(PROVIDER_PORTFOLIO_DRAFT_COLLECTION);
    expect(ServiceMetadataDraft.schema.indexes()).toEqual(
      expect.arrayContaining([
        [{ ownerUserId: 1 }, expect.any(Object)],
        [{ categorySlug: 1 }, expect.any(Object)],
        [{ ownerUserId: 1, categorySlug: 1 }, expect.any(Object)],
      ]),
    );
    expect(ProviderPortfolioDraft.schema.indexes()).toEqual(
      expect.arrayContaining([[{ ownerUserId: 1 }, expect.objectContaining({ unique: true })]]),
    );
    for (const model of [ServiceMetadataDraft, ProviderPortfolioDraft]) {
      expect(model.schema.paths.createdAt?.instance).toBe('Date');
      expect(model.schema.paths.updatedAt?.instance).toBe('Date');
      expect(model.schema.options.timestamps).toBe(true);
      expect(model.schema.options.versionKey).toBe(false);
    }
    expect(mongoose.connection.readyState).toBe(0);
  });

  it('validates a minimal metadata draft and retains its empty fields object', async () => {
    const draft = new ServiceMetadataDraft({
      ownerUserId: 'metadata-owner',
      categorySlug: 'plumbing',
    });

    await expect(draft.validate()).resolves.toBeUndefined();
    expect(draft.toObject()).toMatchObject({
      ownerUserId: 'metadata-owner',
      categorySlug: 'plumbing',
      fields: {},
      status: 'draft',
      schemaVersion: 1,
    });
    expect(draft._id).toBeInstanceOf(Types.ObjectId);
    expect(draft.toObject()).not.toHaveProperty('__v');
  });

  it('preserves an existing metadata ID and mixed draft fields without accepting unknown root fields', async () => {
    const id = new Types.ObjectId();
    const fields = { rooms: 2, options: ['inspection'], details: { unknown: true }, empty: {} };
    const draft = new ServiceMetadataDraft({
      _id: id.toHexString(),
      ownerUserId: 'metadata-owner',
      categorySlug: 'plumbing',
      fields,
      status: 'review',
      unexpectedRootField: 'discard',
    });

    await expect(draft.validate()).resolves.toBeUndefined();
    const storedShape = draft.toObject();
    expect(storedShape._id.toHexString()).toBe(id.toHexString());
    expect(storedShape.fields).toEqual(fields);
    expect(storedShape.status).toBe('review');
    expect(storedShape).not.toHaveProperty('unexpectedRootField');
  });

  it.each<[string, Record<string, unknown>]>([
    ['ownerUserId', { ownerUserId: '' }],
    ['categorySlug', { categorySlug: '' }],
    ['status', { status: 'published' }],
    ['schemaVersion', { schemaVersion: 0 }],
    ['_id', { _id: 'not-an-object-id' }],
  ])('rejects invalid metadata %s with a real validation error', (field, invalid) => {
    const draft = new ServiceMetadataDraft({
      ownerUserId: 'metadata-owner',
      categorySlug: 'plumbing',
      ...invalid,
    });

    const error = draft.validateSync();
    expect(error?.name).toBe('ValidationError');
    expect(error?.errors[field]).toBeDefined();
  });

  it('validates a minimal portfolio draft with independent array defaults', async () => {
    const first = new ProviderPortfolioDraft({ ownerUserId: 'provider-one' });
    const second = new ProviderPortfolioDraft({ ownerUserId: 'provider-two' });

    await expect(first.validate()).resolves.toBeUndefined();
    expect(first.toObject()).toMatchObject({
      ownerUserId: 'provider-one',
      highlights: [],
      media: [],
      status: 'draft',
      schemaVersion: 1,
    });
    expect(first._id).toBeInstanceOf(Types.ObjectId);
    first.highlights.push('Independent draft');
    expect(second.highlights).toHaveLength(0);
    expect(first.toObject()).not.toHaveProperty('__v');
  });

  it('preserves portfolio media values without generating subdocument IDs or unknown fields', async () => {
    const media = {
      storageKey: 'portfolio/provider-one/work.jpg',
      caption: 'Completed work',
      mimeType: 'image/jpeg',
      sizeBytes: 128,
    };
    const draft = new ProviderPortfolioDraft({
      ownerUserId: 'provider-one',
      bio: 'A provider portfolio',
      highlights: ['Plumbing'],
      media: [{ ...media, unexpectedMediaField: 'discard' }],
      status: 'review',
      unexpectedRootField: 'discard',
    });

    await expect(draft.validate()).resolves.toBeUndefined();
    const storedShape = draft.toObject();
    expect(storedShape.media).toEqual([media]);
    expect(storedShape.media[0]).not.toHaveProperty('_id');
    expect(storedShape.status).toBe('review');
    expect(storedShape).not.toHaveProperty('unexpectedRootField');
  });

  it.each<[string, Record<string, unknown>]>([
    ['ownerUserId', { ownerUserId: '' }],
    ['bio', { bio: 'x'.repeat(4_001) }],
    ['status', { status: 'published' }],
    ['schemaVersion', { schemaVersion: 0 }],
    ['media.0.storageKey', { media: [{ mimeType: 'image/jpeg', sizeBytes: 128 }] }],
    ['media.0.mimeType', { media: [{ storageKey: 'portfolio/work.jpg', sizeBytes: 128 }] }],
    [
      'media.0.sizeBytes',
      { media: [{ storageKey: 'portfolio/work.jpg', mimeType: 'image/jpeg', sizeBytes: -1 }] },
    ],
  ])('rejects invalid portfolio %s with a real validation error', (field, invalid) => {
    const draft = new ProviderPortfolioDraft({ ownerUserId: 'provider-one', ...invalid });

    const error = draft.validateSync();
    expect(error?.name).toBe('ValidationError');
    expect(error?.errors[field]).toBeDefined();
  });
});
