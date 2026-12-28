import { fireEvent, render, screen } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { watchTechnicianPosition } from './location';
import { usePhotoCapture } from './media';

const device = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  takePhoto: vi.fn(),
  watchPosition: vi.fn(),
  clearWatch: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./environment', () => ({ nativeRuntime: true }));
vi.mock('@capacitor/camera', () => ({
  Camera: device,
  CameraDirection: { Rear: 'rear' },
  EncodingType: { JPEG: 0 },
  CameraErrorCode: { TakePhotoCancelled: 'cancel' },
}));
vi.mock('@capacitor/geolocation', () => ({ Geolocation: device }));

function Capture({ pick }: { pick: (file: File) => void }) {
  const { onClick, notice } = usePhotoCapture('ar', pick);
  return (
    <>
      <input type="file" aria-label="camera" onClick={onClick} />
      {notice && <span role="alert">{notice}</span>}
    </>
  );
}

it('asks for camera permission only from a user action and explains denial', async () => {
  device.checkPermissions.mockResolvedValue({ camera: 'prompt' });
  device.requestPermissions.mockResolvedValue({ camera: 'denied' });
  const pick = vi.fn();
  render(<Capture pick={pick} />);
  expect(device.requestPermissions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('camera'));
  expect(await screen.findByRole('alert')).toHaveTextContent('الكاميرا');
  expect(device.requestPermissions).toHaveBeenCalledWith({ permissions: ['camera'] });
  expect(device.takePhoto).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();
});

it('cancels a watch that resolves after leaving the booking', async () => {
  device.checkPermissions.mockResolvedValue({ location: 'granted' });
  let done!: (value: string) => void;
  device.watchPosition.mockReturnValue(
    new Promise((resolve) => {
      done = resolve;
    }),
  );
  const report = vi.fn();
  const stop = watchTechnicianPosition(report, vi.fn());
  await vi.waitFor(() => expect(device.watchPosition).toHaveBeenCalledTimes(1));
  stop();
  done('watch');
  await vi.waitFor(() => expect(device.clearWatch).toHaveBeenCalledWith({ id: 'watch' }));
  device.watchPosition.mock.calls[0][1]({ coords: {} });
  expect(report).not.toHaveBeenCalled();
});
