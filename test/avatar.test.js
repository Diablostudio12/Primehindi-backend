import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAvatarMultipart } from '../src/avatar.js';

function multipart({ mime = 'image/png', bytes = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3]) } = {}) {
  const boundary = 'prime-hindi-avatar-test';
  const head = Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="avatar"; filename="avatar.png"\r\nContent-Type: ' + mime + '\r\n\r\n');
  const tail = Buffer.from('\r\n--' + boundary + '--\r\n');
  return { contentType: 'multipart/form-data; boundary=' + boundary, body: Buffer.concat([head, bytes, tail]) };
}

test('accepts a valid PNG multipart avatar', () => {
  const input = multipart();
  const result = parseAvatarMultipart(input.contentType, input.body);
  assert.equal(result.mimeType, 'image/png');
  assert.equal(result.buffer.length, 11);
});

test('rejects a declared image whose bytes are not an allowed image', () => {
  const input = multipart({ bytes: Buffer.from('not an image') });
  assert.throws(() => parseAvatarMultipart(input.contentType, input.body), /valid JPG, PNG or WebP/);
});

test('rejects files larger than 2 MB', () => {
  const input = multipart({ bytes: Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(2 * 1024 * 1024)]) });
  assert.throws(() => parseAvatarMultipart(input.contentType, input.body), error => error.statusCode === 413);
});

test('rejects a request without the avatar field', () => {
  const boundary = 'missing-avatar';
  const body = Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="other"\r\n\r\nvalue\r\n--' + boundary + '--\r\n');
  assert.throws(() => parseAvatarMultipart('multipart/form-data; boundary=' + boundary, body), /file is missing/);
});
