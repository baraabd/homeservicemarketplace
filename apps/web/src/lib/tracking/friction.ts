import type { TrackingStep } from '@homeservicemarketplace/contracts';
import { api } from '../api';
import { getChoice } from './consent';
import { friction, registrationError } from './registration';
import { currentSession } from './session';
import { flush } from './transport';

const THRESHOLD_DEFAULT = 90;
const RAPID_MS = 1000;
const VALIDATION_COUNT = 3;
const RAGE_COUNT = 3;
const DEAD_COUNT = 2;
const REPEAT_STEPS = 4;
const RULE_TTL = 5 * 60_000;
let cache: { until: number; promise: Promise<number> } | undefined;
let history: { session: string; positions: string[] } | undefined;

function threshold() {
  if (cache && cache.until > Date.now()) return cache.promise;
  const promise = api
    .get<{ providerHesitationSeconds: number }>('/v1/tracking/rules', {
      withCredentials: false,
      timeout: 3000,
    })
    .then(({ data }) => {
      const seconds = data.providerHesitationSeconds;
      return Number.isInteger(seconds) && seconds >= 5 && seconds <= 3600
        ? seconds
        : THRESHOLD_DEFAULT;
    })
    .catch(() => THRESHOLD_DEFAULT);
  cache = { until: Date.now() + RULE_TTL, promise };
  return promise;
}

export function observeFriction(step_name: TrackingStep, position: string, survey: () => void) {
  const session = currentSession('provider');
  if (!session) return;
  if (history?.session !== session.session_id)
    history = { session: session.session_id, positions: [] };
  const trail = history.positions;
  if (trail[trail.length - 1] !== position) trail.push(position);
  if (trail.length > REPEAT_STEPS) trail.shift();
  if (trail.length === REPEAT_STEPS && trail[0] === trail[2] && trail[1] === trail[3]) {
    friction({ step_name, kind: 'step_backtrack' });
    trail.splice(0, REPEAT_STEPS - 1);
  }
  let stopped = false;
  let surveyed = false;
  let idleMs = THRESHOLD_DEFAULT * 1000;
  let timeout: ReturnType<typeof setTimeout>;
  let lastInput = Date.now();
  function prompt() {
    if (stopped || surveyed || document.hidden || !getChoice().analytics) return;
    surveyed = true;
    survey();
  }
  function check() {
    clearTimeout(timeout);
    if (stopped || surveyed || document.hidden) return;
    const hesitation_ms = Date.now() - lastInput;
    if (hesitation_ms < idleMs) {
      timeout = setTimeout(check, idleMs - hesitation_ms);
    } else if (!document.querySelector('dialog[open],[role="dialog"]')) {
      friction({ step_name, kind: 'hesitation', hesitation_ms: Math.min(hesitation_ms, idleMs) });
      prompt();
    } else reset();
  }
  function reset() {
    lastInput = Date.now();
    check();
  }
  void threshold().then((seconds) => {
    idleMs = seconds * 1000;
    check();
  });
  const failed = new WeakMap<Element, number>();
  function validation(node: Element, field_name: string) {
    const count = (failed.get(node) ?? 0) + 1;
    failed.set(node, count);
    if (count === VALIDATION_COUNT)
      registrationError('provider', {
        step_name,
        error_code: 'validation_loop',
        error_category: 'validation',
        field_name,
      });
  }
  function invalid(event: Event) {
    const node = event.target;
    if (
      !(
        node instanceof HTMLInputElement ||
        node instanceof HTMLSelectElement ||
        node instanceof HTMLTextAreaElement
      )
    )
      return;
    if (
      event.type === 'invalid' ||
      node.getAttribute('aria-invalid') === 'true' ||
      !node.validity.valid
    )
      validation(
        node,
        ['email', 'password', 'tel', 'file'].includes(node.type) ? node.type : 'field',
      );
  }
  let previous: Element | undefined;
  let started = 0;
  let taps = 0;
  function pointer(event: PointerEvent) {
    const element = event.target;
    if (!(element instanceof Element) || element.closest('dialog,[role=dialog]')) return;
    const button = element.closest('button,[role=button],a');
    const target = button ?? element;
    if (
      !button &&
      (element.closest('input,textarea,select,label,[contenteditable=true]') ||
        !element.closest('main,form,[data-registration]'))
    )
      return;
    const now = Date.now();
    if (now - started > RAPID_MS || previous !== target) {
      started = now;
      taps = 0;
      previous = target;
    }
    taps++;
    if (button?.matches(':disabled,[aria-disabled=true]')) {
      const missing = button.closest('[data-invalid-field]')?.getAttribute('data-invalid-field');
      if (missing && ['contact', 'password', 'name', 'consent'].includes(missing))
        validation(button, missing);
    }
    if ((!button || button.matches(':disabled,[aria-disabled=true]')) && taps === DEAD_COUNT)
      friction({ step_name, kind: 'dead_click' });
    if (taps === RAGE_COUNT) friction({ step_name, kind: 'rage_click' });
  }
  function exit() {
    if (!surveyed) friction({ step_name, kind: 'exit_intent_on_signup' });
    flush();
    prompt();
  }
  function leave(event: MouseEvent) {
    if (event.clientY <= 0 && !event.relatedTarget) exit();
  }
  document.addEventListener('input', reset, true);
  document.addEventListener('change', reset, true);
  document.addEventListener('visibilitychange', reset);
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('invalid', invalid, true);
  document.addEventListener('focusout', invalid, true);
  document.addEventListener('mouseleave', leave);
  window.addEventListener('pagehide', exit);
  window.addEventListener('popstate', exit);
  window.addEventListener('bm:signup-exit', exit);
  return () => {
    stopped = true;
    clearTimeout(timeout);
    document.removeEventListener('input', reset, true);
    document.removeEventListener('change', reset, true);
    document.removeEventListener('visibilitychange', reset);
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('invalid', invalid, true);
    document.removeEventListener('focusout', invalid, true);
    document.removeEventListener('mouseleave', leave);
    window.removeEventListener('pagehide', exit);
    window.removeEventListener('popstate', exit);
    window.removeEventListener('bm:signup-exit', exit);
  };
}
