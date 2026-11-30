import type { Env } from './index';

const SESSION_COOKIE = 'sayid_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const PASSWORD_ITERATIONS = 600_000;
const MAX_PBKDF2_ITERATIONS_PER_CALL = 100_000;
const PASSWORD_ALGORITHM = 'pbkdf2-sha256-chain-v1';
const R2_PRESIGNED_URL_TTL_SECONDS = 60 * 60;
const AUDIO_CONTENT_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  oga: 'audio/ogg', opus: 'audio/opus', aac: 'audio/aac', flac: 'audio/flac',
};
const IMAGE_CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};
const encoder = new TextEncoder();

type YouTubeVideo = {
  id: string;
  snippet: { title: string; description: string; channelId: string; publishedAt: string;
    thumbnails?: Record<string, { url: string }>; };
  contentDetails?: { duration?: string };
  statistics?: { viewCount?: string };
  status?: { privacyStatus?: string; embeddable?: boolean };
};
type YouTubeMeta = {
  id: string; title: string; description: string; channelId: string;
  publishedAt: string; thumbnailUrl: string; duration?: string;
  viewCount?: number; privacyStatus?: string; embeddable?: boolean;
};
type SyncCounters = { importedCount: number; updatedCount: number; skippedCount: number; errors: string[] };

function youtubeErrorMessage(reason: string): string {
  if (['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'].includes(reason)) return 'انتهت حصة YouTube API أو حد الطلبات. راجع الحصة في Google Cloud.';
  if (reason === 'videoNotFound') return 'الفيديو غير موجود أو غير متاح عبر API.';
  if (['keyInvalid', 'keyExpired', 'ipRefererBlocked', 'refererNotAllowed', 'ipAddressBlocked'].includes(reason)) {
    return 'مفتاح YouTube API مرفوض بسبب صلاحيته أو قيوده. راجع قيود المفتاح في Google Cloud.';
  }
  if (reason === 'accessNotConfigured' || reason === 'youtubeApiNotActivated') {
    return 'YouTube Data API v3 غير مفعّلة في مشروع Google Cloud المرتبط بالمفتاح.';
  }
  if (reason === 'channelNotFound') return 'لم يتم العثور على قناة المسجد.';
  if (reason === 'networkError') return 'تعذر على Worker الاتصال بخدمة Google. أعد المحاولة بعد قليل.';
  return 'تعذر الاتصال بخدمة YouTube. حاول لاحقاً.';
}

async function youtubeGet<T>(env: Env, resource: string, params: Record<string, string>): Promise<T> {
  if (!env.YOUTUBE_API_KEY) throw new Error('youtube:keyInvalid');
  const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
  for (const [key, value] of Object.entries({ ...params, key: env.YOUTUBE_API_KEY })) url.searchParams.set(key, value);
  let response: Response;
  try {
    response = await fetch(url.toString(), { signal: AbortSignal.timeout(15000) });
  } catch {
    throw new Error('youtube:networkError');
  }
  const body = await response.json().catch(() => ({})) as {
    error?: { errors?: Array<{ reason?: string }>; status?: string };
  } & T;
  if (!response.ok) {
    const reason = body.error?.errors?.[0]?.reason || body.error?.status || (response.status === 404 ? 'channelNotFound' : 'unknown');
    // Log only the API operation and its public error classification; never log
    // the request URL because it contains the secret API key.
    console.error('YouTube API request rejected', { resource, status: response.status, reason });
    throw new Error(`youtube:${reason}`);
  }
  return body;
}

async function discoverYouTubeChannel(env: Env) {
  const params: Record<string, string> = env.YOUTUBE_CHANNEL_ID
    ? { part: 'snippet,contentDetails', id: env.YOUTUBE_CHANNEL_ID, maxResults: '1' }
    : { part: 'snippet,contentDetails', forHandle: (env.YOUTUBE_CHANNEL_HANDLE || '').replace(/^@/, ''), maxResults: '1' };
  if (!params.id && !params.forHandle) throw new Error('youtube:channelNotFound');
  const result = await youtubeGet<{ items?: Array<{ id: string; snippet?: { title?: string };
    contentDetails?: { relatedPlaylists?: { uploads?: string } } }> }>(env, 'channels', params);
  const channel = result.items?.[0];
  if (!channel?.id || !channel.contentDetails?.relatedPlaylists?.uploads) throw new Error('youtube:channelNotFound');
  return { id: channel.id, title: channel.snippet?.title || '', uploadsPlaylistId: channel.contentDetails.relatedPlaylists.uploads };
}

