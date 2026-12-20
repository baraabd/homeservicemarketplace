import { HttpException, Injectable } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import { TechnicalIncidentsService } from '../technical-monitor/technical-incidents.service';

const FAILURES = {
  connection: {
    route: '/realtime/connection',
    operation: 'realtime_connection',
    code: 'DEPENDENCY_UNAVAILABLE',
  },
  delivery: {
    route: '/realtime/delivery',
    operation: 'realtime_delivery',
    code: 'INTERNAL_ERROR',
  },
  voice: { route: '/voice', operation: 'voice_connection', code: 'DEPENDENCY_UNAVAILABLE' },
} as const;
type Phase = keyof typeof FAILURES;

/** One observation per phase per minute per replica, even during a Redis outage.
 * A transport exception, packet, room or credential never enters the incident. */
@Injectable()
export class RealtimeIncidentReporter {
  private readonly nextReport = new Map<Phase, number>();

  constructor(private readonly incidents: TechnicalIncidentsService) {}

  capture(phase: Phase, error?: unknown): void {
    try {
      if (
        error instanceof WsException ||
        (error instanceof HttpException && error.getStatus() < 500)
      )
        return;
      const now = Date.now();
      if (now < (this.nextReport.get(phase) ?? 0)) return;
      this.nextReport.set(phase, now + 60_000);
      this.incidents.captureBestEffort({ source: 'SERVER', ...FAILURES[phase] });
    } catch {
      // Diagnostics must not interrupt disconnection, fail-closed checks or REST recovery.
    }
  }
}
