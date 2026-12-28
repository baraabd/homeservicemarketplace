import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { triggerNotificationUX } from '../../../lib/realtime/notification-ux';
import { useVoiceCalls, type VoiceCalls } from '../../../lib/voice/use-voice-calls';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { VoiceCallProvider } from './VoiceCallProvider';
import { useVoiceCall } from './useVoiceCall';

vi.mock('../../../lib/voice/use-voice-calls', () => ({ useVoiceCalls: vi.fn() }));
vi.mock('../../../lib/realtime/notification-ux', () => ({ triggerNotificationUX: vi.fn() }));

let call: VoiceCalls;

function Starter() {
  const { available, busy, startCall } = useVoiceCall();
  return (
    <button
      type="button"
      data-testid="start"
      disabled={!available || busy}
      onClick={() => startCall({ conversationId: 'conversation', participantName: 'H. Grant' })}
    >
      Call
    </button>
  );
}

function Surface({ enabled = true }: { enabled?: boolean }) {
  return (
    <LanguageProvider>
      <VoiceCallProvider enabled={enabled}>
        <Starter />
      </VoiceCallProvider>
    </LanguageProvider>
  );
}

beforeEach(async () => {
  call = {
    phase: 'idle',
    conversationId: 'conversation',
    ready: true,
    supported: true,
    peerName: 'H. Grant',
    connectedAt: null,
    reason: null,
    muted: false,
    remoteStream: null,
    start: vi.fn(),
    accept: vi.fn(),
    decline: vi.fn(),
    hangUp: vi.fn(),
    toggleMute: vi.fn(),
    dismiss: vi.fn(),
  };
  vi.mocked(useVoiceCalls).mockImplementation(() => call);
  // Let the real signed-in chunk finish loading before using fake timers.
  const warmup = render(<Surface />);
  await waitFor(() => expect(screen.getByTestId('start')).toBeEnabled());
  warmup.unmount();
  vi.mocked(useVoiceCalls).mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('voice call controls', () => {
  it('only starts from an explicit action with a ready, supported session', () => {
    const { rerender } = render(<Surface enabled={false} />);
    const button = screen.getByTestId('start');
    expect(button).toBeDisabled();
    expect(useVoiceCalls).not.toHaveBeenCalled();
    call.ready = false;
    rerender(<Surface />);
    expect(button).toBeDisabled();
    call.ready = true;
    call.supported = false;
    rerender(<Surface />);
    expect(button).toBeDisabled();
    expect(call.start).not.toHaveBeenCalled();
    call.supported = true;
    rerender(<Surface />);
    fireEvent.click(button);
    expect(call.start).toHaveBeenCalledWith('conversation', 'H. Grant');
    call.phase = 'preparing';
    rerender(<Surface />);
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel call' }));
    expect(call.hangUp).toHaveBeenCalledOnce();
  });

  it('keeps the incoming caller private and waits for an explicit answer in RTL', () => {
    localStorage.setItem('hsm.lang', 'ar');
    call.phase = 'incoming';
    call.peerName = 'hidden@example.test';
    const { rerender } = render(<Surface />);
    expect(screen.getByRole('dialog')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText('مكالمة واردة')).toBeVisible();
    expect(screen.getByText(/يتيح الميكروفون/)).toBeVisible();
    expect(screen.queryByText(/hidden@/)).toBeNull();
    expect(call.accept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'رد' }));
    expect(call.accept).toHaveBeenCalledOnce();
    call.phase = 'connecting';
    rerender(<Surface />);
    expect(screen.getByText('جارٍ توصيل الصوت…')).toBeVisible();
    expect(screen.queryByTestId('voice-accept')).toBeNull();
    rerender(<Surface enabled={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('rings until the incoming call is declined without opening the microphone', () => {
    vi.useFakeTimers();
    call.phase = 'incoming';
    const { rerender } = render(<Surface />);
    expect(screen.getByRole('dialog', { name: 'H. Grant' })).toBeVisible();
    expect(triggerNotificationUX).toHaveBeenCalledWith({ vibration: true });
    act(() => vi.advanceTimersByTime(3300));
    expect(triggerNotificationUX).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(call.decline).toHaveBeenCalledOnce();
    expect(call.accept).not.toHaveBeenCalled();
    call.phase = 'idle';
    rerender(<Surface />);
    act(() => vi.advanceTimersByTime(6800));
    expect(triggerNotificationUX).toHaveBeenCalledTimes(2);
  });

  it('only plays ringback after a user gesture and stops on connection', () => {
    vi.useFakeTimers();
    const userActivation = { hasBeenActive: false };
    vi.stubGlobal('navigator', { userActivation });
    call.phase = 'outgoing';
    const { rerender } = render(<Surface />);
    expect(screen.getByText('Waiting for an answer…')).toBeVisible();
    expect(triggerNotificationUX).not.toHaveBeenCalled();
    userActivation.hasBeenActive = true;
    act(() => vi.advanceTimersByTime(3300));
    expect(triggerNotificationUX).toHaveBeenCalledWith({ vibration: false });
    call.phase = 'connecting';
    rerender(<Surface />);
    act(() => vi.advanceTimersByTime(6800));
    expect(triggerNotificationUX).toHaveBeenCalledOnce();
  });

  it('updates the live duration and keeps mute and end controls accessible when minimized', () => {
    vi.useFakeTimers();
    call.phase = 'active';
    call.connectedAt = Date.now() - 59_000;
    const { rerender } = render(<Surface />);
    expect(screen.getByRole('timer')).toHaveTextContent('00:59');
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('timer')).toHaveTextContent('01:00');
    fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }));
    expect(call.toggleMute).toHaveBeenCalledOnce();
    call.muted = true;
    rerender(<Surface />);
    expect(screen.getByText('Microphone muted')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Minimize call' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show call' }));
    expect(screen.getByRole('timer')).toHaveTextContent('01:00');
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    expect(call.hangUp).toHaveBeenCalledOnce();
  });

  it('offers audio recovery after browser autoplay refusal and detaches the remote stream on hangup', async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new Error('autoplay blocked'))
      .mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    call.phase = 'active';
    call.connectedAt = Date.now();
    const stream = new MediaStream();
    call.remoteStream = stream;
    const { rerender } = render(<Surface />);
    const audio = screen.getByTestId('voice-audio') as HTMLAudioElement;
    expect(audio.srcObject).toBe(stream);
    fireEvent.click(await screen.findByTestId('voice-hear'));
    await waitFor(() => expect(screen.queryByTestId('voice-hear')).toBeNull());
    expect(play).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Minimize call' }));
    expect(screen.getByTestId('voice-audio')).toBe(audio);
    expect(audio.srcObject).toBe(stream);
    call.phase = 'ended';
    call.remoteStream = null;
    rerender(<Surface />);
    expect(pause).toHaveBeenCalled();
    expect(audio.srcObject).toBeNull();
    expect(screen.getByText('Call ended')).toBeVisible();
  });

  it.each([
    ['busy', /other person is busy/],
    ['relay-required', /call relay/],
    ['microphone-denied', /Allow microphone access/],
    ['forbidden', /no longer available/],
    ['offline', /Connection lost/],
    ['no-answer', /No answer/],
  ] as const)('explains %s without offering an unauthorized restart', (reason, message) => {
    call.phase = 'ended';
    call.reason = reason;
    render(<Surface />);
    expect(screen.getByText(message)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(call.dismiss).toHaveBeenCalledOnce();
    expect(call.start).not.toHaveBeenCalled();
  });
});
