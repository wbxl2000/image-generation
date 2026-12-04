import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const DEFAULT_BASE_URL = 'https://api.kimi.com/coding/v1';
const DEFAULT_OAUTH_HOST = 'https://auth.kimi.com';
const GENERATION_TIMEOUT_MS = 510_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const MAX_ERROR_TEXT_LENGTH = 500;

export async function generateImage(request, { userAgent, signal }) {
  const service = kimiCodeService(process.env);
  const accessToken = await readAccessToken(service);
  let reply = await postImageRequest(service, request, { accessToken, userAgent, signal });
  if (reply.status === 401) {
    const refreshedToken = await readAccessToken(service);
    if (refreshedToken !== accessToken) {
      reply = await postImageRequest(service, request, {
        accessToken: refreshedToken,
        userAgent,
        signal,
      });
    }
  }
  if (!isSuccess(reply.status)) throw new Error(failureMessage(reply));
  return generatedImageUrl(reply);
}

export async function downloadImage(url, { signal }) {
  const reply = await send('Downloading the image', url, {}, { signal, timeoutMs: DOWNLOAD_TIMEOUT_MS });
  if (!isSuccess(reply.status)) throw new Error(`Downloading the image failed: HTTP ${reply.status}.`);
  return reply.body;
}

function kimiCodeService(env) {
  const home = env.KIMI_CODE_HOME?.trim() || path.join(homedir(), '.kimi-code');
  const baseUrl = (env.KIMI_CODE_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const oauthHost = (env.KIMI_CODE_OAUTH_HOST ?? env.KIMI_OAUTH_HOST ?? DEFAULT_OAUTH_HOST)
    .trim()
    .replace(/\/+$/, '');
  const credentialName = kimiCodeCredentialName(oauthHost, baseUrl);
  return { baseUrl, credentialsPath: path.join(home, 'credentials', `${credentialName}.json`) };
}

function kimiCodeCredentialName(oauthHost, baseUrl) {
  if (oauthHost === DEFAULT_OAUTH_HOST && baseUrl === DEFAULT_BASE_URL) return 'kimi-code';
  const digest = createHash('sha256')
    .update(JSON.stringify({ oauthHost, baseUrl }))
    .digest('hex')
    .slice(0, 16);
  return `kimi-code-env-${digest}`;
}

async function readAccessToken({ credentialsPath }) {
  const notLoggedIn = `Kimi Code is not logged in (no saved login at ${credentialsPath}). Ask the user to run /login in Kimi Code, then try again.`;
  let text;
  try {
    text = await readFile(credentialsPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(notLoggedIn, { cause: error });
    throw new Error(`Cannot read the Kimi Code login at ${credentialsPath}: ${error.message}`, {
      cause: error,
    });
  }
  const accessToken = parseJson(text)?.access_token;
  if (typeof accessToken !== 'string' || accessToken.length === 0) throw new Error(notLoggedIn);
  return accessToken;
}

function postImageRequest(service, request, { accessToken, userAgent, signal }) {
  const multipart = request.referenceFiles.length > 0;
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
    'User-Agent': userAgent,
  };
  if (!multipart) headers['Content-Type'] = 'application/json';
  return send(
    'Generating the image',
    `${service.baseUrl}/images/${multipart ? 'edits' : 'generations'}`,
    { method: 'POST', headers, body: multipart ? multipartBody(request) : jsonBody(request) },
    { signal, timeoutMs: GENERATION_TIMEOUT_MS },
  );
}

function jsonBody(request) {
  return JSON.stringify({
    description: request.description,
    size: request.size,
    background: request.background,
    reference_image_urls: request.referenceUrls.length > 0 ? request.referenceUrls : undefined,
  });
}

function multipartBody(request) {
  const form = new FormData();
  form.append('description', request.description);
  if (request.size !== undefined) form.append('size', request.size);
  if (request.background !== undefined) form.append('background', request.background);
  for (const url of request.referenceUrls) form.append('reference_image_urls', url);
  for (const file of request.referenceFiles) {
    form.append('image', new Blob([file.bytes], { type: file.mimeType }), file.uploadName);
  }
  return form;
}

async function send(action, url, init, { signal, timeoutMs }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.any([signal, timeout]) });
    return {
      status: response.status,
      traceId: response.headers.get('x-trace-id') ?? undefined,
      body: Buffer.from(await response.arrayBuffer()),
    };
  } catch (error) {
    if (signal.aborted) throw error;
    const reason = timeout.aborted
      ? `timed out after ${timeoutMs / 1000} seconds`
      : `failed: ${error.cause?.message ?? error.message}`;
    throw new Error(`${action} ${reason}.`, { cause: error });
  }
}

function failureMessage({ status, body, traceId }) {
  const detail = errorDetail(body);
  return [
    `${failureSummary(status)}${detail === undefined ? '' : `: ${detail}`}.`,
    failureAdvice(status),
    traceId === undefined ? undefined : `Trace ID: ${traceId}.`,
  ]
    .filter((part) => part !== undefined)
    .join(' ');
}

function failureSummary(status) {
  if (status === 401) return 'Kimi Code rejected the saved login (HTTP 401)';
  if (status === 429) return 'The image service is rate limiting requests (HTTP 429)';
  if (status >= 500) return `The image service failed (HTTP ${status})`;
  return `The image service rejected the request (HTTP ${status})`;
}

function failureAdvice(status) {
  if (status === 401) return 'Ask the user to run /login in Kimi Code, then try again.';
  if (status === 429) {
    return 'Wait for running generations to finish before trying again, and do not retry in a loop.';
  }
  return undefined;
}

function errorDetail(body) {
  const text = body.toString('utf8').trim();
  if (text.length === 0) return undefined;
  return serviceErrorMessage(parseJson(text)) ?? text.slice(0, MAX_ERROR_TEXT_LENGTH);
}

function serviceErrorMessage(payload) {
  if (!isRecord(payload)) return undefined;
  const { error } = payload;
  if (isRecord(error)) return nonEmptyString(error.message) ?? nonEmptyString(error.type);
  return nonEmptyString(error) ?? nonEmptyString(payload.message) ?? nonEmptyString(payload.detail);
}

function generatedImageUrl({ body, traceId }) {
  const url = parseJson(body.toString('utf8'))?.media?.url;
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    const trace = traceId === undefined ? '' : ` Trace ID: ${traceId}.`;
    throw new Error(`The image service did not return an image URL.${trace}`);
  }
  return url;
}

function isSuccess(status) {
  return status >= 200 && status < 300;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}
