import type { Socket } from 'socket.io-client';

// Sign-out must tear down the current connection synchronously without
// loading the transport library in the signed-out application shell.
let activeSocket: Socket | null = null;
let clearActiveHandshake: (() => void) | null = null;
let activeReady = false;
const readinessListeners = new Set<(socket: Socket | null) => void>();

export function publishReadiness(socket: Socket | null): void {
  activeReady = socket !== null;
  for (const listener of readinessListeners) listener(socket);
}

export function isRealtimeSocketReady(): boolean {
  return activeReady && activeSocket?.connected === true;
}

/** Observes the single page-owned connection. No hook opens a second socket. */
export function subscribeRealtimeSocket(listener: (socket: Socket | null) => void): () => void {
  readinessListeners.add(listener);
  listener(isRealtimeSocketReady() ? activeSocket : null);
  return () => {
    readinessListeners.delete(listener);
  };
}

export function closeRealtimeSocket(): void {
  publishReadiness(null);
  clearActiveHandshake?.();
  clearActiveHandshake = null;
  if (activeSocket) {
    activeSocket.removeAllListeners();
    activeSocket.disconnect();
    activeSocket = null;
  }
}

export function getActiveSocket(): Socket | null {
  return activeSocket;
}

/** Registration and teardown are synchronous even while React changes owners. */
export function bindRealtimeSocket(socket: Socket, clearHandshake: () => void): void {
  activeSocket = socket;
  clearActiveHandshake = clearHandshake;
}
