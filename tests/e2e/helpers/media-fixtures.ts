export interface MediaUploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

// Valid 1x1 transparent PNG (67 bytes, real magic bytes + IHDR + IDAT + IEND)
const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// Valid 1x1 GIF89a (35 bytes)
const VALID_1X1_GIF_BASE64 =
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function buildValidPngBuffer(): Buffer {
  return Buffer.from(VALID_1X1_PNG_BASE64, 'base64');
}

export function buildValidGifBuffer(): Buffer {
  return Buffer.from(VALID_1X1_GIF_BASE64, 'base64');
}

export function buildValidJpegBuffer(): Buffer {
  // Minimal valid JFIF JPEG header + SOF0 + EOI
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
    0x00, 0x03, 0x02, 0x02, 0x03, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03, 0x04,
    0x03, 0x03, 0x04, 0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0a, 0x07,
    0x07, 0x06, 0x08, 0x0c, 0x0a, 0x0c, 0x0c, 0x0b, 0x0a, 0x0b, 0x0b, 0x0d,
    0x0e, 0x12, 0x10, 0x0d, 0x0e, 0x11, 0x0e, 0x0b, 0x0b, 0x10, 0x16, 0x10,
    0x11, 0x13, 0x14, 0x15, 0x15, 0x15, 0x0c, 0x0f, 0x17, 0x18, 0x16, 0x14,
    0x18, 0x12, 0x14, 0x15, 0x14, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
    0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x09, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00,
    0x3f, 0x00, 0xd2, 0xcf, 0x20, 0xff, 0xd9,
  ]);
}

export function buildValidWebpBuffer(): Buffer {
  // Minimal valid lossless VP8L 1x1 WEBP container (RIFF....WEBPVP8L)
  const vp8lPayload = Buffer.from([
    0x56, 0x50, 0x38, 0x4c, // 'VP8L'
    0x0d, 0x00, 0x00, 0x00, // chunk size 13
    0x2f, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, // padded to even
  ]);
  const riffSize = 4 + vp8lPayload.length;
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(riffSize, 4);
  header.write('WEBP', 8, 'ascii');
  return Buffer.concat([header, vp8lPayload]);
}

export function validMediaFixture(
  format: 'png' | 'jpeg' | 'webp' | 'gif',
  filename?: string
): MediaUploadFile {
  switch (format) {
    case 'png':
      return {
        name: filename ?? 'avatar.png',
        mimeType: 'image/png',
        buffer: buildValidPngBuffer(),
      };
    case 'jpeg':
      return {
        name: filename ?? 'photo.jpg',
        mimeType: 'image/jpeg',
        buffer: buildValidJpegBuffer(),
      };
    case 'webp':
      return {
        name: filename ?? 'banner.webp',
        mimeType: 'image/webp',
        buffer: buildValidWebpBuffer(),
      };
    case 'gif':
      return {
        name: filename ?? 'banner.gif',
        mimeType: 'image/gif',
        buffer: buildValidGifBuffer(),
      };
  }
}

export function spoofedHtmlAsPngFixture(filename = 'evil.png'): MediaUploadFile {
  return {
    name: filename,
    mimeType: 'image/png',
    buffer: Buffer.from('<html><body><script>alert(1)</script></body></html>', 'utf8'),
  };
}

export function spoofedExeAsPngFixture(filename = 'payload.png'): MediaUploadFile {
  return {
    name: filename,
    mimeType: 'image/png',
    buffer: Buffer.concat([Buffer.from('MZ\x90\x00', 'latin1'), Buffer.alloc(64, 0)]),
  };
}

export function zeroByteFixture(filename = 'empty.png'): MediaUploadFile {
  return {
    name: filename,
    mimeType: 'image/png',
    buffer: Buffer.alloc(0),
  };
}

export function oversizedPngFixture(
  sizeBytes = Math.floor(2.5 * 1024 * 1024),
  filename = 'oversized.png'
): MediaUploadFile {
  const validHeader = buildValidPngBuffer();
  const pad = Buffer.alloc(Math.max(0, sizeBytes - validHeader.length), 0x41);
  return {
    name: filename,
    mimeType: 'image/png',
    buffer: Buffer.concat([validHeader, pad]),
  };
}