function metadataFromVideo(video: YouTubeVideo): YouTubeMeta {
  const duration = video.contentDetails?.duration || undefined;
  const views = video.statistics?.viewCount;
  return {
    id: video.id, title: video.snippet.title, description: video.snippet.description || '',
    channelId: video.snippet.channelId, publishedAt: video.snippet.publishedAt,
    thumbnailUrl: video.snippet.thumbnails?.maxres?.url || video.snippet.thumbnails?.standard?.url ||
      video.snippet.thumbnails?.high?.url || video.snippet.thumbnails?.medium?.url || video.snippet.thumbnails?.default?.url ||
      `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
    ...(duration ? { duration } : {}), ...(views && Number.isFinite(Number(views)) ? { viewCount: Number(views) } : {}),
    ...(video.status?.privacyStatus ? { privacyStatus: video.status.privacyStatus } : {}),
    ...(typeof video.status?.embeddable === 'boolean' ? { embeddable: video.status.embeddable } : {}),
  };
}

function validVideoId(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    let id = '';
    if (host === 'youtu.be') id = url.pathname.split('/').filter(Boolean)[0] || '';
    else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      if (url.pathname === '/watch') id = url.searchParams.get('v') || '';
      else {
        const match = url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/);
        id = match?.[1] || '';
      }
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}

function slugify(title: string): string {
  return title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 55);
}

async function createSyncLog(env: Env, type: 'cron' | 'manual' | 'import'): Promise<string> {
  const id = `ys-${crypto.randomUUID()}`;
  await env.DB!.prepare(`INSERT INTO youtube_sync_logs(id,sync_type,started_at,status) VALUES(?,?,?,'running')`)
    .bind(id, type, Date.now()).run();
  return id;
}

async function finishSyncLog(env: Env, id: string, counters: SyncCounters, failed = false) {
  const status = failed ? 'failed' : counters.errors.length ? 'partial' : 'success';
  await env.DB!.prepare(`UPDATE youtube_sync_logs SET completed_at=?,status=?,imported_count=?,updated_count=?,skipped_count=?,error_count=?,error_details=? WHERE id=?`)
    .bind(Date.now(), status, counters.importedCount, counters.updatedCount, counters.skippedCount,
      counters.errors.length, JSON.stringify(counters.errors.slice(0, 30)), id).run();
}

async function fetchVideoDetails(env: Env, ids: string[]): Promise<YouTubeMeta[]> {
  const output: YouTubeMeta[] = [];
  for (let offset = 0; offset < ids.length; offset += 50) {
    const batch = ids.slice(offset, offset + 50);
    const result = await youtubeGet<{ items?: YouTubeVideo[] }>(env, 'videos', {
      part: 'snippet,contentDetails,statistics,status', id: batch.join(','), maxResults: '50',
    });
    output.push(...(result.items || []).map(metadataFromVideo));
  }
  return output;
}

async function upsertYouTubeLecture(env: Env, meta: YouTubeMeta, source: 'manual' | 'youtube_sync'): Promise<'imported' | 'updated' | 'skipped'> {
  let existing = await env.DB!.prepare('SELECT id,payload FROM lectures WHERE youtube_video_id=? LIMIT 1')
    .bind(meta.id).first<{ id: string; payload: string }>();
  if (!existing) {
    const legacy = await env.DB!.prepare('SELECT id,payload FROM lectures WHERE youtube_video_id IS NULL').all<{ id: string; payload: string }>();
    existing = (legacy.results || []).find((row) => {
      const payload = JSON.parse(row.payload) as Record<string, unknown>;
      return validVideoId(String(payload.youtubeUrl || '')) === meta.id;
    }) || null;
    if (existing) {
      await env.DB!.prepare('UPDATE lectures SET youtube_video_id=? WHERE id=?').bind(meta.id, existing.id).run();
    }
  }
  const now = Date.now();
  if (existing) {
    const old = JSON.parse(existing.payload) as Record<string, unknown>;
    const externalMetadata = { ...(old.externalMetadata as Record<string, unknown> || {}), ...meta, lastSyncedAt: now };
    const merged = { ...old, youtubeVideoId: meta.id, youtubeChannelId: meta.channelId,
      youtubePublishedAt: meta.publishedAt, youtubeDuration: meta.duration,
      youtubeViewCount: meta.viewCount, externalMetadata };
    await env.DB!.prepare(`UPDATE lectures SET youtube_video_id=?,payload=? WHERE id=?`)
      .bind(meta.id, JSON.stringify(merged), existing.id).run();
    return 'updated';
  }
  const id = `lec-yt-${meta.id}`;
  const slug = `${slugify(meta.title) || 'video'}-${meta.id.slice(-6)}`;
  const record = {
    id, youtubeVideoId: meta.id, youtubeChannelId: meta.channelId,
    title: meta.title, description: meta.description, sheikh: '',
    youtubeUrl: `https://www.youtube.com/watch?v=${meta.id}`,
    thumbnailUrl: meta.thumbnailUrl, youtubePublishedAt: meta.publishedAt,
    youtubeDuration: meta.duration, youtubeViewCount: meta.viewCount,
    externalMetadata: { ...meta, lastSyncedAt: now },
    visibility: 'public', sourceType: source === 'manual' ? 'manual' : 'youtube_sync',
    createdAt: Date.parse(meta.publishedAt) || now, slug, shortSlug: `yt-${meta.id}`,
    categoryIds: [], views: 0, downloads: 0,
  };
  await env.DB!.prepare(`INSERT INTO lectures(id,title,slug,short_slug,created_at,views,downloads,audio_key,archive_url,payload,youtube_video_id,visibility)
    VALUES(?,?,?,?,?,0,0,NULL,NULL,?,?, 'public')`)
    .bind(id, record.title, slug, record.shortSlug, record.createdAt, JSON.stringify(record), meta.id).run();
  await env.DB!.prepare(`INSERT INTO short_links(slug,lecture_id,created_at) VALUES(?,?,?) ON CONFLICT(slug) DO NOTHING`)
    .bind(record.shortSlug, id, record.createdAt).run();
  return 'imported';
}

async function performYouTubeSync(env: Env, syncId: string, type: 'manual' | 'cron', stopAfter?: number) {
  const counters: SyncCounters = { importedCount: 0, updatedCount: 0, skippedCount: 0, errors: [] };
  try {
    const channel = await discoverYouTubeChannel(env);
    const ids: string[] = [];
    let pageToken = '';
    let pages = 0;
    do {
      const page = await youtubeGet<{ nextPageToken?: string; items?: Array<{ contentDetails?: { videoId?: string } }> }>(env, 'playlistItems', {
        part: 'contentDetails', playlistId: channel.uploadsPlaylistId, maxResults: '50', ...(pageToken ? { pageToken } : {}),
      });
      for (const item of page.items || []) if (item.contentDetails?.videoId) ids.push(item.contentDetails.videoId);
      pageToken = page.nextPageToken || '';
      pages++;
    } while (pageToken && pages < 20 && ids.length < (stopAfter || 1000));
    const selectedIds = ids.slice(0, stopAfter || 1000);
    const details = await fetchVideoDetails(env, selectedIds);
    for (const meta of details) {
      if (meta.privacyStatus === 'private' || meta.privacyStatus === 'unlisted' || meta.embeddable === false) {
        counters.skippedCount++;
        continue;
      }
      try {
        const result = await upsertYouTubeLecture(env, meta, 'youtube_sync');
        if (result === 'imported') counters.importedCount++;
        else if (result === 'updated') counters.updatedCount++;
        else counters.skippedCount++;
      } catch { counters.errors.push(`تعذرت معالجة فيديو ${meta.id}.`); }
    }
    if (details.length < selectedIds.length) counters.errors.push(`${selectedIds.length - details.length} فيديو غير متاح أو لم يُرجع تفاصيل.`);
    await finishSyncLog(env, syncId, counters);
    return { ...counters, channel: { id: channel.id, title: channel.title, uploadsPlaylistId: channel.uploadsPlaylistId } };
  } catch (cause) {
    counters.errors.push(youtubeErrorMessage(String(cause).replace(/^Error: youtube:/, '')));
    await finishSyncLog(env, syncId, counters, true);
    return { ...counters, channel: null };
  }
}

export async function runScheduledYouTubeSync(env: Env): Promise<void> {
  if (!env.DB || !env.YOUTUBE_API_KEY) return;
  const syncId = `ys-${crypto.randomUUID()}`;
  try {
    await env.DB.prepare(`INSERT INTO youtube_sync_logs(id,sync_type,started_at,status) VALUES(?,'cron',?,'running')`)
      .bind(syncId, Date.now()).run();
    await performYouTubeSync(env, syncId, 'cron', 1000);
  } catch (cause) {
    console.error('Unable to start YouTube scheduled sync:', cause instanceof Error ? cause.message : 'unknown');
    try {
      await env.DB.prepare(`UPDATE youtube_sync_logs SET completed_at=?,status='failed',error_count=1,error_details=? WHERE id=?`)
        .bind(Date.now(), JSON.stringify(['تعذر بدء المزامنة المجدولة.']), syncId).run();
    } catch { /* best effort logging only */ }
  }
}

