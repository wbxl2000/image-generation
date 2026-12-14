import { LIMITS, parseImageArguments } from './image-arguments.mjs';
import { saveImage } from './image-files.mjs';
import { downloadImage, generateImage } from './image-service.mjs';

const DEFINITION = {
  name: 'generate_image',
  title: 'Generate image',
  description: [
    'Generate an image from a text description, optionally guided by reference images, and save it as a local file.',
    'The result includes the generated image so you can check it.',
    'Use it to create new images or to edit, restyle, or combine existing ones.',
    'Generation usually takes 15-30 seconds and can take several minutes, so call it once per image and wait for the result.',
    "Each generated image uses the user's Kimi Code plan quota, so generate only the images the user asked for.",
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      description: {
        type: 'string',
        description:
          'What the image should show, or how to change the reference images. Be specific about the subject, composition, style, lighting, colors, and any text that must appear in the image.',
      },
      output_path: {
        type: 'string',
        description:
          'Absolute path of the image file to create, ending in .png, .jpg, .jpeg, or .webp. Missing folders are created. Existing files are never overwritten: a numbered name such as image-2.png is used instead, and the extension follows the format the service returns.',
      },
      size: {
        type: 'string',
        description: `Output size as WIDTHxHEIGHT in pixels; default 1024x1024. Both sides must be multiples of 16 and at most ${LIMITS.maxSide}, the longer side at most ${LIMITS.maxAspectRatio} times the shorter, and the total between ${LIMITS.minPixels} and ${LIMITS.maxPixels} pixels. Examples: 1024x1024, 1536x1024, 1024x1536, 2048x1152, 1152x2048, 3840x2160.`,
      },
      background: {
        type: 'string',
        enum: ['opaque', 'transparent'],
        description:
          '"opaque" (default) or "transparent". A transparent background needs a .png or .webp output_path.',
      },
      reference_images: {
        type: 'array',
        items: { type: 'string' },
        maxItems: LIMITS.maxReferenceImages,
        description: `Up to ${LIMITS.maxReferenceImages} images that guide the result: absolute paths of local PNG, JPEG, or WebP files (at most ${LIMITS.maxReferenceImageBytes / 1024 / 1024} MiB each), public http(s) URLs such as the URL of an earlier result, or base64 data URLs of the same formats and size. Local files are uploaded with the request.`,
      },
    },
    required: ['description', 'output_path'],
    additionalProperties: false,
  },
  annotations: {
    title: 'Generate image',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
};

export function createGenerateImageTool(client) {
  return {
    definition: DEFINITION,
    async call(args, { signal }) {
      const request = await parseImageArguments(args);
      const imageUrl = await generateImage(request, { client, signal });
      const saved = await saveGeneratedImage(imageUrl, request.outputPath, signal);
      return {
        content: [
          { type: 'text', text: report(saved, request.outputPath, imageUrl) },
          { type: 'image', data: saved.bytes.toString('base64'), mimeType: saved.format.mimeType },
        ],
      };
    },
  };
}

async function saveGeneratedImage(imageUrl, outputPath, signal) {
  try {
    return await saveImage(await downloadImage(imageUrl, { signal }), outputPath);
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(
      `The image was generated, but it could not be saved locally. ${sentence(error.message)} It is still available at ${imageUrl}; share that URL or download it from there instead of generating the image again.`,
      { cause: error },
    );
  }
}

function report(saved, requestedPath, imageUrl) {
  const requested = saved.path === requestedPath ? '' : ` (requested ${requestedPath})`;
  return [
    `Saved the generated image to ${saved.path}${requested}: ${saved.format.label}, ${kilobytes(saved.bytes.length)}.`,
    `Public URL: ${imageUrl}`,
    `To show the image in your reply, embed this Markdown line with the absolute path as-is (paths with spaces or parentheses are wrapped in <> so all Markdown viewers can load it): ${markdownImage(saved.path)}`,
    'If the image has an "AI生成" (AI-generated) label from the image service, leave it in place unless the user asks you to remove it.',
  ].join('\n');
}

function markdownImage(filePath) {
  const destination = /[\s()<>]/.test(filePath) ? `<${filePath}>` : filePath;
  return `![Generated image](${destination})`;
}

function kilobytes(bytes) {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function sentence(text) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
