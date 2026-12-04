import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const MAX_NAME_ATTEMPTS = 1000;

export const IMAGE_FORMATS = [
  {
    label: 'PNG',
    mimeType: 'image/png',
    extensions: ['.png'],
    transparency: true,
    matches: (bytes) => startsWith(bytes, PNG_SIGNATURE),
  },
  {
    label: 'JPEG',
    mimeType: 'image/jpeg',
    extensions: ['.jpg', '.jpeg'],
    transparency: false,
    matches: (bytes) => startsWith(bytes, JPEG_SIGNATURE),
  },
  {
    label: 'WebP',
    mimeType: 'image/webp',
    extensions: ['.webp'],
    transparency: true,
    matches: (bytes) => latin1(bytes, 0, 4) === 'RIFF' && latin1(bytes, 8, 12) === 'WEBP',
  },
];

export function detectImageFormat(bytes) {
  return IMAGE_FORMATS.find((format) => format.matches(bytes));
}

export async function saveImage(bytes, requestedPath) {
  const format = detectImageFormat(bytes);
  if (format === undefined) {
    throw new Error('The downloaded file is not a PNG, JPEG, or WebP image.');
  }
  const savedPath = await writeNewFile(withFormatExtension(requestedPath, format), bytes);
  return { path: savedPath, format, bytes };
}

function withFormatExtension(filePath, format) {
  const extension = path.extname(filePath);
  if (format.extensions.includes(extension.toLowerCase())) return filePath;
  return `${filePath.slice(0, filePath.length - extension.length)}${format.extensions[0]}`;
}

async function writeNewFile(filePath, bytes) {
  const { dir, name, ext } = path.parse(filePath);
  for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
    const candidate = attempt === 1 ? filePath : path.join(dir, `${name}-${attempt}${ext}`);
    try {
      await writeFile(candidate, bytes, { flag: 'wx' });
      return candidate;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error(`Every file name like ${filePath} is already taken.`);
}

function startsWith(bytes, signature) {
  return bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);
}

function latin1(bytes, start, end) {
  return bytes.subarray(start, end).toString('latin1');
}
