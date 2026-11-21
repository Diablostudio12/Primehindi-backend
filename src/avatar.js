const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

function imageMimeFromSignature(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

export function parseAvatarMultipart(contentType, body) {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new Error('Choose a profile picture to upload.');
  const boundaryMatch = String(contentType || '').match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) throw new Error('Invalid image upload request.');
  const boundary = boundaryMatch[1] || boundaryMatch[2].trim();
  const marker = Buffer.from('--' + boundary);
  let cursor = 0;

  while (cursor < body.length) {
    const markerAt = body.indexOf(marker, cursor);
    if (markerAt < 0) break;
    let partStart = markerAt + marker.length;
    if (body.subarray(partStart, partStart + 2).toString() === '--') break;
    if (body.subarray(partStart, partStart + 2).toString() === '\r\n') partStart += 2;
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), partStart);
    if (headerEnd < 0) break;
    const nextMarker = body.indexOf(marker, headerEnd + 4);
    if (nextMarker < 0) break;
    let dataEnd = nextMarker;
    if (body.subarray(dataEnd - 2, dataEnd).toString() === '\r\n') dataEnd -= 2;

    const headers = body.subarray(partStart, headerEnd).toString('latin1');
    if (/content-disposition:\s*form-data;[^\r\n]*name="avatar"/i.test(headers)) {
      const data = body.subarray(headerEnd + 4, dataEnd);
      if (data.length > MAX_AVATAR_BYTES) {
        const error = new Error('Profile picture must be 2 MB or smaller.');
        error.statusCode = 413;
        throw error;
      }
      const declaredMime = (headers.match(/content-type:\s*([^\r\n;]+)/i) || [])[1]?.trim().toLowerCase();
      const actualMime = imageMimeFromSignature(data);
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(declaredMime) || declaredMime !== actualMime) {
        throw new Error('Only valid JPG, PNG or WebP images are allowed.');
      }
      return { buffer: data, mimeType: actualMime };
    }
    cursor = nextMarker + marker.length;
  }
  throw new Error('Profile picture file is missing from the upload.');
}