async function youtubeRoutes(request: Request, env: Env, path: string, method: string): Promise<Response | null> {
  const url = new URL(request.url);
  if (path === '/youtube/status' && method === 'GET') {
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const { results = [] } = await env.DB!.prepare(`SELECT id,sync_type,started_at,completed_at,status,imported_count,updated_count,skipped_count,error_count,error_details
      FROM youtube_sync_logs ORDER BY started_at DESC LIMIT 20`).all<{
      id: string; sync_type: string; started_at: number; completed_at: number | null; status: string;
      imported_count: number; updated_count: number; skipped_count: number; error_count: number; error_details: string | null;
    }>();
    const lastCompleted = await env.DB!.prepare(`SELECT completed_at FROM youtube_sync_logs WHERE completed_at IS NOT NULL ORDER BY completed_at DESC LIMIT 1`)
      .first<{ completed_at: number }>();
    return json({ channelConfigured: Boolean(env.YOUTUBE_API_KEY && (env.YOUTUBE_CHANNEL_ID || env.YOUTUBE_CHANNEL_HANDLE)),
      lastSyncAt: lastCompleted?.completed_at || null,
      logs: results.map((row) => ({ id: row.id, syncType: row.sync_type, startedAt: row.started_at, completedAt: row.completed_at,
        status: row.status, importedCount: row.imported_count, updatedCount: row.updated_count, skippedCount: row.skipped_count,
        errorCount: row.error_count, errorDetails: row.error_details ? JSON.parse(row.error_details) : [] })) });
  }

  if (path === '/youtube/sync' && method === 'POST') {
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const active = await env.DB!.prepare("SELECT id FROM youtube_sync_logs WHERE status='running' LIMIT 1").first<{ id: string }>();
    if (active) return error('توجد مزامنة أخرى قيد التنفيذ.', 409);
    const id = await createSyncLog(env, 'manual');
    const result = await performYouTubeSync(env, id, 'manual', 1000);
    const lastSyncAt = Date.now();
    return json({ ok: result.errors.length === 0, ...result, lastSyncAt });
  }

  if (path === '/youtube/import' && method === 'POST') {
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const body = await readBody<{ url?: string }>(request);
    const videoId = validVideoId(String(body?.url || '').trim());
    if (!videoId) return error('أدخل رابط فيديو صحيحاً من YouTube.', 400);
    const id = await createSyncLog(env, 'import');
    const counters: SyncCounters = { importedCount: 0, updatedCount: 0, skippedCount: 0, errors: [] };
    try {
      const [meta] = await fetchVideoDetails(env, [videoId]);
      if (!meta) throw new Error('youtube:videoNotFound');
      if (meta.privacyStatus === 'private' || meta.privacyStatus === 'unlisted' || meta.embeddable === false) {
        throw new Error('youtube:videoNotFound');
      }
      const existing = await env.DB!.prepare('SELECT id,payload FROM lectures WHERE youtube_video_id=? LIMIT 1')
        .bind(videoId).first<{ id: string; payload: string }>();
      const preview = existing ? { ...(JSON.parse(existing.payload) as Record<string, unknown>), externalPreview: meta } : {
        youtubeVideoId: meta.id, youtubeChannelId: meta.channelId, title: meta.title, description: meta.description,
        sheikh: '', youtubeUrl: `https://www.youtube.com/watch?v=${meta.id}`, thumbnailUrl: meta.thumbnailUrl,
        youtubePublishedAt: meta.publishedAt, youtubeDuration: meta.duration, youtubeViewCount: meta.viewCount,
        visibility: 'public', sourceType: 'manual', externalPreview: meta,
      };
      const inserted = await upsertYouTubeLecture(env, meta, 'manual');
      counters.importedCount = inserted === 'imported' ? 1 : 0;
      counters.updatedCount = inserted === 'updated' ? 1 : 0;
      await finishSyncLog(env, id, counters);
      const lecture = await env.DB!.prepare('SELECT payload,views,downloads FROM lectures WHERE youtube_video_id=? LIMIT 1')
        .bind(videoId).first<{ payload: string; views: number; downloads: number }>();
      return json({ ok: true, imported: inserted === 'imported', message: inserted === 'imported' ? 'تم استيراد الفيديو.' : 'الفيديو موجود وتم تحديث بيانات المصدر.',
        preview, lecture: lecture ? parsePayload(lecture.payload, { views: lecture.views, downloads: lecture.downloads }) : preview });
    } catch (cause) {
      counters.errors.push(youtubeErrorMessage(String(cause).replace(/^Error: youtube:/, '')));
      await finishSyncLog(env, id, counters, true);
      return error(counters.errors[0], 400);
    }
  }
  return null;
}

type AuthUser = {
  email: string;
  username: string | null;
  role: 'super_admin' | 'admin';
  password_hash: string | null;
  password_salt: string | null;
  password_iterations: number | null;
  password_algorithm: string | null;
  must_change_password: number;
  firebase_allowed: number;
  created_at: number;
};

type SafeUser = {
  email: string;
  username: string | null;
  role: 'super_admin' | 'admin';
  mustChangePassword: boolean;
  createdAt: number;
};

const generalDefaults = {
  mosqueName: 'مسجد سيد المرسلين', logoUrl: '/logo.png',
  description: 'الموقع الرسمي لمسجد سيد المرسلين. نسعى لتقديم الخدمات الدينية والثقافية، وإقامة شعائر الصلوات الخمس والجمعة، ونشر تعاليم الإسلام السمحة.',
  contactPhone: '', residentImamName: '', contactEmail: '', whatsappLink: '',
  facebookLink: '', youtubeChannel: '', liveStreamUrl: '', tiktokLink: '',
};
const prayerDefaults = {
  calculationMethod: 'UmmAlQura', madhab: 'Shafi',
  manualOffsets: { Fajr: 0, Shuruq: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
  manualTimes: { Fajr: '04:15', Shuruq: '05:45', Dhuhr: '12:30', Asr: '16:00', Maghrib: '19:15', Isha: '20:45' },
  useManualTimes: false, latitude: 30.0444, longitude: 31.2357,
};

function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  const output = new Headers(headers);
  output.set('Content-Type', 'application/json; charset=utf-8');
  output.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: output });
}

function error(message: string, status: number): Response {
  return json({ ok: false, error: message }, status);
}

