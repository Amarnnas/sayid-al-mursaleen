/**
 * Internet Archive IAS3 streaming upload proxy.
 *
 * Browser --PUT stream--> this Worker --PUT stream--> https://s3.us.archive.org/{item}/{file}
 *
 * Security model:
 * - IA credentials (IA_ACCESS_KEY / IA_SECRET_KEY) live ONLY in Worker secrets.
 * - The client never supplies Authorization or x-archive-* headers; outgoing
 *   headers are built exclusively server-side.
 * - Item names are generated server-side by default; an optional client-supplied
 *   item name is strictly validated.
 * - Filenames are normalized and extension-whitelisted to block path traversal
 *   and unsafe characters.
 * - An optional shared UPLOAD_TOKEN gates the endpoint so it cannot be abused
 *   as a free upload relay to the IA account.
 */

export interface Env {
  IA_ACCESS_KEY: string;
  IA_SECRET_KEY: string;
  /** Optional shared secret; clients must send header `x-upload-token`. */
  UPLOAD_TOKEN?: string;
  /** Comma-separated CORS origin allowlist. Empty = reflect any Origin. */
  ALLOWED_ORIGINS?: string;
  /** Optional IA collection metadata header (e.g. "opensource_media"). */
  IA_COLLECTION?: string;
  /** Optional hard limit in MB (default 4096). */
  MAX_UPLOAD_MB?: string;
  MEDIA?: R2Bucket;
  D1?: D1Database;
  /** S3-compatible endpoint host for the R2 account, e.g. <account>.r2.cloudflarestorage.com */
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  R2_PUBLIC_BASE_URL?: string;
  ADMIN_ID_TOKEN?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_WEB_API_KEY?: string;
}

const S3_HOST = 's3.us.archive.org';
const DOWNLOAD_BASE = 'https://archive.org/download';
const DEFAULT_MAX_UPLOAD_MB = 4096;
const MAX_R2_UPLOAD_BYTES = 100 * 1024 * 1024;

const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'wav', 'ogg', 'oga', 'opus', 'aac', 'flac']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'mkv']);
const ALLOWED_EXTENSIONS = new Set([...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS]);

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** Normalize a client-supplied filename into a safe flat name, or null. */
export function sanitizeFilename(raw: string): string | null {
  if (!raw) return null;
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const segments = name.split(/[\\/]/);
  if (segments.some((s) => s === '..' || s === '.')) return null;
  name = segments[segments.length - 1].trim().replace(/\s+/g, '-');
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) return null;
  let base = name
    .slice(0, dot)
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+/, '')
    .replace(/\.{2,}/g, '.')
    .replace(/[.-]+$/, '');
  if (!base) base = 'file';
  const finalName = `${base}.${ext}`;
  return finalName.length <= 120 ? finalName : null;
}

/** Validate a client-supplied item name, or null when unsafe. */
export function sanitizeItemName(raw: string): string | null {
  if (!raw) return null;
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return null;
  }
  name = name.trim().toLowerCase();
  if (name.includes('..')) return null;
  if (!/^[a-z0-9][a-z0-9._-]{2,99}$/.test(name)) return null;
  if (/[._-]$/.test(name)) return null;
  return name;
}

