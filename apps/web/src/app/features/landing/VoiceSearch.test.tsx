import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceSearch } from './VoiceSearch';

class FakeSpeech {
  static active: FakeSpeech;
  lang = '';
  abort = vi.fn();
  onresult!: (result: { results: { transcript: string }[][] }) => void;
  onerror!: (result: { error: string }) => void;
  onend!: () => void;
  start() {
    FakeSpeech.active = this;
  }
}

afterEach(() => vi.unstubAllGlobals());

function setup(ar = false) {
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('SpeechRecognition', FakeSpeech);
  const onText = vi.fn();
  const view = render(<VoiceSearch ar={ar} onText={onText} />);
  fireEvent.click(screen.getByRole('button'));
  expect(onText).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: ar ? 'بدء الإملاء' : 'Start dictation' }));
  return { ...view, onText, recognition: FakeSpeech.active };
}

describe('Opt-in speech search', () => {
  it('hides unsupported capture rather than displaying a dead action', () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    vi.stubGlobal('webkitSpeechRecognition', undefined);
    render(<VoiceSearch ar onText={vi.fn()} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('requires explicit consent, accepts one Arabic transcript and ignores late events', () => {
    const { recognition, onText } = setup(true);
    expect(recognition.lang).toBe('ar-SY');
    const result = { results: [[{ transcript: '  المكيّف ما عم يبرّد ' }]] };
    recognition.onresult(result);
    recognition.onresult(result);
    recognition.onend();
    expect(onText).toHaveBeenCalledExactlyOnceWith('المكيّف ما عم يبرّد');
    expect(recognition.abort).toHaveBeenCalledTimes(1);
  });
  it('keeps permission failures recoverable without exposing recognizer errors', async () => {
    const { recognition, onText } = setup();
    expect(recognition.lang).toBe('en-US');
    recognition.onerror({ error: 'not-allowed' });
    recognition.onend();
    expect(await screen.findByText(/check browser permissions/)).toBeVisible();
    expect(onText).not.toHaveBeenCalled();
  });
  it('aborts on role change or unmount and discards a late transcript', () => {
    const { unmount, recognition, onText } = setup();
    unmount();
    recognition.onresult({ results: [[{ transcript: 'private' }]] });
    expect(recognition.abort).toHaveBeenCalledOnce();
    expect(onText).not.toHaveBeenCalled();
  });
});
