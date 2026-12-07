import { mkdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { IMAGE_FORMATS, detectImageFormat } from './image-files.mjs';

export const LIMITS = {
  maxSide: 3840,
  maxAspectRatio: 3,
  minPixels: 655_360,
  maxPixels: 8_294_400,
  maxReferenceImages: 8,
  maxReferenceImageBytes: 16 * 1024 * 1024,
  maxRequestBytes: 100 * 1024 * 1024,
};

const ARGUMENT_NAMES = ['description', 'output_path', 'size', 'background', 'reference_images'];
const BACKGROUNDS = ['opaque', 'transparent'];
const REQUEST_OVERHEAD_BYTES = 64 * 1024;
const SIZE_PATTERN = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i;
const HTTP_URL_PATTERN = /^https?:\/\//i;
const DATA_URL_PATTERN = /^data:/i;
const IMAGE_DATA_URL_PATTERN = /^data:(image\/(?:png|jpeg|webp));base64,/i;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export async function parseImageArguments(args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('The tool arguments must be a JSON object.');
  }
  rejectUnknownArguments(args);
  const description = requiredString(args, 'description');
  const outputPath = absolutePath(requiredString(args, 'output_path'), 'output_path');
  const size = parseSize(args.size);
  const background = parseBackground(args.background);
  checkOutputFormat(outputPath, background);
  const references = await loadReferenceImages(args.reference_images);
  checkRequestSize(description, references);
  await prepareOutputFolder(outputPath);
  return {
    description,
    size,
    background,
    referenceUrls: references.urls,
    referenceFiles: references.files,
    outputPath,
  };
}

function rejectUnknownArguments(args) {
  const unknown = Object.keys(args).filter((key) => !ARGUMENT_NAMES.includes(key));
  if (unknown.length > 0) {
    const noun = unknown.length === 1 ? 'argument' : 'arguments';
    throw new Error(
      `Unknown ${noun}: ${unknown.join(', ')}. Supported arguments: ${ARGUMENT_NAMES.join(', ')}.`,
    );
  }
}

