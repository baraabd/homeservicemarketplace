// Sprint 7.14 — in-app notification target handler bridge.
//
// Request and booking details use overlays. Conversations have their own
// URLs, so notifications can reach a specific room even after a reload.
//
// This holder lets the in-app overlay router (HomeScreen) register a
// handler that the toast dispatcher invokes with the SAME
// `NotificationTarget` the drawer uses — so both surfaces converge on
// one resolver + one overlay router with zero duplicated routing. When
// no handler is registered (e.g. the surface for this target's
// experience isn't mounted), the toast falls back to URL navigation via
// the realtime-navigator.
//
// Mirrors the realtime-navigator holder pattern: a module-level
// singleton set by a React effect, cleared on unmount.

import type { NotificationTarget } from './notification-target';

// Returns `true` when the target was handled in-app (the toast then
// skips URL navigation); `false`/absent when it could not be handled
// (the toast falls back to navigating the deepLink).
export type NotificationTargetHandler = (target: NotificationTarget) => boolean;

let current: NotificationTargetHandler | null = null;

export function setNotificationTargetHandler(handler: NotificationTargetHandler | null): void {
  current = handler;
}

export function getNotificationTargetHandler(): NotificationTargetHandler | null {
  return current;
}

// Test-only reset so suites start from a clean holder.
export function __resetNotificationTargetHandlerForTests(): void {
  current = null;
}
