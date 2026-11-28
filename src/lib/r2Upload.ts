import { getFileExtension } from './archiveUpload';

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const MIME_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  oga: 'audio/ogg', opus: 'audio/opus', aac: 'audio/aac', flac: 'audio/flac',
};

export interface R2UploadResult { key: string; url: string; }

export async function uploadAudioToR2(file: File, onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<R2UploadResult> {
  const extension = getFileExtension(file.name);
  const contentType = MIME_BY_EXTENSION[extension];
  if (!contentType || (file.type && !file.type.startsWith('audio/'))) throw new Error('امتداد الملف الصوتي غير مدعوم.');
  if (file.size <= 0 || file.size > MAX_AUDIO_BYTES) throw new Error('حجم الملف يجب ألا يتجاوز 100 ميغابايت.');
  const response = await fetch('/api/d1/media/upload-url', {
    method: 'POST', signal,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, contentType, size: file.size }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok || !result.uploadUrl || !result.key) throw new Error(result.error || 'تعذر تجهيز رفع الملف.');
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', result.uploadUrl);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.round(event.loaded / event.total * 100)); };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('تعذر حفظ الملف في R2.'));
    xhr.onerror = () => reject(new Error('انقطع الاتصال أثناء رفع الملف.'));
    xhr.onabort = () => reject(new DOMException('تم إلغاء الرفع.', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
  const publicUrl = process.env.NEXT_PUBLIC_R2_MEDIA_BASE_URL
    ? `${process.env.NEXT_PUBLIC_R2_MEDIA_BASE_URL.replace(/\/$/, '')}/${result.key}`
    : result.publicUrl;
  if (!publicUrl) throw new Error('لم يرجع Worker رابط تشغيل الملف.');
  return { key: result.key, url: publicUrl };
}
