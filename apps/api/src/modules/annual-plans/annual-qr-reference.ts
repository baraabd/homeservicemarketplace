/** Only the server constructs references. The object namespace is never read from JSON. */
export function qrReference(value: string) {
  const match =
    /^(b2|s3)-annual-qr:([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.(png|jpeg):([1-9]\d{1,4}):([a-f0-9]{64})$/u.exec(
      value,
    );
  if (!match) return null;
  const [, driver, id, extension, size, sha256] = match;
  const sizeBytes = Number(size);
  const prefix = 'data:image/' + extension + ';base64,';
  if (sizeBytes <= 16 || prefix.length + Math.ceil(sizeBytes / 3) * 4 > 65000) return null;
  return {
    driver,
    storageKey: 'financial-receipts/annual-qr/' + id + '.' + extension,
    prefix,
    sizeBytes,
    sha256,
  };
}
