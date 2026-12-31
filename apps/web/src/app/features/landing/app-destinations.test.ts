import { describe, expect, it } from 'vitest';
import { appEntry } from './app-entry';
import { storeListing } from './app-destinations';
import { createRequestEntryChannel } from './request-entry';
import { matchServices } from '../../components/home/service-matches';

describe('public app entry', () => {
  it('only explicit role builds skip the landing page', () => {
    expect(appEntry('seeker')).toBe('/explore');
    expect(appEntry('provider')).toBe('/explore/pro');
    expect(appEntry(undefined)).toBeNull();
    expect(appEntry('admin')).toBeNull();
  });
  it('accepts product listings only on the correct HTTPS store', () => {
    const apple = 'https://apps.apple.com/sa/app/example/id12345678';
    const google = 'https://play.google.com/store/apps/details?id=site.example.seeker';
    expect(storeListing('ios', apple)).toBe(apple);
    expect(storeListing('android', google)).toBe(google);
    expect(storeListing('ios', google)).toBeNull();
    expect(storeListing('android', apple)).toBeNull();
    for (const invalid of [
      undefined,
      '',
      'not a url',
      'http://apps.apple.com/app/id123',
      'https://apps.apple.com.other.example/app/id23',
      'https://apps.apple.com/',
      'https://play.google.com/store/apps/details',
    ]) {
      expect(storeListing('ios', invalid)).toBeNull();
      expect(storeListing('android', invalid)).toBeNull();
    }
  });
  it('consumes only the intended draft once, with no transfer between accounts', () => {
    const first = createRequestEntryChannel();
    const next = createRequestEntryChannel();
    const entry = { key: 'one', label: 'Plumbing', categoryId: 'plumbing', notes: 'Leak' };
    first.prepare(entry);
    expect(first.consume('two')).toBeNull();
    expect(next.consume('one')).toBeNull();
    expect(first.consume('one')).toEqual(entry);
    expect(first.consume('one')).toBeNull();
  });
  it('keeps the device draft handoff one-shot and separate from a new request', () => {
    const channel = createRequestEntryChannel();
    channel.prepareDevice('opaque', 'private');
    expect(channel.takeDevice('wrong')).toBeNull();
    expect(channel.takeDevice('opaque')).toBe('private');
    expect(channel.takeDevice('opaque')).toBeNull();
    channel.prepareDevice('stale', 'old');
    channel.prepare({ key: 'new', categoryId: null, label: 'General', notes: '' });
    expect(channel.takeDevice('stale')).toBeNull();
  });
  it('matches actual services in both languages and keeps ambiguous choices', () => {
    const items = [
      { slug: 'ac-repair', labelAr: 'صيانة تكييف', labelEn: 'AC repair' },
      { slug: 'plumbing', labelAr: 'سباكة', labelEn: 'Plumbing' },
      { slug: 'electrical', labelAr: 'كهرباء', labelEn: 'Electrical' },
    ];
    expect(matchServices(items, 'المكيّف شغّال بس ما عم يبرّد')).toEqual([items[0]]);
    expect(matchServices(items, 'بدي بريز بالمطبخ')).toEqual([items[2]]);
    expect(matchServices(items, 'ما عم')).toEqual([]);
    expect(matchServices(items, 'تسريب تحت المجلى')).toEqual([items[1]]);
    expect(matchServices(items, 'صيانة البراد')).toEqual([items[0]]);
    expect(matchServices(items, 'repair leaking sink')).toEqual([items[1]]);
    expect(matchServices(items, 'plumbing electrical')).toEqual(items.slice(1));
  });
});