function requiredString(args, name) {
  const value = args[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${name} is required and must be a non-empty string.`);
  }
  return value.trim();
}

function parseSize(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const match = typeof value === 'string' ? SIZE_PATTERN.exec(value) : null;
  if (match === null) {
    throw new Error(
      `size must look like WIDTHxHEIGHT, for example 1024x1024; got ${JSON.stringify(value)}.`,
    );
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  const problem = sizeProblem(width, height);
  if (problem !== undefined) throw new Error(`size ${width}x${height} is not supported: ${problem}.`);
  return `${width}x${height}`;
}

function sizeProblem(width, height) {
  const longSide = Math.max(width, height);
  const shortSide = Math.min(width, height);
  const pixels = width * height;
  if (shortSide === 0) return 'both sides must be positive';
  if (width % 16 !== 0 || height % 16 !== 0) return 'both sides must be multiples of 16';
  if (longSide > LIMITS.maxSide) return `neither side may exceed ${LIMITS.maxSide} pixels`;
  if (longSide > shortSide * LIMITS.maxAspectRatio) {
    return `the longer side may be at most ${LIMITS.maxAspectRatio} times the shorter side`;
  }
  if (pixels < LIMITS.minPixels || pixels > LIMITS.maxPixels) {
    return `the total must be between ${count(LIMITS.minPixels)} and ${count(LIMITS.maxPixels)} pixels, not ${count(pixels)}`;
  }
  return undefined;
}

function parseBackground(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const background = typeof value === 'string' ? value.trim().toLowerCase() : value;
  if (!BACKGROUNDS.includes(background)) {
    throw new Error(`background must be "opaque" or "transparent"; got ${JSON.stringify(value)}.`);
  }
  return background;
}

function checkOutputFormat(outputPath, background) {
  const extension = path.extname(outputPath).toLowerCase();
  const format = IMAGE_FORMATS.find((candidate) => candidate.extensions.includes(extension));
  if (format === undefined) {
    throw new Error(`output_path must end with .png, .jpg, .jpeg, or .webp; got ${outputPath}.`);
  }
  if (background === 'transparent' && !format.transparency) {
    throw new Error(
      'A transparent background needs a .png or .webp output_path because JPEG cannot store transparency.',
    );
  }
}

async function loadReferenceImages(value) {
  const entries = referenceEntries(value);
  if (entries.length > LIMITS.maxReferenceImages) {
    throw new Error(
      `reference_images accepts at most ${LIMITS.maxReferenceImages} images; got ${entries.length}.`,
    );
  }
  const urls = [];
  const files = [];
  for (const [index, entry] of entries.entries()) {
    if (HTTP_URL_PATTERN.test(entry)) urls.push(checkedHttpUrl(entry));
    else if (DATA_URL_PATTERN.test(entry)) urls.push(checkedDataUrl(entry, index + 1));
    else files.push(await readReferenceImage(absolutePath(entry, 'reference_images'), files.length + 1));
  }
  return { urls, files };
}

function referenceEntries(value) {
  if (value === undefined || value === null) return [];
  const entries = typeof value === 'string' ? [value] : value;
  if (
    !Array.isArray(entries) ||
    entries.some((entry) => typeof entry !== 'string' || entry.trim().length === 0)
  ) {
    throw new Error('reference_images must be a list of absolute file paths or URLs.');
  }
  return entries.map((entry) => entry.trim());
}

function checkedHttpUrl(entry) {
  if (!URL.canParse(entry)) throw new Error(`Reference image URL is not valid: ${entry}`);
  return entry;
}

function checkedDataUrl(entry, number) {
  const match = IMAGE_DATA_URL_PATTERN.exec(entry);
  if (match === null) {
    throw new Error('Reference image data URLs must be base64-encoded PNG, JPEG, or WebP images.');
  }
  const label = `Reference image ${number} (a data URL)`;
  const base64 = entry.slice(match[0].length);
  if (!BASE64_PATTERN.test(base64)) throw new Error(`${label} is not valid base64.`);
  const bytes = decodedLength(base64);
  if (bytes > LIMITS.maxReferenceImageBytes) {
    throw new Error(
      `${label} is ${mebibytes(bytes)}; each image may be at most ${mebibytes(LIMITS.maxReferenceImageBytes)}. Compress or resize it first.`,
    );
  }
  const declared = match[1].toLowerCase();
  const format = detectImageFormat(Buffer.from(base64.slice(0, 16), 'base64'));
  if (format === undefined) throw new Error(`${label} is not a PNG, JPEG, or WebP image.`);
  if (format.mimeType !== declared) {
    throw new Error(`${label} is declared as ${declared} but contains ${format.label} data.`);
  }
  return entry;
}

function decodedLength(base64) {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

async function readReferenceImage(filePath, number) {
  let info;
  try {
    info = await stat(filePath);
  } catch (error) {
    throw new Error(
      error.code === 'ENOENT'
        ? `Reference image not found: ${filePath}`
        : `Cannot read reference image ${filePath}: ${error.message}`,
      { cause: error },
    );
  }
  if (!info.isFile()) throw new Error(`Reference image is not a file: ${filePath}`);
  if (info.size > LIMITS.maxReferenceImageBytes) {
    throw new Error(
      `Reference image ${filePath} is ${mebibytes(info.size)}; each image may be at most ${mebibytes(LIMITS.maxReferenceImageBytes)}. Compress or resize it first.`,
    );
  }
  const bytes = await readFile(filePath);
  const format = detectImageFormat(bytes);
  if (format === undefined) {
    throw new Error(`Reference image ${filePath} is not a PNG, JPEG, or WebP image.`);
  }
  return {
    path: filePath,
    bytes,
    mimeType: format.mimeType,
    uploadName: `reference-${number}${format.extensions[0]}`,
  };
}

function checkRequestSize(description, references) {
  const total =
    REQUEST_OVERHEAD_BYTES +
    Buffer.byteLength(description) +
    sum(references.urls.map((url) => url.length)) +
    sum(references.files.map((file) => file.bytes.length));
  if (total >= LIMITS.maxRequestBytes) {
    throw new Error(
      `The reference images add up to ${mebibytes(total)}, but one request must stay under ${mebibytes(LIMITS.maxRequestBytes)}. Compress or resize them, or use fewer images.`,
    );
  }
}

async function prepareOutputFolder(outputPath) {
  const existing = await stat(outputPath).catch(() => undefined);
  if (existing?.isDirectory()) {
    throw new Error(`output_path is a folder: ${outputPath}. Add a file name such as image.png.`);
  }
  try {
    await mkdir(path.dirname(outputPath), { recursive: true });
  } catch (error) {
    throw new Error(`Cannot create the folder for output_path ${outputPath}: ${error.message}`, {
      cause: error,
    });
  }
}

function absolutePath(value, name) {
  const expanded = value.startsWith('file://') ? fileUrlPath(value, name) : expandHome(value);
  if (!path.isAbsolute(expanded)) {
    throw new Error(`${name} must use absolute paths; got ${JSON.stringify(value)}.`);
  }
  return path.normalize(expanded);
}

function fileUrlPath(value, name) {
  try {
    return fileURLToPath(value);
  } catch (error) {
    throw new Error(`${name} contains an invalid file URL: ${value}`, { cause: error });
  }
}

function expandHome(value) {
  return /^~(?=$|[\\/])/.test(value) ? path.join(homedir(), value.slice(1)) : value;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function count(value) {
  return value.toLocaleString('en-US');
}

function mebibytes(bytes) {
  return `${(Math.ceil((bytes / 1024 / 1024) * 10) / 10).toFixed(1)} MiB`;
}
