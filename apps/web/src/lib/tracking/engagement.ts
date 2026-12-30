import { TRACKING_SCROLL, type TrackingRole } from '@homeservicemarketplace/contracts';
import { linkSlug, trackingPage } from './attribution';
import { startSession } from './session';
import { enqueue, flush } from './transport';

const HEARTBEAT_MS = 10_000;
const IDLE_MS = 30_000;
const INTERACTIONS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'pointermove'] as const;

export function observePage(role: TrackingRole) {
  const page = trackingPage(location.pathname, location.hash);
  const session = startSession(page.path, role);
  if (!session) return;
  const page_view_id = crypto.randomUUID();
  const slug = linkSlug(new URLSearchParams(location.search));
  if (slug)
    enqueue(session, {
      event_name: 'link_opened',
      event_category: 'link',
      properties: { link_slug: slug },
    });
  enqueue(session, {
    event_name: 'page_view',
    event_category: 'visit',
    properties: { ...page, page_view_id, active_duration_ms: 0 },
  });
  const path = page.path;
  const seen = new Set<number>();
  let visible = !document.hidden;
  let mark = performance.now();
  let lastInteraction = mark;
  let elapsed = 0;
  function sample(now: number) {
    if (visible) elapsed += Math.max(0, Math.min(now, lastInteraction + IDLE_MS) - mark);
    mark = now;
  }
  function active() {
    const now = performance.now();
    if (now - lastInteraction < 250) return;
    sample(now);
    lastInteraction = now;
  }
  function beat() {
    sample(performance.now());
    const ms = Math.min(Math.round(elapsed), HEARTBEAT_MS);
    elapsed = 0;
    if (ms > 0)
      enqueue(session, {
        event_name: 'engagement_heartbeat',
        event_category: 'engagement',
        properties: { page_view_id, path, active_duration_ms: ms },
      });
  }
  function visibility() {
    beat();
    visible = !document.hidden;
    if (visible) lastInteraction = performance.now();
    else flush();
  }
  function hide() {
    beat();
    visible = false;
    flush();
  }
  function scroll(event: Event) {
    if (!visible) return;
    const node = event.target === document ? document.scrollingElement : event.target;
    // Ignore text areas, nested lists, and individual carousels.
    if (!(node instanceof HTMLElement) || node.clientHeight < Math.min(240, window.innerHeight / 3))
      return;
    const range = node.scrollHeight - node.clientHeight;
    if (range <= 0 || node.scrollTop <= 0) return;
    active();
    for (const depth of TRACKING_SCROLL) {
      if (seen.has(depth) || node.scrollTop * 100 < range * depth) continue;
      seen.add(depth);
      enqueue(session, {
        event_name: 'scroll_depth',
        event_category: 'engagement',
        properties: { page_view_id, path, depth },
      });
    }
  }
  const timer = setInterval(beat, HEARTBEAT_MS);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pageshow', visibility);
  window.addEventListener('pagehide', hide);
  document.addEventListener('scroll', scroll, { passive: true, capture: true });
  for (const type of INTERACTIONS)
    document.addEventListener(type, active, { passive: true, capture: true });
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pageshow', visibility);
    window.removeEventListener('pagehide', hide);
    document.removeEventListener('scroll', scroll, true);
    for (const type of INTERACTIONS) document.removeEventListener(type, active, true);
    hide();
  };
}
