import type { Admin, Announcement, Category, GeneralSettings, Lecture, PrayerSettings } from '../types';

function requestUrl(path: string): string {
  const normalized = path.replace(/^\/+/, '');
  if (typeof window !== 'undefined') return `/api/d1/${normalized}`;
  const worker = process.env.NEXT_PUBLIC_MEDIA_WORKER_URL?.replace(/\/+$/, '');
  if (!worker) throw new Error('واجهة قاعدة D1 غير مهيأة. أضف رابط الـWorker في إعدادات النشر.');
  return `${worker}/d1/${normalized}`;
}

async function d1Request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(requestUrl(path), {
    ...init,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
  });
  const body = await response.json().catch(() => ({})) as { error?: string } & T;
  if (!response.ok) throw new Error(body.error || `فشل الاتصال بقاعدة D1 (${response.status}).`);
  return body;
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });
const put = (body: unknown): RequestInit => ({ method: 'PUT', body: JSON.stringify(body) });

export const isFirebaseConfigured = (): boolean => Boolean(process.env.NEXT_PUBLIC_FIREBASE_API_KEY && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID);

export const getYouTubeId = (url: string): string => {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.length === 11 && /^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const match = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=|shorts\/)([^#\&\?]*).*/i.exec(trimmed);
  return match && match[2].length === 11 ? match[2] : '';
};
export const getYouTubeThumbnail = (url: string): string => {
  const id = getYouTubeId(url);
  return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : '';
};

const latin: Record<string, string> = {
  'ا':'a','أ':'a','إ':'a','آ':'a','ء':'a','ب':'b','ت':'t','ث':'th','ج':'j','ح':'h','خ':'kh','د':'d','ذ':'dh','ر':'r','ز':'z','س':'s','ش':'sh','ص':'s','ض':'d','ط':'t','ظ':'z','ع':'a','غ':'gh','ف':'f','ق':'q','ك':'k','ل':'l','م':'m','ن':'n','ه':'h','و':'w','ي':'y','ئ':'a','ؤ':'w','ة':'h','ى':'a',' ':'-','_':'-',
};
export const generateSlug = (text: string): string => text.trim().toLowerCase().split('').map((ch) => latin[ch] || ch).join('')
  .replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
export const generateShortSlug = (): string => crypto.randomUUID().replaceAll('-', '').slice(0, 6).toLowerCase();

export const getGeneralSettings = (): Promise<GeneralSettings> => d1Request('data/settings/general');
export const saveGeneralSettings = async (value: GeneralSettings): Promise<void> => { await d1Request('data/settings/general', put(value)); };
export const getPrayerSettings = (): Promise<PrayerSettings> => d1Request('data/settings/prayer');
export const savePrayerSettings = async (value: PrayerSettings): Promise<void> => { await d1Request('data/settings/prayer', put(value)); };
export const getAnnouncements = (active = false): Promise<Announcement[]> => d1Request(`data/announcements${active ? '?active=true' : ''}`);
export const addAnnouncement = async (value: Omit<Announcement, 'id'>): Promise<string> => (await d1Request<{ id: string }>('data/announcements', post(value))).id;
export const updateAnnouncement = async (id: string, value: Partial<Announcement>): Promise<void> => { await d1Request(`data/announcements/${encodeURIComponent(id)}`, put(value)); };
export const deleteAnnouncement = async (id: string): Promise<void> => { await d1Request(`data/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' }); };

export const getLectures = (includeHidden = false): Promise<Lecture[]> =>
  d1Request(`data/lectures${includeHidden ? '?includeHidden=true' : ''}`);
export interface YouTubeSyncSummary {
  ok: boolean;
  channel?: { id: string; title: string; uploadsPlaylistId: string };
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  errors: string[];
  lastSyncAt?: number;
}
export const syncYouTubeChannel = (): Promise<YouTubeSyncSummary> =>
  d1Request('youtube/sync', post({}));
export const importYouTubeVideo = (url: string): Promise<{
  ok: boolean; imported: boolean; lecture: Lecture; preview: Lecture; message?: string;
}> => d1Request('youtube/import', post({ url }));
export const getYouTubeSyncStatus = (): Promise<{
  channelConfigured: boolean; lastSyncAt: number | null;
  logs: Array<{ id: string; syncType: string; startedAt: number; completedAt: number | null;
    status: string; importedCount: number; updatedCount: number; skippedCount: number;
    errorCount: number; errorDetails: string[] }>;
}> => d1Request('youtube/status');
export const setLectureVisibility = async (id: string, visibility: 'public' | 'hidden'): Promise<void> => {
  await d1Request(`data/lectures/${encodeURIComponent(id)}`, put({ visibility }));
};
export const getLectureBySlugOrId = async (id: string): Promise<Lecture | null> => {
  try { return await d1Request(`data/lectures/${encodeURIComponent(id)}`); }
  catch (e) { if (e instanceof Error && e.message.includes('(404)')) return null; throw e; }
};
export const isLectureDuplicate = async (url: string, excludeId?: string): Promise<boolean> => {
  const id = getYouTubeId(url).toLowerCase();
  if (!id) return false;
  return (await getLectures()).some((lecture) => lecture.id !== excludeId && getYouTubeId(lecture.youtubeUrl).toLowerCase() === id);
};
export const addLecture = async (value: Omit<Lecture, 'id'>): Promise<string> => {
  if (await isLectureDuplicate(value.youtubeUrl)) throw new Error('هذه المحاضرة موجودة مسبقًا');
  const slug = value.slug || generateSlug(value.title);
  const generated = generateSlug(value.title);
  const shortSlug = value.shortSlug || (generated.length >= 3 && generated.length <= 20 ? generated : generateShortSlug());
  return (await d1Request<{ id: string }>('data/lectures', post({ ...value, slug, shortSlug, thumbnailUrl: value.thumbnailUrl || getYouTubeThumbnail(value.youtubeUrl) }))).id;
};
export const updateLecture = async (id: string, value: Partial<Lecture>): Promise<void> => {
  if (value.youtubeUrl && await isLectureDuplicate(value.youtubeUrl, id)) throw new Error('هذه المحاضرة موجودة مسبقًا');
  const updates = { ...value };
  if (value.youtubeUrl && !value.thumbnailUrl) updates.thumbnailUrl = getYouTubeThumbnail(value.youtubeUrl);
  if (value.title && !value.slug) updates.slug = generateSlug(value.title);
  if (value.title && !value.shortSlug) {
    const slug = generateSlug(value.title);
    updates.shortSlug = slug.length >= 3 && slug.length <= 20 ? slug : generateShortSlug();
  }
  await d1Request(`data/lectures/${encodeURIComponent(id)}`, put(updates));
};
export const deleteLecture = async (id: string): Promise<void> => { await d1Request(`data/lectures/${encodeURIComponent(id)}`, { method: 'DELETE' }); };
export const incrementLectureViews = async (id: string): Promise<void> => { await d1Request(`data/lectures/${encodeURIComponent(id)}/views`, { method: 'POST' }); };
export const incrementLectureDownloads = async (id: string): Promise<void> => { await d1Request(`data/lectures/${encodeURIComponent(id)}/downloads`, { method: 'POST' }); };

export const getCategories = (): Promise<Category[]> => d1Request('data/categories');
export const addCategory = async (value: Omit<Category, 'id'>): Promise<string> => (await d1Request<{ id: string }>('data/categories', post({ ...value, slug: value.slug || generateSlug(value.name) }))).id;
export const updateCategory = async (id: string, value: Partial<Category>): Promise<void> => {
  const updates = { ...value };
  if (value.name && !value.slug) updates.slug = generateSlug(value.name);
  await d1Request(`data/categories/${encodeURIComponent(id)}`, put(updates));
};
export const deleteCategory = async (id: string): Promise<void> => { await d1Request(`data/categories/${encodeURIComponent(id)}`, { method: 'DELETE' }); };

export const getAdmins = (): Promise<Admin[]> => d1Request('data/admins');
export const checkAdminEmail = async (email: string): Promise<Admin | null> => (await getAdmins()).find((row) => row.email.toLowerCase() === email.trim().toLowerCase()) || null;
export const addAdmin = async (email: string, role: 'super_admin' | 'admin', password: string, username?: string): Promise<void> => {
  await d1Request('data/admins', post({ email, role, password, username }));
};
export const updateAdminPassword = async (email: string, password: string): Promise<void> => { await d1Request(`data/admins/${encodeURIComponent(email)}/password`, put({ password })); };
export const deleteAdmin = async (email: string): Promise<void> => { await d1Request(`data/admins/${encodeURIComponent(email)}`, { method: 'DELETE' }); };

export type D1AuthUser = Admin & { username?: string | null; mustChangePassword?: boolean };
export interface AdminApplication {
  email: string;
  displayName: string;
  photoUrl: string;
  requestedAt: number;
}
export type D1FirebaseLoginResult =
  | { user: D1AuthUser }
  | { application: AdminApplication & { status: 'pending' | 'approved' } };
export const d1Login = (login: string, password: string) => d1Request<{ user: D1AuthUser }>('auth/login', post({ login, password }));
export const d1Session = () => d1Request<{ user: D1AuthUser }>('auth/me');
export const d1Logout = async (): Promise<void> => { await d1Request('auth/logout', { method: 'POST' }); };
export const d1FirebaseLogin = (idToken: string) => d1Request<D1FirebaseLoginResult>('auth/firebase', post({ idToken }));
export const getAdminApplications = (): Promise<AdminApplication[]> => d1Request('data/admin-applications');
export const approveAdminApplication = async (email: string): Promise<void> => {
  await d1Request(`data/admin-applications/${encodeURIComponent(email)}/approve`, post({}));
};
export const changeMyD1Password = async (password: string): Promise<void> => { await d1Request('auth/password', put({ password })); };
