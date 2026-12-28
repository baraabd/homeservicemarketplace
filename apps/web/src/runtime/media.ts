import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { nativeRuntime } from './environment';

async function capturePhoto(front: boolean): Promise<File | null> {
  const { Camera, CameraDirection, CameraErrorCode, EncodingType } =
    await import('@capacitor/camera');
  let { camera } = await Camera.checkPermissions();
  if (camera !== 'granted')
    ({ camera } = await Camera.requestPermissions({ permissions: ['camera'] }));
  if (camera !== 'granted') throw new Error('Camera permission required');
  try {
    const photo = await Camera.takePhoto({
      cameraDirection: front ? CameraDirection.Front : CameraDirection.Rear,
      targetWidth: 2048,
      targetHeight: 2048,
      quality: 85,
      encodingType: EncodingType.JPEG,
      correctOrientation: true,
      saveToGallery: false,
      includeMetadata: false,
    });
    if (!photo.webPath) throw new Error('Photo unavailable');
    const source = new URL(photo.webPath);
    if (
      source.protocol !== location.protocol ||
      source.host !== location.host ||
      !/^\/_capacitor_(?:file|content)_\//.test(source.pathname)
    )
      throw new Error('Invalid capture path');
    // eslint-disable-next-line no-restricted-globals -- A local device URI only, never an API or remote URL.
    const response = await fetch(source, { credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw new Error('Photo unavailable');
    return new File([await response.blob()], 'capture.jpg', { type: 'image/jpeg' });
  } catch (error) {
    if ((error as { code?: string })?.code === CameraErrorCode.TakePhotoCancelled) return null;
    throw error;
  }
}

// Attach to a real capture input so browser gestures and accessibility
// survive unchanged. The native picker returns a file to the same validator.
export function usePhotoCapture(lang: string, onPick: (file: File) => void, front = false) {
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const onClick = (event: MouseEvent<HTMLInputElement>) => {
    if (!nativeRuntime) return;
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setNotice('');
    void capturePhoto(front)
      .then((photo) => {
        if (mounted.current && photo) onPick(photo);
      })
      .catch(() => {
        if (mounted.current)
          setNotice(
            lang === 'ar'
              ? 'تعذّر فتح الكاميرا. تحقّق من الإذن أو اختر صورة من جهازك.'
              : 'Camera unavailable. Check permissions or choose a saved photo.',
          );
      })
      .finally(() => {
        pending.current = false;
      });
  };
  return { onClick, notice };
}