/** Server-side item id generation (client cannot influence it). */
export function generateItemName(): string {
  const now = new Date();
  const ymd = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(
    now.getUTCDate()
  ).padStart(2, '0')}`;
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `sayid-al-mursaleen-${ymd}-${rand}`;
}

/** Strip CRLF/NUL to prevent header injection via metadata values. */
export function safeMetaValue(raw: string | null): string {
  return (raw ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .replace(/x-archive-/gi, '')
    .trim()
    .slice(0, 240);
}

export function isAudioExtension(ext: string): boolean {
  return AUDIO_EXTENSIONS.has(ext);
}

function redact(text: string, env: Env): string {
  let out = text;
  for (const secret of [env.IA_SECRET_KEY, env.IA_ACCESS_KEY]) {
    if (secret) out = out.split(secret).join('[REDACTED]');
  }
  return out.slice(0, 500);
}

function tokensMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = request.headers.get('Origin') || '';
    const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'PUT, POST, GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Content-Length, Authorization, x-upload-token',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (allowed.includes('*') || allowed.length === 0 || allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin || '*';
  }
  return headers;
}

function jsonResponse(request: Request, env: Env, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(request, env), 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function friendlyIaError(status: number): string {
  switch (true) {
    case status === 400:
      return 'رفض أرشيف الإنترنت الطلب لأنه غير صالح.';
    case status === 401 || status === 403:
      return 'فشلت المصادقة مع أرشيف الإنترنت. تحقق من إعدادات الخدمة.';
    case status === 409:
      return 'تعارض في اسم الملف على الأرشيف. حاول مرة أخرى.';
    case status === 429:
      return 'أرشيف الإنترنت يتلقى طلبات كثيرة. انتظر قليلاً ثم أعد المحاولة.';
    case status >= 500:
      return 'خدمة أرشيف الإنترنت غير متاحة حاليًا. حاول لاحقًا.';
    default:
      return `تعذر رفع الملف إلى أرشيف الإنترنت (رمز ${status}).`;
  }
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hmac(key: CryptoKey, value: string): Promise<ArrayBuffer> {
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
}

async function presignR2Put(env: Env, key: string, contentType: string): Promise<string> {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new Error('R2 S3 credentials are not configured');
  }
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const path = `/${env.R2_BUCKET_NAME}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const scope = `${date}/${region}/${service}/aws4_request`;
  const credential = `${env.R2_ACCESS_KEY_ID}/${scope}`;
  const query = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': credential,
    'X-Amz-Date': amzDate, 'X-Amz-Expires': '300', 'X-Amz-SignedHeaders': 'content-type;host',
  });
  const canonicalQuery = [...query.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const canonicalHeaders = `content-type:${contentType.trim()}\nhost:${host}\n`;
  const canonical = `PUT\n${path}\n${canonicalQuery}\n${canonicalHeaders}\ncontent-type;host\nUNSIGNED-PAYLOAD`;
  const digest = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical)));
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${digest}`;
  const importKey = async (secret: string) => crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  let signingKey = await importKey(`AWS4${env.R2_SECRET_ACCESS_KEY}`);
  signingKey = await crypto.subtle.importKey('raw', await hmac(signingKey, date), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  signingKey = await crypto.subtle.importKey('raw', await hmac(signingKey, region), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  signingKey = await crypto.subtle.importKey('raw', await hmac(signingKey, service), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  signingKey = await crypto.subtle.importKey('raw', await hmac(signingKey, 'aws4_request'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = hex(await hmac(signingKey, stringToSign));
  return `https://${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function isFirebaseAdminToken(token: string, env: Env): Promise<boolean> {
  if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_WEB_API_KEY || !token) return false;
  try {
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }),
    });
    if (!response.ok) return false;
    const result = await response.json() as { users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }> };
    const user = result.users?.[0];
    if (!user?.localId || !user.email) return false;
    const project = env.FIREBASE_PROJECT_ID;
    const adminRecord = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/admins/${encodeURIComponent(user.email.toLowerCase())}?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`);
    return adminRecord.ok;
  } catch { return false; }
}

// ---------------------------------------------------------------------------
// Request handler
// ---------------------------------------------------------------------------

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    if (url.pathname === '/healthz') {
      return jsonResponse(request, env, { ok: true });
    }

    // Browser-direct private upload authorization. The CMS admin must provide
    // a trusted server-side authorization token in production.
    if (url.pathname === '/media/upload-url' && request.method === 'POST') {
      const supplied = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') || '';
      if (!(await isFirebaseAdminToken(supplied, env))) {
        return jsonResponse(request, env, { ok: false, error: 'يلزم تسجيل الدخول بصلاحية مشرف.' }, 401);
      }
      let body: { filename?: string; contentType?: string; size?: number };
      try { body = await request.json(); } catch { return jsonResponse(request, env, { ok: false, error: 'بيانات الطلب غير صالحة.' }, 400); }
      const file = sanitizeFilename(body.filename || '');
      const contentType = String(body.contentType || '').split(';')[0].trim().toLowerCase();
      const size = Number(body.size);
      if (!file || !isAudioExtension(file.slice(file.lastIndexOf('.') + 1)) || !/^audio\/[a-z0-9.+-]+$/.test(contentType)) {
        return jsonResponse(request, env, { ok: false, error: 'يسمح برفع الملفات الصوتية المدعومة فقط.' }, 415);
      }
      if (!Number.isFinite(size) || size <= 0 || size > MAX_R2_UPLOAD_BYTES) {
        return jsonResponse(request, env, { ok: false, error: 'حجم الملف يجب ألا يتجاوز 100 ميغابايت.' }, 413);
      }
      const key = `media/audio/${crypto.randomUUID()}-${file}`;
      try {
        const uploadUrl = await presignR2Put(env, key, contentType);
        return jsonResponse(request, env, { ok: true, key, uploadUrl, expiresIn: 300, publicUrl: env.R2_PUBLIC_BASE_URL ? `${env.R2_PUBLIC_BASE_URL.replace(/\/$/, '')}/${key}` : null });
      } catch (error) {
        console.error('R2 presign failure', String(error));
        return jsonResponse(request, env, { ok: false, error: 'تعذر تجهيز رفع الملف إلى التخزين السحابي.' }, 503);
      }
    }

    // Public R2 delivery streams from the bucket and honors byte ranges for seeking.
    if (url.pathname.startsWith('/media/') && ['GET', 'HEAD'].includes(request.method)) {
      const key = decodeURIComponent(url.pathname.slice('/media/'.length));
      if (!key.startsWith('media/') || key.includes('..')) return jsonResponse(request, env, { ok: false, error: 'مسار الملف غير صالح.' }, 400);
      if (!env.MEDIA) return new Response(null, { status: 503 });
      const meta = request.method === 'HEAD' || request.headers.has('Range') ? await env.MEDIA.head(key) : null;
      if ((request.method === 'HEAD' || request.headers.has('Range')) && !meta) return new Response(null, { status: 404 });
      let range: { offset: number; length: number } | undefined;
      const rangeHeader = request.headers.get('Range');
      if (rangeHeader && meta) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
        if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${meta.size}` } });
        const start = match[1] ? Number(match[1]) : Math.max(0, meta.size - Number(match[2]));
        const end = match[1] ? Math.min(meta.size - 1, match[2] ? Number(match[2]) : meta.size - 1) : meta.size - 1;
        if (start >= meta.size || end < start) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${meta.size}` } });
        range = { offset: start, length: end - start + 1 };
      }
      const object = request.method === 'HEAD' ? meta : await env.MEDIA.get(key, range ? { range } : {});
      if (!object) return new Response(null, { status: 404 });
      const headers = new Headers({
        'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
        'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable',
        'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
        'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag',
      });
      if (range && meta) {
        headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${meta.size}`);
        headers.set('Content-Length', String(range.length));
      } else headers.set('Content-Length', String(object.size));
      return new Response(request.method === 'HEAD' ? null : object.body, { status: range ? 206 : 200, headers });
    }

    if (request.method !== 'PUT') {
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'طريقة الطلب غير مدعومة. يُسمح فقط بـ PUT.' },
        405
      );
    }

    if (env.UPLOAD_TOKEN) {
      const token =
        request.headers.get('x-upload-token') || url.searchParams.get('token') || '';
      if (!token || !tokensMatch(token, env.UPLOAD_TOKEN)) {
        return jsonResponse(
          request,
          env,
          { ok: false, error: 'رمز التحقق مفقود أو غير صحيح.' },
          401
        );
      }
    }

    if (!env.IA_ACCESS_KEY || !env.IA_SECRET_KEY) {
      console.error('IA credentials are not configured');
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'خدمة الرفع غير مهيأة حاليًا.' },
        503
      );
    }

    // Path shape: /upload/{file} OR /upload/{item}/{file}
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0] !== 'upload' || segments.length < 2 || segments.length > 3) {
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'مسار الطلب غير صحيح. الصيغة: /upload/{اسم-الملف}' },
        400
      );
    }

    const clientItem = segments.length === 3 ? segments[1] : null;
    let item: string;
    if (clientItem) {
      const validated = sanitizeItemName(clientItem);
      if (!validated) {
        return jsonResponse(
          request,
          env,
          { ok: false, error: 'اسم العنصر (item) غير صالح.' },
          400
        );
      }
      item = validated;
    } else {
      item = generateItemName();
    }

    const file = sanitizeFilename(segments[segments.length - 1]);
    if (!file) {
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'اسم الملف غير صالح أو امتداد غير مدعوم (المسموح: mp3, mp4, m4a, wav, ogg, opus, webm, mov, mkv, aac, flac).' },
        415
      );
    }

    // IAS3 rejects chunked transfers (HTTP 411): a definite byte length is
    // mandatory. Browsers always send Content-Length for File uploads; the
    // `x-content-length` header is an explicit fallback hint.
    const contentLengthHeader = request.headers.get('Content-Length');
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : NaN;
    const sizeHint = Number(request.headers.get('x-content-length') || '');
    const effectiveLength =
      Number.isFinite(contentLength) && contentLength > 0
        ? contentLength
        : Number.isFinite(sizeHint)
          ? sizeHint
          : NaN;

    if (!request.body || !Number.isFinite(effectiveLength) || effectiveLength <= 0) {
      return jsonResponse(request, env, { ok: false, error: 'الملف فارغ أو حجمه غير معروف.' }, 400);
    }
    const maxBytes = (Number(env.MAX_UPLOAD_MB) || DEFAULT_MAX_UPLOAD_MB) * 1024 * 1024;
    if (effectiveLength > maxBytes) {
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'حجم الملف يتجاوز الحد المسموح به.' },
        413
      );
    }

    const ext = file.slice(file.lastIndexOf('.') + 1);
    const iaUrl = `https://${S3_HOST}/${encodeURIComponent(item)}/${encodeURIComponent(file)}`;

    const iaHeaders = new Headers();
    // Built exclusively here; nothing from the client is copied.
    iaHeaders.set('Authorization', `LOW ${env.IA_ACCESS_KEY}:${env.IA_SECRET_KEY}`);
    iaHeaders.set('x-archive-auto-make-bucket', '1');
    iaHeaders.set('x-archive-meta-mediatype', isAudioExtension(ext) ? 'audio' : 'movies');

    const contentType = request.headers.get('Content-Type');
    if (contentType) {
      const cleanType = contentType.split(';')[0].trim() || 'application/octet-stream';
      iaHeaders.set('Content-Type', cleanType);
    } else {
      iaHeaders.set('Content-Type', 'application/octet-stream');
    }

    const collection = safeMetaValue(env.IA_COLLECTION || '');
    if (collection) iaHeaders.set('x-archive-meta-collection01', collection);

    const title = safeMetaValue(url.searchParams.get('title'));
    if (title) iaHeaders.set('x-archive-meta-title', encodeURIComponent(title));

    iaHeaders.set(
      'x-archive-meta-date',
      new Date().toISOString().slice(0, 10)
    );

    iaHeaders.set('Content-Length', String(effectiveLength));

    try {
      const iaRes = await fetch(iaUrl, {
        method: 'PUT',
        headers: iaHeaders,
        body: request.body as ReadableStream<Uint8Array>,
        // Required by spec-compliant runtimes (e.g. undici) when streaming a
        // request body; harmlessly accepted by workerd.
        duplex: 'half',
      } as RequestInit);

      if (iaRes.ok) {
        return jsonResponse(request, env, {
          ok: true,
          item,
          file,
          url: `${DOWNLOAD_BASE}/${encodeURIComponent(item)}/${encodeURIComponent(file)}`,
          size: effectiveLength,
        });
      }

      console.error(`IAS3 error ${iaRes.status}: ${redact(await iaRes.text(), env)}`);
      return jsonResponse(request, env, { ok: false, error: friendlyIaError(iaRes.status) }, 502);
    } catch (err) {
      console.error(`Upload proxy failure: ${redact(String(err), env)}`);
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'تعذر الاتصال بخدمة الأرشيف. تحقق من الشبكة وحاول مجددًا.' },
        502
      );
    }
  },
};
