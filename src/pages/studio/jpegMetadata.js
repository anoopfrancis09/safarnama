// Read the encoded dimensions and EXIF orientation before embedding JPEG bytes in a PDF.
export function jpegMetadata(bytes) {
  if (bytes?.[0] !== 0xff || bytes?.[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let orientation = 1;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const length = view.getUint16(offset);
    const start = offset + 2;
    const end = offset + length;
    if (length < 2 || end > bytes.length) break;

    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && start + 5 <= end) {
      height = view.getUint16(start + 1);
      width = view.getUint16(start + 3);
    }
    if (marker === 0xe1 && start + 14 <= end && String.fromCharCode(...bytes.slice(start, start + 4)) === "Exif") {
      const tiff = start + 6;
      const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
      const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d;
      if (little || big) {
        const ifd = tiff + view.getUint32(tiff + 4, little);
        if (ifd + 2 <= end) {
          const count = view.getUint16(ifd, little);
          for (let index = 0; index < count && ifd + 2 + (index + 1) * 12 <= end; index += 1) {
            const entry = ifd + 2 + index * 12;
            if (view.getUint16(entry, little) === 0x0112 && view.getUint16(entry + 2, little) === 3 && view.getUint32(entry + 4, little) === 1) {
              orientation = view.getUint16(entry + 8, little);
              break;
            }
          }
        }
      }
    }
    offset = end;
  }
  return width && height ? { width, height, orientation } : null;
}
