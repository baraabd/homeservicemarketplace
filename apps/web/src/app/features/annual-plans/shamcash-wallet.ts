export const walletCode = /^[a-f0-9]{32}$/i;

// Read the pixels locally. Never send a screenshot, its metadata or a wallet to a QR service.
export async function readWalletCode(image: HTMLImageElement): Promise<string | null> {
  const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  const width = (canvas.width = Math.round(image.naturalWidth * scale));
  const height = (canvas.height = Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!width || !height || !context) return null;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const { default: decode } = await import('jsqr');
  const code = decode(data, width, height)?.data;
  return code && walletCode.test(code) ? code : null;
}

export async function importWalletCode(file: File) {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    !file.size ||
    file.size > 5 * 1024 * 1024
  )
    return null;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await readWalletCode(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}
