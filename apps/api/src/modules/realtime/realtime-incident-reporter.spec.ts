import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import { RealtimeEventsPublisher } from './realtime-events.publisher';
import { RealtimeIncidentReporter } from './realtime-incident-reporter';

describe('Realtime incident isolation', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('coalesces fan-out failures without persisting payloads or changing the REST outcome', () => {
    jest.useFakeTimers();
    const captureBestEffort = jest.fn();
    const incidents = new RealtimeIncidentReporter({ captureBestEffort } as never);
    const gateway = {
      emitToRoom() {
        throw new Error('private transport address');
      },
    };
    const publisher = new RealtimeEventsPublisher(gateway as never, incidents);
    const send = () =>
      publisher.publishToRoom('conversation:private', 'message.created', { text: 'private' });
    expect(send).not.toThrow();
    send();
    publisher.publishFor('private-owner', 'notification.created', { data: 'x'.repeat(65_537) });
    expect(captureBestEffort.mock.calls).toEqual([
      [
        {
          source: 'SERVER',
          route: '/realtime/delivery',
          operation: 'realtime_delivery',
          code: 'INTERNAL_ERROR',
        },
      ],
    ]);
    incidents.capture('connection');
    expect(captureBestEffort).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(60_000);
    send();
    expect(captureBestEffort).toHaveBeenCalledTimes(3);
  });

  it('keeps recovery available when the reporter itself fails', () => {
    const incidents = new RealtimeIncidentReporter({
      captureBestEffort: () => {
        throw new Error('monitor unavailable');
      },
    } as never);
    expect(() => incidents.capture('connection')).not.toThrow();
  });

  it('does not count authorization or business refusals as outages', () => {
    const captureBestEffort = jest.fn();
    const incidents = new RealtimeIncidentReporter({ captureBestEffort } as never);
    incidents.capture('connection', new UnauthorizedException());
    incidents.capture('delivery', new ForbiddenException());
    incidents.capture('delivery', new WsException({ code: 'FORBIDDEN' }));
    expect(captureBestEffort).not.toHaveBeenCalled();
  });
});
