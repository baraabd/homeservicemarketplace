const EARTH_KM = 6371;
const RAD = Math.PI / 180;

export type JobPoint = { id: string; lat: number; lng: number };

export function hasMapPoint<T extends { lat: number | null; lng: number | null }>(
  job: T,
): job is T & { lat: number; lng: number } {
  return (
    job.lat !== null &&
    Number.isFinite(job.lat) &&
    Math.abs(job.lat) <= 85.051129 &&
    job.lng !== null &&
    Number.isFinite(job.lng) &&
    Math.abs(job.lng) <= 180
  );
}

export interface JobCluster<T extends JobPoint> {
  jobs: T[];
  position: [number, number];
}

// A grid in Earth-centred coordinates avoids latitude-dependent degree widths.
// Two points within the configured great-circle distance have a chord no
// longer than cellSize, so checking the 27 adjoining cells is sufficient.
// Only independent anchors enter the index. A chain of neighbouring requests
// cannot merge two distant districts, and dense locations cost one lookup per
// request instead of a comparison with every previous member.
export function clusterJobs<T extends JobPoint>(
  jobs: readonly T[],
  radiusKm: number,
): JobCluster<T>[] {
  if (!Number.isFinite(radiusKm) || radiusKm <= 0) throw new RangeError('Invalid grouping radius');
  const cellSize = 2 * Math.sin(radiusKm / (2 * EARTH_KM));
  interface Anchor {
    x: number;
    y: number;
    z: number;
    group: JobCluster<T>;
  }
  const cells = new Map<string, Anchor[]>();
  const groups: JobCluster<T>[] = [];
  for (const job of jobs) {
    const cosLat = Math.cos(job.lat * RAD);
    const x = cosLat * Math.cos(job.lng * RAD);
    const y = cosLat * Math.sin(job.lng * RAD);
    const z = Math.sin(job.lat * RAD);
    const col = Math.floor(x / cellSize);
    const row = Math.floor(y / cellSize);
    const layer = Math.floor(z / cellSize);
    let match: JobCluster<T> | undefined;
    let best = cellSize ** 2;
    for (let i = col - 1; i <= col + 1; i++) {
      for (let j = row - 1; j <= row + 1; j++) {
        for (let k = layer - 1; k <= layer + 1; k++) {
          const bucket = cells.get(`${i}:${j}:${k}`);
          if (!bucket) continue;
          for (const anchor of bucket) {
            const squared = (anchor.x - x) ** 2 + (anchor.y - y) ** 2 + (anchor.z - z) ** 2;
            if (squared <= best) {
              best = squared;
              match = anchor.group;
            }
          }
        }
      }
    }
    if (match) {
      match.jobs.push(job);
      // Keep the anchor fixed for membership. Only the displayed position
      // moves to the centre of the group.
      const [lat, lng] = match.position;
      const delta = ((job.lng - lng + 540) % 360) - 180;
      match.position = [
        lat + (job.lat - lat) / match.jobs.length,
        ((lng + delta / match.jobs.length + 540) % 360) - 180,
      ];
    } else {
      const group: JobCluster<T> = { jobs: [job], position: [job.lat, job.lng] };
      const key = `${col}:${row}:${layer}`;
      const bucket = cells.get(key) ?? [];
      bucket.push({ x, y, z, group });
      cells.set(key, bucket);
      groups.push(group);
    }
  }
  return groups;
}

// At overview use the professional's setting. On closer views, split as
// soon as markers have room (~56 CSS pixels in Leaflet's Web Mercator).
export function mapGroupingKm(
  radiusKm: number,
  zoom: number,
  overviewZoom: number,
  latitude: number,
) {
  if (zoom <= overviewZoom) return radiusKm;
  const kmPerPixel = (2 * Math.PI * EARTH_KM * Math.cos(latitude * RAD)) / (256 * 2 ** zoom);
  return Math.min(radiusKm, 56 * kmPerPixel);
}
