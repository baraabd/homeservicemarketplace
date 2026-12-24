import { artworkStyle } from './service-artwork';
export function ServiceArtwork({ slug, size }: { slug?: string | null; size?: number }) {
  return <span aria-hidden="true" className="block h-14 w-14" style={artworkStyle(slug, size)} />;
}
