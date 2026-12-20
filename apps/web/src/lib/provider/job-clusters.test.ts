import { describe, expect, it } from 'vitest';
import {
  clusterJobs,
  hasMapPoint,
  mapGroupingKm,
  separateJobMarkers,
  JOB_GROUP_SIZE,
} from './job-clusters';

const point = (id: string, km: number, lng = 37.16) => ({
  id,
  lat: 36.2 + (km / 6371) * (180 / Math.PI),
  lng,
});

describe('provider job map', () => {
  it('joins neighbours across grid boundaries without chaining into other districts', () => {
    const jobs = [point('a', 0), point('b', 0.6), point('c', 0.999), point('d', 1.001)];
    const groups = clusterJobs(jobs, 1);
    expect(groups.map((g) => g.jobs.map((r) => r.id))).toEqual([['a', 'b', 'c'], ['d']]);
    expect(groups[0].position[0]).toBeCloseTo(point('', 1.599 / 3).lat);
    expect(clusterJobs(jobs, 2)).toHaveLength(1);
    expect(clusterJobs(jobs, 0.25)).toHaveLength(3);
  });
  it('uses physical distance for longitude, including across the antimeridian', () => {
    const jobs = [point('a', 0, 179.995), point('b', 0, -179.995)];
    const groups = clusterJobs(jobs, 1);
    expect(groups).toHaveLength(1);
    expect(Math.abs(groups[0].position[1])).toBeCloseTo(180);
    expect(clusterJobs(jobs, 0.5)).toHaveLength(2);
  });
  it('keeps every job once in a dense feed, including identical sites', () => {
    const jobs = Array.from({ length: 10000 }, (_, i) => point(String(i), (i % 5) * 2));
    const groups = clusterJobs(jobs, 1);
    expect(groups.map((g) => g.jobs.length)).toEqual([2000, 2000, 2000, 2000, 2000]);
    expect(new Set(groups.flatMap((g) => g.jobs.map((r) => r.id))).size).toBe(10000);
    expect(clusterJobs([], 1)).toEqual([]);
  });
  it('rejects invalid pins and preserves real zeros', () => {
    expect(
      [
        { lat: null, lng: 37 },
        { lat: 36, lng: null },
        { lat: 86, lng: 0 },
        { lat: 0, lng: 181 },
        { lat: NaN, lng: 0 },
        { lat: 0, lng: Infinity },
        { lat: 0, lng: 0 },
      ].filter(hasMapPoint),
    ).toEqual([{ lat: 0, lng: 0 }]);
    expect(() => clusterJobs([], NaN)).toThrow(RangeError);
  });
  it('honours the setting at overview, then splits groups as markers separate', () => {
    const jobs = [point('a', 0), point('b', 0.1), point('c', 0.6)];
    const counts = [11, 14, 15, 17, 14].map(
      (zoom) => clusterJobs(jobs, mapGroupingKm(1, zoom, 14, 36.2)).length,
    );
    expect(counts).toEqual([1, 1, 2, 3, 1]);
    expect(mapGroupingKm(0.25, 13, 12, 36.2)).toBe(0.25);
  });
});

describe('projected marker hit areas', () => {
  const jobs = Array.from({ length: 1_000 }, (_, i) =>
    point(String(i), Math.floor(i / 40) * 2, 36 + (i % 40) * 0.02),
  );
  const project = ([lat, lng]: [number, number]) => ({
    x: (lng - 36) * 256,
    y: (lat - 36.2) * 256,
  });

  it('covers all requests once without overlapping edges and splits on a closer zoom', () => {
    const groups = clusterJobs(jobs, 0.25);
    expect(groups).toHaveLength(1000);
    const markers = separateJobMarkers(groups, project);
    expect(markers.length).toBeLessThan(20);
    const ids = markers.flatMap((m) => m.jobs.map((job) => job.id));
    expect(ids).toHaveLength(1_000);
    expect(new Set(ids).size).toBe(1_000);
    for (const [i, group] of markers.entries()) {
      const a = project(group.position);
      for (const other of markers.slice(i + 1)) {
        const b = project(other.position);
        expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(
          JOB_GROUP_SIZE,
        );
      }
    }
    const expanded = separateJobMarkers(groups, (position) => {
      const { x, y } = project(position);
      return { x: x * 16, y: y * 16 };
    });
    expect(expanded).toHaveLength(1000);
    expect(expanded.every((group) => group.jobs.length === 1)).toBe(true);
  });

  it('combines neighbouring cells without chaining and preserves exact sites', () => {
    const groups = clusterJobs([point('a', 0), point('a2', 0), point('b', 2), point('c', 4)], 1);
    const markers = separateJobMarkers(groups, ([lat]) => ({ x: 0, y: (lat - 36.2) * 2600 - 1 }));
    expect(markers.map((g) => g.jobs.map((job) => job.id))).toEqual([['a', 'a2', 'b'], ['c']]);
    expect(groups[0].jobs).toHaveLength(2);
  });
});