async function readBody<T>(request: Request): Promise<T | null> {
  try { return await request.json() as T; } catch { return null; }
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return new Uint8Array();
  return Uint8Array.from(value.match(/.{2}/g) || [], (part) => parseInt(part, 16));
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function sha256Hex(value: string): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

async function hmac(key: CryptoKey, value: string): Promise<ArrayBuffer> {
  return crypto.subtle.sign('HMAC', key, encoder.encode(value));
}

async function presignR2Put(env: Env, key: string, contentType: string): Promise<string> {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new Error('R2 S3 credentials are not configured');
  }
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const path = `/${env.R2_BUCKET_NAME}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const scope = `${date}/${region}/${service}/aws4_request`;
  const credential = `${env.R2_ACCESS_KEY_ID}/${scope}`;
  const query = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': credential,
    'X-Amz-Date': amzDate, 'X-Amz-Expires': String(R2_PRESIGNED_URL_TTL_SECONDS), 'X-Amz-SignedHeaders': 'content-type;host',
  });
  // SigV4 sorts by the encoded key and value; sorting URLSearchParams entries
  // before encoding can produce a different canonical query string.
  const canonicalQuery = [...query.entries()]
    .map(([keyName, value]) => [encodeURIComponent(keyName), encodeURIComponent(value)] as const)
    .sort(([keyA, valueA], [keyB, valueB]) => keyA.localeCompare(keyB) || valueA.localeCompare(valueB))
    .map(([keyName, value]) => `${keyName}=${value}`).join('&');
  const canonicalHeaders = `content-type:${contentType.trim()}\nhost:${host}\n`;
  const canonical = `PUT\n${path}\n${canonicalQuery}\n${canonicalHeaders}\ncontent-type;host\nUNSIGNED-PAYLOAD`;
  const digest = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(canonical))));
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${digest}`;
  const importKey = (secret: string) => crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  let signingKey = await importKey(`AWS4${env.R2_SECRET_ACCESS_KEY}`);
  signingKey = await crypto.subtle.importKey('raw', await hmac(signingKey, date), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  signingKey = await crypto.subtle.importKey('raw', await hmac(signingKey, region), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  signingKey = await crypto.subtle.importKey('raw', await hmac(signingKey, service), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  signingKey = await crypto.subtle.importKey('raw', await hmac(signingKey, 'aws4_request'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = bytesToHex(new Uint8Array(await hmac(signingKey, stringToSign)));
  return `https://${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function derivePasswordHash(password: string, saltHex: string, iterations: number): Promise<string> {
  if (!Number.isInteger(iterations) || iterations < MAX_PBKDF2_ITERATIONS_PER_CALL ||
      iterations > PASSWORD_ITERATIONS || iterations % MAX_PBKDF2_ITERATIONS_PER_CALL !== 0) {
    throw new Error('عدد تكرارات اشتقاق كلمة المرور غير صالح.');
  }
  const salt = hexToBytes(saltHex).buffer as ArrayBuffer;
  let material = encoder.encode(password);
  for (let step = 0; step < iterations / MAX_PBKDF2_ITERATIONS_PER_CALL; step++) {
    const key = await crypto.subtle.importKey('raw', material.buffer as ArrayBuffer, 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: MAX_PBKDF2_ITERATIONS_PER_CALL, hash: 'SHA-256' }, key, 256);
    material = new Uint8Array(bits);
  }
  return bytesToHex(material);
}

export async function makePasswordRecord(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordSalt = bytesToHex(salt);
  return {
    password_hash: await derivePasswordHash(password, passwordSalt, PASSWORD_ITERATIONS),
    password_salt: passwordSalt,
    password_iterations: PASSWORD_ITERATIONS,
    password_algorithm: PASSWORD_ALGORITHM,
  };
}

async function verifyPassword(user: AuthUser, password: string): Promise<boolean> {
  const iterations = user.password_iterations || 0;
  const algorithmSupported = user.password_algorithm === PASSWORD_ALGORITHM ||
    (user.password_algorithm === 'pbkdf2-sha256' && iterations === MAX_PBKDF2_ITERATIONS_PER_CALL);
  if (!user.password_hash || !user.password_salt || !algorithmSupported ||
      iterations < MAX_PBKDF2_ITERATIONS_PER_CALL || iterations > PASSWORD_ITERATIONS ||
      iterations % MAX_PBKDF2_ITERATIONS_PER_CALL !== 0) {
    await derivePasswordHash(password, '00000000000000000000000000000000', MAX_PBKDF2_ITERATIONS_PER_CALL);
    return false;
  }
  const candidate = await derivePasswordHash(password, user.password_salt, iterations);
  if (candidate.length !== user.password_hash.length) return false;
  let difference = 0;
  for (let i = 0; i < candidate.length; i++) difference |= candidate.charCodeAt(i) ^ user.password_hash.charCodeAt(i);
  return difference === 0;
}

function safeUser(user: AuthUser): SafeUser {
  return {
    email: user.email,
    username: user.username,
    role: user.role,
    mustChangePassword: Boolean(user.must_change_password),
    createdAt: user.created_at,
  };
}

function cookieValue(request: Request): string | null {
  const raw = request.headers.get('Cookie') || '';
  for (const item of raw.split(';')) {
    const [name, ...rest] = item.trim().split('=');
    if (name === SESSION_COOKIE) return rest.join('=') || null;
  }
  return null;
}

function sessionCookie(value: string, maxAge = SESSION_TTL_SECONDS): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function currentUser(request: Request, env: Env): Promise<AuthUser | null> {
  if (!env.DB) return null;
  const token = cookieValue(request);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  return await env.DB.prepare(
    `SELECT u.email,u.username,u.role,u.password_hash,u.password_salt,u.password_iterations,
      u.password_algorithm,u.must_change_password,u.firebase_allowed,u.created_at
     FROM auth_sessions s JOIN auth_users u ON u.email=s.email
     WHERE s.token_hash=? AND s.expires_at>? LIMIT 1`
  ).bind(tokenHash, now).first<AuthUser>();
}

async function issueSession(email: string, env: Env): Promise<{ token: string; cookie: string }> {
  if (!env.DB) throw new Error('D1 غير متاح.');
  const token = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + SESSION_TTL_SECONDS;
  await env.DB.prepare('INSERT INTO auth_sessions(token_hash,email,expires_at,created_at) VALUES(?,?,?,?)')
    .bind(await sha256Hex(token), email, expiresAt, now).run();
  return { token, cookie: sessionCookie(token) };
}

async function requireUser(request: Request, env: Env): Promise<AuthUser | Response> {
  const user = await currentUser(request, env);
  if (!user) return error('سجّل الدخول بحساب مشرف من D1 أولاً.', 401);
  if (user.must_change_password) return error('غيّر كلمة المرور المؤقتة أولاً.', 403);
  return user;
}

async function requireSuperAdmin(request: Request, env: Env): Promise<AuthUser | Response> {
  const user = await requireUser(request, env);
  if (user instanceof Response) return user;
  return user.role === 'super_admin' ? user : error('هذه العملية تتطلب صلاحية المشرف العام.', 403);
}

function isResponse(value: AuthUser | Response): value is Response {
  return value instanceof Response;
}

async function validateFirebaseToken(token: string, env: Env) {
  if (!env.FIREBASE_WEB_API_KEY) return null;
  try {
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }),
    });
    if (!response.ok) return null;
    const result = await response.json() as { users?: Array<{ localId?: string; email?: string; emailVerified?: boolean; displayName?: string; photoUrl?: string }> };
    const found = result.users?.[0];
    return found?.localId && found.email && found.emailVerified
      ? { uid: found.localId, email: found.email.toLowerCase(), displayName: found.displayName || '', photoUrl: found.photoUrl || '' }
      : null;
  } catch { return null; }
}

function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function finiteNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function parsePayload<T>(payload: string, extra: Record<string, unknown> = {}): T {
  return { ...(JSON.parse(payload) as Record<string, unknown>), ...extra } as T;
}

async function saveSetting(env: Env, id: string, payload: unknown) {
  const now = Date.now();
  await env.DB!.prepare(`INSERT INTO settings(id,payload,updated_at) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`)
    .bind(id, JSON.stringify(payload), now).run();
}

async function readSetting(env: Env, id: string, fallback: unknown) {
  const row = await env.DB!.prepare('SELECT payload FROM settings WHERE id=?').bind(id).first<{ payload: string }>();
  return row ? JSON.parse(row.payload) : fallback;
}

async function listLectures(env: Env) {
  const { results = [] } = await env.DB!.prepare('SELECT payload,views,downloads FROM lectures ORDER BY created_at DESC').all<{ payload: string; views: number; downloads: number }>();
  return results.map((row) => parsePayload(row.payload, { views: row.views, downloads: row.downloads }));
}

function recordCreatedAt(record: Record<string, unknown>) {
  return finiteNumber(record.createdAt, Date.now());
}

async function writeLecture(env: Env, id: string, record: Record<string, unknown>) {
  const createdAt = recordCreatedAt(record);
  await env.DB!.prepare(`INSERT INTO lectures(id,title,slug,short_slug,created_at,views,downloads,audio_key,archive_url,payload)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,slug=excluded.slug,
      short_slug=excluded.short_slug,created_at=excluded.created_at,views=excluded.views,downloads=excluded.downloads,
      audio_key=excluded.audio_key,archive_url=excluded.archive_url,payload=excluded.payload`)
    .bind(id, String(record.title || ''), record.slug || null, record.shortSlug || null, createdAt,
      finiteNumber(record.views), finiteNumber(record.downloads), record.audioKey || null,
      record.archiveUrl || null, JSON.stringify({ ...record, id })).run();
  if (record.shortSlug) {
    await env.DB!.prepare(`INSERT INTO short_links(slug,lecture_id,created_at) VALUES(?,?,?)
      ON CONFLICT(slug) DO UPDATE SET lecture_id=excluded.lecture_id,created_at=excluded.created_at`)
      .bind(record.shortSlug, id, createdAt).run();
  }
}

async function writeCategory(env: Env, id: string, record: Record<string, unknown>) {
  await env.DB!.prepare(`INSERT INTO categories(id,name,slug,sort_order,created_at,payload) VALUES(?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,slug=excluded.slug,sort_order=excluded.sort_order,
      created_at=excluded.created_at,payload=excluded.payload`)
    .bind(id, String(record.name || ''), String(record.slug || ''), finiteNumber(record.sortOrder, 999),
      recordCreatedAt(record), JSON.stringify({ ...record, id })).run();
}

async function writeAnnouncement(env: Env, id: string, record: Record<string, unknown>) {
  await env.DB!.prepare(`INSERT INTO announcements(id,title,created_at,is_active,payload) VALUES(?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title,created_at=excluded.created_at,
      is_active=excluded.is_active,payload=excluded.payload`)
    .bind(id, String(record.title || ''), recordCreatedAt(record), record.isActive === false ? 0 : 1,
      JSON.stringify({ ...record, id })).run();
}

export async function handleD1Api(request: Request, env: Env): Promise<Response> {
  if (!env.DB) return error('قاعدة D1 غير مربوطة بالـWorker.', 503);
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/d1\/?/, '/');
  const method = request.method.toUpperCase();

  const youtubeResponse = await youtubeRoutes(request, env, path, method);
  if (youtubeResponse) return youtubeResponse;

  if (path === '/auth/me' && method === 'GET') {
    const user = await currentUser(request, env);
    return user ? json({ ok: true, user: safeUser(user) }) : error('لا توجد جلسة دخول.', 401);
  }

  if (path === '/auth/login' && method === 'POST') {
    const body = await readBody<{ login?: string; email?: string; password?: string }>(request);
    const login = String(body?.login || body?.email || '').trim().toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!login || !password) return error('أدخل البريد أو اسم المستخدم وكلمة المرور.', 400);
    const now = Math.floor(Date.now() / 1000);
    const attemptId = await sha256Hex(`${login}|${request.headers.get('CF-Connecting-IP') || 'unknown'}`);
    const previousAttempts = await env.DB.prepare('SELECT attempts,reset_at FROM auth_attempts WHERE id=?').bind(attemptId).first<{ attempts: number; reset_at: number }>();
    if (previousAttempts && previousAttempts.reset_at > now && previousAttempts.attempts >= 8) {
      return error('محاولات كثيرة. انتظر 15 دقيقة ثم حاول مرة أخرى.', 429);
    }
    const user = await env.DB.prepare(`SELECT email,username,role,password_hash,password_salt,password_iterations,
      password_algorithm,must_change_password,firebase_allowed,created_at FROM auth_users
      WHERE lower(email)=? OR lower(username)=? LIMIT 1`).bind(login, login).first<AuthUser>();
    const valid = user ? await verifyPassword(user, password) : await derivePasswordHash(password, '00000000000000000000000000000000', PASSWORD_ITERATIONS).then(() => false);
    if (!user || !valid) {
      await env.DB.prepare(`INSERT INTO auth_attempts(id,attempts,reset_at) VALUES(?,1,?)
        ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN auth_attempts.reset_at<=? THEN 1 ELSE auth_attempts.attempts+1 END,
        reset_at=CASE WHEN auth_attempts.reset_at<=? THEN excluded.reset_at ELSE auth_attempts.reset_at END`)
        .bind(attemptId, now + 900, now, now).run();
      return error('بيانات الدخول غير صحيحة.', 401);
    }
    await env.DB.prepare('DELETE FROM auth_attempts WHERE id=?').bind(attemptId).run();
    const session = await issueSession(user.email, env);
    return json({ ok: true, user: safeUser(user) }, 200, { 'Set-Cookie': session.cookie });
  }

  if (path === '/auth/logout' && method === 'POST') {
    const token = cookieValue(request);
    if (token) await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash=?').bind(await sha256Hex(token)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  }

  if (path === '/auth/firebase' && method === 'POST') {
    const body = await readBody<{ idToken?: string }>(request);
    const identity = body?.idToken ? await validateFirebaseToken(body.idToken, env) : null;
    if (!identity) return error('تعذر التحقق من حساب Firebase.', 401);
    const user = await env.DB.prepare(`SELECT email,username,role,password_hash,password_salt,password_iterations,
      password_algorithm,must_change_password,firebase_allowed,created_at FROM auth_users WHERE lower(email)=? LIMIT 1`)
      .bind(identity.email).first<AuthUser>();
    if (user) {
      if (!user.firebase_allowed) return error('تسجيل Google غير مفعّل لهذا الحساب. استخدم كلمة مرور D1 أو تواصل مع الإدارة.', 403);
      const session = await issueSession(user.email, env);
      return json({ ok: true, user: safeUser(user) }, 200, { 'Set-Cookie': session.cookie });
    }

    const prior = await env.DB.prepare('SELECT email,status,requested_at FROM admin_applications WHERE lower(email)=? LIMIT 1')
      .bind(identity.email).first<{ email: string; status: 'pending' | 'approved'; requested_at: number }>();
    if (prior?.status === 'approved') return error('تمت الموافقة على الطلب لكن الحساب غير جاهز. تواصل مع المشرف العام.', 409);
    const now = Date.now();
    await env.DB.prepare(`INSERT INTO admin_applications(email,firebase_uid,display_name,photo_url,status,requested_at)
      VALUES(?,?,?,?,'pending',?) ON CONFLICT(email) DO UPDATE SET
      display_name=excluded.display_name,photo_url=excluded.photo_url`)
      .bind(identity.email, identity.uid, identity.displayName, identity.photoUrl, now).run();
    const application = await env.DB.prepare('SELECT email,display_name,photo_url,status,requested_at FROM admin_applications WHERE lower(email)=?')
      .bind(identity.email).first<{ email: string; display_name: string | null; photo_url: string | null; status: 'pending' | 'approved'; requested_at: number }>();
    return json({ ok: true, application: application && {
      email: application.email, displayName: application.display_name || '', photoUrl: application.photo_url || '',
      status: application.status, requestedAt: application.requested_at,
    } });
  }

  if (path === '/auth/password' && method === 'PUT') {
    const user = await currentUser(request, env);
    if (!user) return error('سجّل الدخول بحساب مشرف من D1 أولاً.', 401);
    const body = await readBody<{ password?: string }>(request);
    const password = typeof body?.password === 'string' ? body.password : '';
    if (password.length < 12) return error('استخدم كلمة مرور من 12 خانة على الأقل.', 400);
    const record = await makePasswordRecord(password);
    await env.DB.prepare(`UPDATE auth_users SET password_hash=?,password_salt=?,password_iterations=?,
      password_algorithm=?,must_change_password=0,updated_at=? WHERE email=?`)
      .bind(record.password_hash, record.password_salt, record.password_iterations, record.password_algorithm, Date.now(), user.email).run();
    const activeToken = cookieValue(request);
    if (activeToken) {
      await env.DB.prepare('DELETE FROM auth_sessions WHERE email=? AND token_hash<>?')
        .bind(user.email, await sha256Hex(activeToken)).run();
    }
    return json({ ok: true });
  }

  if (path === '/data/settings/general' || path === '/data/settings/prayer') {
    const key = path.endsWith('general') ? 'general' : 'prayer';
    if (method === 'GET') return json(await readSetting(env, key, key === 'general' ? generalDefaults : prayerDefaults));
    if (method !== 'PUT') return error('الطريقة غير مدعومة.', 405);
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const body = await readBody<Record<string, unknown>>(request);
    if (!body || typeof body !== 'object') return error('البيانات غير صالحة.', 400);
    await saveSetting(env, key, body);
    return json({ ok: true });
  }

  if (path === '/data/announcements') {
    if (method === 'GET') {
      const activeOnly = url.searchParams.get('active') === 'true';
      const query = activeOnly
        ? 'SELECT payload FROM announcements WHERE is_active=1 ORDER BY created_at DESC'
        : 'SELECT payload FROM announcements ORDER BY created_at DESC';
      const { results = [] } = await env.DB.prepare(query).all<{ payload: string }>();
      return json(results.map((row) => JSON.parse(row.payload)));
    }
    if (method !== 'POST') return error('الطريقة غير مدعومة.', 405);
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const body = await readBody<Record<string, unknown>>(request);
    if (!body?.title) return error('عنوان الإعلان مطلوب.', 400);
    const id = `ann-${crypto.randomUUID()}`;
    await writeAnnouncement(env, id, { ...body, id, createdAt: finiteNumber(body.createdAt, Date.now()) });
    return json({ ok: true, id }, 201);
  }

  const announcementMatch = path.match(/^\/data\/announcements\/([^/]+)$/);
  if (announcementMatch) {
    const id = decodeURIComponent(announcementMatch[1]);
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM announcements WHERE id=?').bind(id).run();
      return json({ ok: true });
    }
    if (method === 'PUT') {
      const current = await env.DB.prepare('SELECT payload FROM announcements WHERE id=?').bind(id).first<{ payload: string }>();
      if (!current) return error('الإعلان غير موجود.', 404);
      const updates = await readBody<Record<string, unknown>>(request);
      if (!updates) return error('البيانات غير صالحة.', 400);
      await writeAnnouncement(env, id, { ...JSON.parse(current.payload), ...updates, id });
      return json({ ok: true });
    }
  }

  if (path === '/data/lectures') {
    if (method === 'GET') {
      const includeHidden = url.searchParams.get('includeHidden') === 'true';
      const { results = [] } = await env.DB.prepare(`SELECT payload,views,downloads FROM lectures
        ${includeHidden ? '' : "WHERE visibility IS NULL OR visibility!='hidden'"} ORDER BY created_at DESC`)
        .all<{ payload: string; views: number; downloads: number }>();
      return json(results.map((row) => parsePayload(row.payload, { views: row.views, downloads: row.downloads })));
    }
    if (method !== 'POST') return error('الطريقة غير مدعومة.', 405);
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const body = await readBody<Record<string, unknown>>(request);
    if (!body?.title) return error('عنوان المادة مطلوب.', 400);
    const id = `lec-${crypto.randomUUID()}`;
    const record = { ...body, id, createdAt: finiteNumber(body.createdAt, Date.now()), views: 0, downloads: 0 };
    await writeLecture(env, id, record);
    return json({ ok: true, id }, 201);
  }

  if (path === '/data/lectures/duplicate' && method === 'POST') {
    const body = await readBody<{ youtubeUrl?: string; excludeId?: string }>(request);
    const target = String(body?.youtubeUrl || '').trim().toLowerCase();
    if (!target) return json({ duplicate: false });
    const lectures = await listLectures(env) as Array<Record<string, unknown>>;
    return json({ duplicate: lectures.some((item) => item.id !== body?.excludeId && String(item.youtubeUrl || '').trim().toLowerCase() === target) });
  }

  if (path.startsWith('/data/lectures/') && path !== '/data/lectures/duplicate') {
    const identifier = decodeURIComponent(path.slice('/data/lectures/'.length));
    const [lectureId, action] = identifier.split('/');
    if (action === 'views' || action === 'downloads') {
      if (method !== 'POST') return error('الطريقة غير مدعومة.', 405);
      const column = action === 'views' ? 'views' : 'downloads';
      await env.DB.prepare(`UPDATE lectures SET ${column}=${column}+1 WHERE id=?`).bind(lectureId).run();
      return json({ ok: true });
    }
    const row = await env.DB.prepare(`SELECT payload,views,downloads FROM lectures WHERE id=? OR slug=? OR short_slug=? LIMIT 1`)
      .bind(identifier, identifier, identifier).first<{ payload: string; views: number; downloads: number }>();
    if (method === 'GET') {
      if (!row) return error('المادة غير موجودة.', 404);
      const lecture = parsePayload<Record<string, unknown>>(row.payload, { views: row.views, downloads: row.downloads });
      if (lecture.visibility === 'hidden' && !await currentUser(request, env)) return error('المادة غير موجودة.', 404);
      return json(lecture);
    }
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM short_links WHERE lecture_id=?').bind(row ? parsePayload<{ id: string }>(row.payload).id : identifier).run();
      await env.DB.prepare('DELETE FROM lectures WHERE id=?').bind(row ? parsePayload<{ id: string }>(row.payload).id : identifier).run();
      return json({ ok: true });
    }
    if (method === 'PUT') {
      if (!row) return error('المادة غير موجودة.', 404);
      const updates = await readBody<Record<string, unknown>>(request);
      if (!updates) return error('البيانات غير صالحة.', 400);
      const old = parsePayload<Record<string, unknown>>(row.payload, { views: row.views, downloads: row.downloads });
      const merged = { ...old, ...updates, id: old.id, views: row.views, downloads: row.downloads };
      await writeLecture(env, String(old.id), merged);
      return json({ ok: true });
    }
  }

  if (path === '/data/categories') {
    if (method === 'GET') {
      const { results = [] } = await env.DB.prepare('SELECT payload FROM categories ORDER BY sort_order ASC,created_at ASC').all<{ payload: string }>();
      return json(results.map((row) => JSON.parse(row.payload)));
    }
    if (method !== 'POST') return error('الطريقة غير مدعومة.', 405);
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const body = await readBody<Record<string, unknown>>(request);
    if (!body?.name || !body.slug) return error('اسم ورابط التصنيف مطلوبان.', 400);
    const id = `cat-${crypto.randomUUID()}`;
    await writeCategory(env, id, { ...body, id, createdAt: finiteNumber(body.createdAt, Date.now()) });
    return json({ ok: true, id }, 201);
  }

  const categoryMatch = path.match(/^\/data\/categories\/([^/]+)$/);
  if (categoryMatch) {
    const id = decodeURIComponent(categoryMatch[1]);
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    if (method === 'DELETE') {
      const linked = await env.DB.prepare("SELECT COUNT(*) AS count FROM lectures l, json_each(l.payload, '$.categoryIds') j WHERE j.value=?").bind(id).first<{ count: number }>().catch(() => null);
      if (linked?.count) return error('التصنيف مرتبط بمواد موجودة.', 409);
      await env.DB.prepare('DELETE FROM categories WHERE id=?').bind(id).run();
      return json({ ok: true });
    }
    if (method === 'PUT') {
      const current = await env.DB.prepare('SELECT payload FROM categories WHERE id=?').bind(id).first<{ payload: string }>();
      if (!current) return error('التصنيف غير موجود.', 404);
      const updates = await readBody<Record<string, unknown>>(request);
      if (!updates) return error('البيانات غير صالحة.', 400);
      await writeCategory(env, id, { ...JSON.parse(current.payload), ...updates, id });
      return json({ ok: true });
    }
  }

  if (path === '/data/admins' && method === 'GET') {
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const { results = [] } = await env.DB.prepare('SELECT email,username,role,must_change_password,created_at FROM auth_users ORDER BY created_at ASC').all<{
      email: string; username: string | null; role: 'super_admin' | 'admin'; must_change_password: number; created_at: number;
    }>();
    return json(results.map((row) => ({ id: row.email, email: row.email, username: row.username, role: row.role, mustChangePassword: Boolean(row.must_change_password), createdAt: row.created_at })));
  }

  if (path === '/data/admins' && method === 'POST') {
    const user = await requireSuperAdmin(request, env);
    if (isResponse(user)) return user;
    const body = await readBody<{ email?: string; username?: string; role?: 'super_admin' | 'admin'; password?: string; firebaseAllowed?: boolean }>(request);
    const email = normalizeEmail(body?.email);
    const username = String(body?.username || email.split('@')[0]).trim().toLowerCase();
    const password = body?.password || '';
    const role = body?.role === 'super_admin' ? 'super_admin' : 'admin';
    if (!email.includes('@') || username.length < 3 || password.length < 12) return error('أدخل بريدًا صحيحًا واسم مستخدم وكلمة مرور من 12 خانة على الأقل.', 400);
    const record = await makePasswordRecord(password);
    try {
      await env.DB.prepare(`INSERT INTO auth_users(email,username,role,password_hash,password_salt,password_iterations,password_algorithm,must_change_password,firebase_allowed,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(email, username, role, record.password_hash, record.password_salt, record.password_iterations,
          record.password_algorithm, 1, body?.firebaseAllowed === false ? 0 : 1, Date.now(), Date.now()).run();
      await env.DB.prepare(`INSERT INTO admins(id,email,role,created_at,payload) VALUES(?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET email=excluded.email,role=excluded.role,payload=excluded.payload`)
        .bind(email, email, role, Date.now(), JSON.stringify({ id: email, email, role, createdAt: Date.now() })).run();
      return json({ ok: true }, 201);
    } catch { return error('البريد أو اسم المستخدم مسجل مسبقًا.', 409); }
  }

  if (path === '/data/admin-applications' && method === 'GET') {
    const user = await requireSuperAdmin(request, env);
    if (isResponse(user)) return user;
    const { results = [] } = await env.DB.prepare(`SELECT email,display_name,photo_url,requested_at
      FROM admin_applications WHERE status='pending' ORDER BY requested_at ASC`).all<{
      email: string; display_name: string | null; photo_url: string | null; requested_at: number;
    }>();
    return json(results.map((row) => ({ email: row.email, displayName: row.display_name || '', photoUrl: row.photo_url || '', requestedAt: row.requested_at })));
  }

  const applicationMatch = path.match(/^\/data\/admin-applications\/([^/]+)\/approve$/);
  if (applicationMatch && method === 'POST') {
    const user = await requireSuperAdmin(request, env);
    if (isResponse(user)) return user;
    const email = normalizeEmail(decodeURIComponent(applicationMatch[1]));
    const application = await env.DB.prepare(`SELECT email,firebase_uid,display_name,photo_url,status
      FROM admin_applications WHERE lower(email)=? LIMIT 1`).bind(email).first<{
      email: string; firebase_uid: string; display_name: string | null; photo_url: string | null; status: 'pending' | 'approved';
    }>();
    if (!application || application.status !== 'pending') return error('طلب الإشراف غير موجود أو سبق التعامل معه.', 404);

    const baseUsername = application.email.split('@')[0].toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40) || 'admin';
    let username = baseUsername;
    let suffix = 1;
    while (await env.DB.prepare('SELECT 1 AS found FROM auth_users WHERE lower(username)=? LIMIT 1').bind(username).first()) {
      const tail = String(suffix++);
      username = `${baseUsername.slice(0, 40 - tail.length - 1)}-${tail}`;
    }
    const now = Date.now();
    const batch = (env.DB as D1Database & {
      batch: (statements: ReturnType<D1Database['prepare']>[]) => Promise<unknown>;
    }).batch.bind(env.DB);
    await batch([
      env.DB.prepare(`INSERT INTO auth_users(email,username,role,password_hash,password_salt,password_iterations,password_algorithm,must_change_password,firebase_allowed,created_at,updated_at)
        VALUES(?,?, 'admin',NULL,NULL,NULL,NULL,0,1,?,?)`).bind(application.email, username, now, now),
      env.DB.prepare(`INSERT INTO admins(id,email,role,created_at,payload) VALUES(?,?,'admin',?,?)
        ON CONFLICT(id) DO UPDATE SET email=excluded.email,role='admin',created_at=excluded.created_at,payload=excluded.payload`)
        .bind(application.email, application.email, now, JSON.stringify({ id: application.email, email: application.email, username, role: 'admin', createdAt: now })),
      env.DB.prepare(`UPDATE admin_applications SET status='approved',reviewed_at=?,reviewed_by=? WHERE lower(email)=? AND status='pending'`)
        .bind(now, user.email, application.email),
    ]);
    return json({ ok: true, email: application.email, username });
  }

  const adminMatch = path.match(/^\/data\/admins\/([^/]+)(?:\/(password|role))?$/);
  if (adminMatch) {
    const email = normalizeEmail(decodeURIComponent(adminMatch[1]));
    const action = adminMatch[2];
    if (action === 'password' && method === 'PUT') {
      const user = await requireUser(request, env);
      if (isResponse(user)) return user;
      if (user.role !== 'super_admin' && user.email !== email) return error('لا تملك صلاحية تغيير كلمة مرور هذا الحساب.', 403);
      const body = await readBody<{ password?: string }>(request);
      const password = body?.password || '';
      if (password.length < 12) return error('استخدم كلمة مرور من 12 خانة على الأقل.', 400);
      const record = await makePasswordRecord(password);
      await env.DB.prepare(`UPDATE auth_users SET password_hash=?,password_salt=?,password_iterations=?,password_algorithm=?,must_change_password=?,updated_at=? WHERE email=?`)
        .bind(record.password_hash, record.password_salt, record.password_iterations, record.password_algorithm,
          user.email === email ? 0 : 1, Date.now(), email).run();
      return json({ ok: true });
    }
    if (action === 'role' && method === 'PUT') {
      const user = await requireSuperAdmin(request, env);
      if (isResponse(user)) return user;
      const body = await readBody<{ role?: string }>(request);
      const role = body?.role === 'super_admin' ? 'super_admin' : 'admin';
      if (email === user.email && role !== 'super_admin') return error('لا يمكن سحب صلاحية المشرف العام من الحساب الحالي.', 400);
      await env.DB.prepare('UPDATE auth_users SET role=?,updated_at=? WHERE email=?').bind(role, Date.now(), email).run();
      await env.DB.prepare('UPDATE admins SET role=?,payload=json_set(payload,\'$.role\',?) WHERE id=?').bind(role, role, email).run();
      return json({ ok: true });
    }
    if (!action && method === 'DELETE') {
      const user = await requireSuperAdmin(request, env);
      if (isResponse(user)) return user;
      if (user.email === email) return error('لا يمكنك حذف حسابك الحالي.', 400);
      const target = await env.DB.prepare('SELECT role FROM auth_users WHERE email=?').bind(email).first<{ role: string }>();
      if (target?.role === 'super_admin') {
        const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM auth_users WHERE role='super_admin'").first<{ count: number }>();
        if ((count?.count || 0) <= 1) return error('لا يمكن حذف آخر مشرف عام.', 409);
      }
      await env.DB.prepare('DELETE FROM auth_users WHERE email=?').bind(email).run();
      await env.DB.prepare('DELETE FROM admins WHERE id=?').bind(email).run();
      return json({ ok: true });
    }
  }

  if (path === '/media/upload-url' && method === 'POST') {
    const user = await requireUser(request, env);
    if (isResponse(user)) return user;
    const body = await readBody<{ filename?: string; contentType?: string; size?: number }>(request);
    if (!body) return error('بيانات الطلب غير صالحة.', 400);
    const originalFilename = String(body.filename || '').trim().split(/[\\/]/).pop() || '';
    const contentType = String(body.contentType || '').split(';')[0].trim().toLowerCase();
    const size = Number(body.size);
    const extension = /\.([a-z0-9]+)$/i.exec(originalFilename)?.[1]?.toLowerCase();
    const isAudio = !!extension && AUDIO_CONTENT_TYPES[extension] === contentType;
    const isImage = !!extension && IMAGE_CONTENT_TYPES[extension] === contentType;
    if (!isAudio && !isImage) {
      return error('نوع الملف غير مدعوم. يسمح برفع الملفات الصوتية المدعومة وصور JPG وPNG وWebP.', 415);
    }
    const maxSize = isImage ? 10 * 1024 * 1024 : 100 * 1024 * 1024;
    if (!Number.isFinite(size) || size <= 0 || size > maxSize) {
      return error(isImage ? 'يجب ألا يتجاوز حجم الصورة 10 ميغابايت.' : 'حجم الملف يجب ألا يتجاوز 100 ميغابايت.', 413);
    }
    const key = `media/${isImage ? 'images' : 'audio'}/${crypto.randomUUID()}.${extension}`;
    try {
      const uploadUrl = await presignR2Put(env, key, contentType);
      const publicUrl = env.R2_PUBLIC_BASE_URL
        ? `${env.R2_PUBLIC_BASE_URL.replace(/\/$/, '')}/${key}`
        : `${url.origin}/media/${key}`;
      return json({ ok: true, key, uploadUrl, publicUrl, expiresIn: R2_PRESIGNED_URL_TTL_SECONDS });
    } catch (cause) {
      console.error('D1-authorized R2 presign failed', String(cause));
      return error('تعذر تجهيز رفع الملف إلى التخزين السحابي.', 503);
    }
  }

  return error('المسار غير موجود.', 404);
}
