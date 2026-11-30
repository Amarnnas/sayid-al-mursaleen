import { getFileExtension } from './archiveUpload';

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const UPLOAD_URL_TTL_MS = 60 * 60 * 1000;
const MIME_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  oga: 'audio/ogg', opus: 'audio/opus', aac: 'audio/aac', flac: 'audio/flac',
};
const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};

export interface R2UploadResult { key: string; url: string; }

function describeR2Response(status: number, body: string): string {
  const code = /<Code>([^<]+)<\/Code>/i.exec(body)?.[1];
  const message = /<Message>([^<]+)<\/Message>/i.exec(body)?.[1];
  if (code === 'SignatureDoesNotMatch' || code === 'AccessDenied') {
    return 'رفض التخزين رابط الرفع. تحقق من إعدادات صلاحيات R2 ثم أعد المحاولة.';
  }
  if (code === 'RequestTimeTooSkewed' || code === 'ExpiredToken') {
    return 'انتهت صلاحية رابط الرفع. أعد المحاولة.';
  }
  if (status === 403) return `رفض التخزين صلاحية الرفع${code ? ` (${code})` : ''}${message ? `: ${message}` : ''}.`;
  if (status === 413) return 'الملف أكبر من الحد المسموح به للتخزين.';
  if (status >= 500) return `خدمة التخزين لم تقبل الملف (رمز ${status}). أعد المحاولة بعد قليل.`;
  return `رفضت خدمة التخزين الملف (رمز ${status}).`;
}

async function uploadToR2(
  file: File,
  contentType: string,
  maxBytes: number,
  sizeError: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<R2UploadResult> {
  if (file.size <= 0 || file.size > maxBytes) throw new Error(sizeError);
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
    xhr.timeout = UPLOAD_URL_TTL_MS;
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.min(99, Math.round(event.loaded / event.total * 100)));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error(describeR2Response(xhr.status, xhr.responseText || '')));
      }
    };
    xhr.onerror = () => reject(new Error('لم يكتمل تأكيد R2 للرفع. قد يكون رابط الرفع انتهت صلاحيته أو رفض R2 الطلب، وقد يخفي CORS تفاصيل الرفض. جرّب مجددًا؛ وإذا تكرر افحص طلب PUT في Network لمعرفة رمز الاستجابة.'));
    xhr.ontimeout = () => reject(new Error('تجاوز الرفع ساعة. أعد المحاولة مع اتصال أكثر استقرارًا.'));
    xhr.onabort = () => reject(new DOMException('تم إلغاء الرفع.', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
  const publicUrl = result.publicUrl || (process.env.NEXT_PUBLIC_R2_MEDIA_BASE_URL
    ? `${process.env.NEXT_PUBLIC_R2_MEDIA_BASE_URL.replace(/\/$/, '')}/${result.key}`
    : '');
  if (!publicUrl) throw new Error('لم يرجع Worker رابط تشغيل الملف.');
  return { key: result.key, url: publicUrl };
}

export async function uploadAudioToR2(file: File, onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<R2UploadResult> {
  const extension = getFileExtension(file.name);
  const contentType = MIME_BY_EXTENSION[extension];
  if (!contentType || (file.type && !file.type.startsWith('audio/'))) throw new Error('امتداد الملف الصوتي غير مدعوم.');
  return uploadToR2(file, contentType, MAX_AUDIO_BYTES, 'حجم الملف يجب ألا يتجاوز 100 ميغابايت.', onProgress, signal);
}

export async function uploadAnnouncementImageToR2(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<R2UploadResult> {
  const extension = getFileExtension(file.name);
  const contentType = IMAGE_MIME_BY_EXTENSION[extension];
  if (!contentType || (file.type && file.type !== contentType)) {
    throw new Error('نوع الصورة غير مدعوم. المسموح: JPG وPNG وWebP.');
  }
  return uploadToR2(file, contentType, MAX_IMAGE_BYTES, 'يجب ألا يتجاوز حجم الصورة 10 ميغابايت.', onProgress);
}
