// File and display helpers for legacy archive.org audio links. New uploads use R2.
export const ARCHIVE_AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav', 'ogg', 'oga', 'opus', 'aac', 'flac'];
export const ARCHIVE_VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'mkv'];
export const ARCHIVE_ALLOWED_EXTENSIONS = [...ARCHIVE_AUDIO_EXTENSIONS, ...ARCHIVE_VIDEO_EXTENSIONS];

export function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

export function isAllowedMediaFileName(name: string): boolean {
  return ARCHIVE_ALLOWED_EXTENSIONS.includes(getFileExtension(name));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 بايت';
  const units = ['بايت', 'كيلوبايت', 'ميغابايت', 'غيغابايت'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
