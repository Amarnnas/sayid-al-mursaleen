'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  getGeneralSettings, 
  saveGeneralSettings,
  getPrayerSettings,
  savePrayerSettings,
  getAnnouncements,
  addAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  getLectures,
  addLecture,
  updateLecture,
  deleteLecture,
  getYouTubeId,
  getYouTubeThumbnail,
  getAdmins,
  addAdmin,
  deleteAdmin,
  updateAdminPassword,
  d1Login,
  d1Session,
  d1Logout,
  d1FirebaseLogin,
  getAdminApplications,
  approveAdminApplication,
  type AdminApplication,
  changeMyD1Password,
  isFirebaseConfigured,
  getCategories,
  addCategory,
  updateCategory,
  deleteCategory,
  generateSlug,
  syncYouTubeChannel,
  importYouTubeVideo,
  getYouTubeSyncStatus,
  setLectureVisibility,
  type YouTubeSyncSummary
} from '../../lib/d1/db';
import { GeneralSettings, PrayerSettings, Announcement, Lecture, Admin, Category } from '../../lib/types';
import {
  formatBytes,
  getFileExtension
} from '../../lib/archiveUpload';
import { auth } from '../../lib/firebase/config';
import { uploadAnnouncementImageToR2, uploadAudioToR2 } from '../../lib/r2Upload';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import Toast from '../../components/Toast';
import AccessibilityWidget from '../../components/AccessibilityWidget';
import ThemeToggle from '../../components/ThemeToggle';
import { 
  Settings, 
  Clock, 
  Megaphone, 
  BookOpen, 
  LogOut, 
  Plus, 
  Trash2, 
  ToggleLeft, 
  ToggleRight, 
  Save, 
  Lock, 
  Globe,
  AlertCircle,
  CheckCircle2,
  Compass,
  Users,
  UserPlus,
  Loader2,
  ShieldCheck,
  Timer,
  Tags,
  Pencil,
  X,
  Key,
  Music,
  UserCheck,
  Upload,
  RefreshCw
  ,Eye,
  EyeOff
} from 'lucide-react';
import Link from 'next/link';

// Custom inline SVG icon to avoid Lucide React version compatibility issues
const YoutubeIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
    className={props.className}
    style={props.style}
  >
    <path d="M23.498 6.163a3.003 3.003 0 0 0-2.11-2.11C19.517 3.545 12 3.545 12 3.545s-7.516 0-9.387.507a3.003 3.003 0 0 0-2.11 2.11C0 8.033 0 12 0 12s0 3.967.502 5.837a3.003 3.003 0 0 0 2.11 2.11c1.871.507 9.387.507 9.387.507s7.517 0 9.387-.507a3.003 3.003 0 0 0 2.11-2.11C24 15.967 24 12 24 12s0-3.967-.502-5.837zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
  </svg>
);

// Login timeout duration in milliseconds
const LOGIN_TIMEOUT_MS = 10_000;

// Helper to wrap a promise with a timeout
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, errorMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(errorMessage));
    }, timeoutMs);
    
    promise.then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export default function AdminDashboard() {
  // --- Auth State ---
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false); // separate state for login button
  const [passwordChangeRequired, setPasswordChangeRequired] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  // --- Active Tab ---
  const [activeTab, setActiveTab] = useState<'general' | 'prayer' | 'announcements' | 'lectures' | 'admins' | 'categories' | 'applications'>('general');
  const [pendingApplication, setPendingApplication] = useState<AdminApplication | null>(null);
  const [adminApplications, setAdminApplications] = useState<AdminApplication[]>([]);
  const [approvingEmail, setApprovingEmail] = useState<string | null>(null);

  // --- Settings States ---
  const [general, setGeneral] = useState<GeneralSettings | null>(null);
  const [prayer, setPrayer] = useState<PrayerSettings | null>(null);
  const defaultSheikhName = general?.residentImamName?.trim() || 'خطيب المسجد';
  
  // --- Lists States ---
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [lectures, setLectures] = useState<Lecture[]>([]);
  const [youtubeVideoUrl, setYoutubeVideoUrl] = useState('');
  const [youtubeBusy, setYoutubeBusy] = useState(false);
  const [youtubeSyncStatus, setYoutubeSyncStatus] = useState<Awaited<ReturnType<typeof getYouTubeSyncStatus>> | null>(null);
  const [youtubeSyncResult, setYoutubeSyncResult] = useState<YouTubeSyncSummary | null>(null);
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  
  // --- Form Insertion States ---
  const [newAnn, setNewAnn] = useState({ title: '', content: '', imageUrl: '' });
  const [announcementImageFile, setAnnouncementImageFile] = useState<File | null>(null);
  const [announcementImageUploading, setAnnouncementImageUploading] = useState(false);
  const [announcementImageProgress, setAnnouncementImageProgress] = useState(0);
  const announcementImageInputRef = useRef<HTMLInputElement>(null);
  const [newLec, setNewLec] = useState({
    title: '',
    sheikh: defaultSheikhName,
    youtubeUrl: '',
    archiveUrl: '',
    description: '',
    thumbnailUrl: '',
    mp3Url: '',
    slug: '',
    shortSlug: '',
    categoryIds: [] as string[]
  });
  const [newCategory, setNewCategory] = useState({ name: '', slug: '', sortOrder: 999 });
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminUsername, setNewAdminUsername] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'super_admin' | 'admin'>('admin');
  const [newAdminPassword, setNewAdminPassword] = useState('');

  // --- Editing states ---
  const [editingLectureId, setEditingLectureId] = useState<string | null>(null);
  const previousDefaultSheikhName = useRef(defaultSheikhName);

  // --- R2 audio upload states ---
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editingCategoryName, setEditingCategoryName] = useState('');
  const [editingCategorySlug, setEditingCategorySlug] = useState('');
  const [editingCategorySortOrder, setEditingCategorySortOrder] = useState(999);
  const [editingAdminEmail, setEditingAdminEmail] = useState<string | null>(null);
  const [editingAdminPassword, setEditingAdminPassword] = useState('');

  // --- Own Password Change Modal States ---
  const [isChangingPasswordModalOpen, setIsChangingPasswordModalOpen] = useState(false);
  const [myNewPassword, setMyNewPassword] = useState('');
  const [myConfirmPassword, setMyConfirmPassword] = useState('');
  const [myPasswordError, setMyPasswordError] = useState('');
  const [myPasswordSuccess, setMyPasswordSuccess] = useState('');
  const [isSavingMyPassword, setIsSavingMyPassword] = useState(false);


  // --- Notification Banner States ---
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // --- Fetching & Real-time Action States ---
  const [loading, setLoading] = useState(false);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [showActivationConfirm, setShowActivationConfirm] = useState(false);
  const [currentAdminEmail, setCurrentAdminEmail] = useState('');
  const [currentAdminRole, setCurrentAdminRole] = useState<'super_admin' | 'admin'>('admin');



  // D1 decides admin access. A persisted Google identity is exchanged again so pending
  // applicants return to their waiting screen after closing and reopening the browser.
  useEffect(() => {
    let active = true;
    const applyUser = (user: { email: string; role: 'super_admin' | 'admin'; mustChangePassword?: boolean }) => {
      setPendingApplication(null);
      setIsLoggedIn(true);
      setCurrentAdminEmail(user.email);
      setCurrentAdminRole(user.role);
      if (user.mustChangePassword) {
        setPasswordChangeRequired(true);
        setIsChangingPasswordModalOpen(true);
      }
    };
    const restore = async () => {
      try {
        const { user } = await d1Session();
        if (active) applyUser(user);
      } catch {
        if (!active) return;
        setIsLoggedIn(false);
        setCurrentAdminEmail('');
        setCurrentAdminRole('admin');
        const firebaseUser = await new Promise<import('firebase/auth').User | null>((resolve) => {
          let unsubscribe: (() => void) | undefined;
          unsubscribe = onAuthStateChanged(auth, (user) => { unsubscribe?.(); resolve(user); });
        });
        if (!active || !firebaseUser) return;
        try {
          const result = await d1FirebaseLogin(await firebaseUser.getIdToken());
          if (!active) return;
          if ('application' in result) setPendingApplication(result.application);
          else applyUser(result.user);
        } catch (error) {
          console.error('Could not restore Google admin application:', error);
        }
      } finally {
        if (active) setAuthChecking(false);
      }
    };
    void restore();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const previousDefault = previousDefaultSheikhName.current;
    previousDefaultSheikhName.current = defaultSheikhName;
    if (editingLectureId) return;
    setNewLec(prev => (
      !prev.sheikh || prev.sheikh === previousDefault || prev.sheikh === 'خطيب المسجد'
        ? { ...prev, sheikh: defaultSheikhName }
        : prev
    ));
  }, [defaultSheikhName, editingLectureId]);

  // Fetch DB data on logged in
  useEffect(() => {
    if (!isLoggedIn) return;

    const fetchAllData = async () => {
      setLoading(true);
      
      // Fetch general settings (has internal mock fallback)
      try {
        const genData = await getGeneralSettings();
        setGeneral(genData);
      } catch (e) {
        console.error("Failed fetching general settings:", e);
        setErrorMsg("حدث خطأ أثناء تحميل الإعدادات العامة.");
      }

      // Fetch prayer settings (has internal mock fallback)
      try {
        const prayData = await getPrayerSettings();
        setPrayer(prayData);
      } catch (e) {
        console.error("Failed fetching prayer settings:", e);
        setErrorMsg("حدث خطأ أثناء تحميل مواقيت الصلاة.");
      }

      // Fetch announcements
      try {
        const annData = await getAnnouncements(false);
        setAnnouncements(annData || []);
      } catch (e) {
        console.error("Failed fetching announcements:", e);
      }

      // Fetch lectures
      try {
        const lecData = await getLectures(true);
        setLectures(lecData || []);
      } catch (e) {
        console.error("Failed fetching lectures:", e);
      }
      try { setYoutubeSyncStatus(await getYouTubeSyncStatus()); } catch { /* available after the Worker deployment */ }

      // Fetch admins
      try {
        const admData = await getAdmins();
        setAdmins(admData || []);
      } catch (e) {
        console.error("Failed fetching admins:", e);
      }

      // Fetch categories
      try {
        const catData = await getCategories();
        setCategories(catData || []);
      } catch (e) {
        console.error("Failed fetching categories:", e);
      }

      setLoading(false);
    };

    fetchAllData();
  }, [isLoggedIn]);

  // Alert dismiss timeout
  useEffect(() => {
    if (successMsg || errorMsg) {
      const timer = setTimeout(() => {
        setSuccessMsg('');
        setErrorMsg('');
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [successMsg, errorMsg]);

  const applyD1User = (user: { email: string; role: 'super_admin' | 'admin'; mustChangePassword?: boolean }) => {
    setIsLoggedIn(true);
    setCurrentAdminEmail(user.email);
    setCurrentAdminRole(user.role);
    if (user.mustChangePassword) {
      setPasswordChangeRequired(true);
      setIsChangingPasswordModalOpen(true);
    }
  };

  // Primary sign-in uses the D1 account and password hash.
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setShowActivationConfirm(false);
    if (!username.trim() || !password) return setLoginError('أدخل البريد الإلكتروني أو اسم المستخدم وكلمة المرور.');
    setIsLoggingIn(true);
    try {
      const { user } = await withTimeout(d1Login(username.trim(), password), LOGIN_TIMEOUT_MS,
        'انتهت مهلة التحقق من بيانات الدخول في D1.');
      applyD1User(user);
      setSuccessMsg('تم تسجيل الدخول بنجاح.');
    } catch (e: any) {
      console.error(e);
      setLoginError(e.message || 'تعذر تسجيل الدخول إلى قاعدة D1.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleLogin = async () => {
    setLoginError('');
    if (!isFirebaseConfigured()) return setLoginError('تسجيل Firebase الاختياري غير مهيأ.');
    setIsLoggingIn(true);
    try {
      const provider = new GoogleAuthProvider();
      // Do not time out the popup: the user may take longer than a few seconds
      // to choose an account or complete Google's consent flow.
      const result = await signInWithPopup(auth, provider);
      
      const d1Result = await d1FirebaseLogin(await result.user.getIdToken());
      if ('application' in d1Result) {
        setPendingApplication(d1Result.application);
        setLoginError('');
        return;
      }
      applyD1User(d1Result.user);
      setSuccessMsg('تم تسجيل الدخول بنجاح عبر Google.');
    } catch (e: any) {
      console.error(e);
      if (e.code === 'auth/popup-closed-by-user') {
        setLoginError('تم إلغاء تسجيل الدخول.');
      } else if (e.code === 'auth/unauthorized-domain') {
        setLoginError('⚠️ نطاق التشغيل الحالي غير مصرح به في مشروع Firebase الخاص بك. للحل: يرجى الانتقال إلى Firebase Console -> Authentication -> Settings -> Authorized domains وإضافة النطاق الحالي (مثال: localhost أو عنوان IP الخاص بك).');
      } else {
        setLoginError(e.message || 'حدث خطأ أثناء تسجيل الدخول عبر Google.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleRefreshApplication = async () => {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) {
      await handleGoogleLogin();
      return;
    }
    setIsLoggingIn(true);
    setLoginError('');
    try {
      const result = await d1FirebaseLogin(await firebaseUser.getIdToken(true));
      if ('application' in result) {
        setPendingApplication(result.application);
        return;
      }
      applyD1User(result.user);
      setSuccessMsg('تمت الموافقة على طلبك، يمكنك الآن الدخول.');
    } catch (error: any) {
      setLoginError(error.message || 'تعذر تحديث حالة الطلب.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const refreshAdminApplications = async () => {
    try { setAdminApplications(await getAdminApplications()); }
    catch (error) { console.error('Failed loading admin applications:', error); }
  };

  const handleYouTubeSync = async () => {
    setYoutubeBusy(true);
    setYoutubeSyncResult(null);
    try {
      const result = await syncYouTubeChannel();
      setYoutubeSyncResult(result);
      setLectures(await getLectures(true));
      setYoutubeSyncStatus(await getYouTubeSyncStatus());
      if (result.ok) setSuccessMsg(`اكتملت المزامنة: ${result.importedCount} جديد، ${result.updatedCount} محدّث، ${result.skippedCount} متجاوز.`);
      else setErrorMsg(result.errors.join(' '));
    } catch (error) { setErrorMsg(error instanceof Error ? error.message : 'تعذرت مزامنة قناة YouTube.'); }
    finally { setYoutubeBusy(false); }
  };

  const handleYouTubeImport = async () => {
    setYoutubeBusy(true);
    try {
      const result = await importYouTubeVideo(youtubeVideoUrl);
      setLectures(await getLectures(true));
      setYoutubeSyncStatus(await getYouTubeSyncStatus());
      setYoutubeVideoUrl('');
      setSuccessMsg(result.message || 'تم استيراد الفيديو.');
    } catch (error) { setErrorMsg(error instanceof Error ? error.message : 'تعذر استيراد الفيديو.'); }
    finally { setYoutubeBusy(false); }
  };

  const handleLectureVisibility = async (lecture: Lecture) => {
    const visibility = lecture.visibility === 'hidden' ? 'public' : 'hidden';
    try {
      await setLectureVisibility(lecture.id, visibility);
      setLectures((current) => current.map((item) => item.id === lecture.id ? { ...item, visibility } : item));
      setSuccessMsg(visibility === 'hidden' ? 'تم إخفاء الفيديو من الموقع.' : 'تم إظهار الفيديو في الموقع.');
    } catch (error) { setErrorMsg(error instanceof Error ? error.message : 'تعذر تحديث ظهور الفيديو.'); }
  };

  const handleApproveApplication = async (email: string) => {
    setApprovingEmail(email);
    try {
      await approveAdminApplication(email);
      setAdminApplications((applications) => applications.filter((application) => application.email !== email));
      setSuccessMsg(`تمت الموافقة على طلب ${email}.`);
      await getAdmins().then(setAdmins);
    } catch (error: any) {
      setErrorMsg(error.message || 'تعذرت الموافقة على الطلب.');
    } finally { setApprovingEmail(null); }
  };

  useEffect(() => {
    if (isLoggedIn && currentAdminRole === 'super_admin') void refreshAdminApplications();
  }, [isLoggedIn, currentAdminRole]);

  // Handle Sign Out
  const handleLogout = async () => {
    try {
      await d1Logout();
      if (auth.currentUser) await signOut(auth);
    } catch (e) {
      console.error("D1 logout failed:", e);
    }
    setIsLoggedIn(false);
    setPasswordChangeRequired(false);
    setCurrentAdminEmail('');
    setCurrentAdminRole('admin');
    setGeneral(null);
    setPrayer(null);
  };

  // Add new admin
  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminEmail || newAdminPassword.length < 12) {
      setErrorMsg("أدخل البريد وكلمة مرور قوية من 12 خانة على الأقل.");
      return;
    }
    setLoading(true);
    try {
      await addAdmin(newAdminEmail.trim(), newAdminRole, newAdminPassword, newAdminUsername.trim() || undefined);
      setSuccessMsg("تم إضافة المشرف الجديد بنجاح!");
      setNewAdminEmail('');
      setNewAdminUsername('');
      setNewAdminPassword('');
      // Reload admins
      const updated = await getAdmins();
      setAdmins(updated);
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e.message || "حدث خطأ أثناء إضافة المشرف.");
    } finally {
      setLoading(false);
    }
  };

  // Save modified admin password
  const handleSaveAdminPassword = async (email: string) => {
    const trimmedPass = editingAdminPassword;
    if (trimmedPass.length < 12) {
      setErrorMsg("كلمة المرور يجب أن تكون من 12 خانة على الأقل.");
      return;
    }
    setLoading(true);
    try {
      await updateAdminPassword(email, trimmedPass);
      setSuccessMsg("تم تعديل كلمة مرور المشرف بنجاح!");
      setEditingAdminEmail(null);
      setEditingAdminPassword('');
      // Reload admins
      const updated = await getAdmins();
      setAdmins(updated);
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e.message || "حدث خطأ أثناء تعديل كلمة المرور.");
    } finally {
      setLoading(false);
    }
  };

  // Save logged-in admin's own password
  const handleSaveMyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMyPasswordError('');
    setMyPasswordSuccess('');

    const newPass = myNewPassword;
    const confPass = myConfirmPassword;

    if (!newPass) {
      setMyPasswordError("يرجى إدخال كلمة المرور الجديدة.");
      return;
    }
    if (newPass.length < 12) {
      setMyPasswordError("يجب أن تكون كلمة المرور الجديدة من 12 خانة على الأقل.");
      return;
    }
    if (newPass !== confPass) {
      setMyPasswordError("كلمتا المرور غير متطابقتين.");
      return;
    }

    setIsSavingMyPassword(true);
    try {
      await changeMyD1Password(newPass);
      setPasswordChangeRequired(false);
      setMyPasswordSuccess("تم تغيير كلمة المرور الخاصة بك بنجاح!");
      setMyNewPassword('');
      setMyConfirmPassword('');
      // Reload admins to sync view
      const updated = await getAdmins();
      setAdmins(updated);
      
      // Auto close modal after 2 seconds
      setTimeout(() => {
        setIsChangingPasswordModalOpen(false);
        setMyPasswordSuccess('');
      }, 2000);
    } catch (err: any) {
      console.error(err);
      setMyPasswordError(err.message || "حدث خطأ أثناء تعديل كلمة المرور الخاصة بك.");
    } finally {
      setIsSavingMyPassword(false);
    }
  };


  // Delete admin
  const handleDeleteAdmin = async (email: string) => {
    const cleanEmail = (email || '').trim().toLowerCase();
    const activeEmail = (currentAdminEmail || '').trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMsg("البريد الإلكتروني غير صالح.");
      return;
    }
    if (cleanEmail === activeEmail) {
      setErrorMsg("لا يمكنك حذف حسابك النشط الذي تسجل به الدخول حالياً.");
      return;
    }
    if (!window.confirm(`هل أنت متأكد من حذف المشرف (${cleanEmail}) نهائياً؟`)) return;
    setLoading(true);
    try {
      await deleteAdmin(cleanEmail);
      setSuccessMsg("تم حذف المشرف بنجاح.");
      // Reload admins
      const updated = await getAdmins();
      setAdmins(updated);
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e.message || "فشل حذف المشرف.");
    } finally {
      setLoading(false);
    }
  };

  // Save general settings
  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!general) return;
    try {
      await saveGeneralSettings(general);
      setSuccessMsg("تم حفظ الإعدادات العامة للمسجد بنجاح!");
    } catch (e) {
      console.error(e);
      setErrorMsg("فشل حفظ الإعدادات، يرجى المحاولة مرة أخرى.");
    }
  };

  // Save prayer settings
  const handleSavePrayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prayer) return;
    try {
      await savePrayerSettings(prayer);
      setSuccessMsg("تم حفظ إعدادات مواقيت الصلاة والموقع بنجاح!");
    } catch (e) {
      console.error(e);
      setErrorMsg("فشل حفظ التعديلات.");
    }
  };

  // Add announcement
  const handleAddAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAnn.title || !newAnn.content) {
      setErrorMsg("يرجى ملء العنوان ونص الإعلان.");
      return;
    }
    if (announcementImageUploading) return;
    setAnnouncementImageUploading(true);
    setAnnouncementImageProgress(0);
    try {
      let imageUrl = newAnn.imageUrl;
      if (announcementImageFile) {
        const upload = await uploadAnnouncementImageToR2(announcementImageFile, setAnnouncementImageProgress);
        imageUrl = upload.url;
        setNewAnn(prev => ({ ...prev, imageUrl }));
        setAnnouncementImageFile(null);
        if (announcementImageInputRef.current) announcementImageInputRef.current.value = '';
      }
      await addAnnouncement({
        title: newAnn.title,
        content: newAnn.content,
        imageUrl: imageUrl || "",
        createdAt: Date.now(),
        isActive: true
      });
      setSuccessMsg("تم نشر الإعلان الجديد بنجاح!");
      setNewAnn({ title: '', content: '', imageUrl: '' });
      setAnnouncementImageFile(null);
      if (announcementImageInputRef.current) announcementImageInputRef.current.value = '';
      // Reload announcements list
      const updated = await getAnnouncements(false);
      setAnnouncements(updated);
    } catch (e) {
      console.error(e);
      setErrorMsg(e instanceof Error ? e.message : "فشل إضافة الإعلان. يرجى المحاولة مرة أخرى.");
    } finally {
      setAnnouncementImageUploading(false);
      setAnnouncementImageProgress(0);
    }
  };

  const handleClearAnnouncementImage = () => {
    setAnnouncementImageFile(null);
    setNewAnn(prev => ({ ...prev, imageUrl: '' }));
    setAnnouncementImageProgress(0);
    if (announcementImageInputRef.current) announcementImageInputRef.current.value = '';
  };

  // Toggle announcement active status
  const handleToggleAnnActive = async (id: string, currentStatus: boolean) => {
    try {
      await updateAnnouncement(id, { isActive: !currentStatus });
      // Update local state directly for speedy render
      setAnnouncements(prev => prev.map(ann => ann.id === id ? { ...ann, isActive: !currentStatus } : ann));
      setSuccessMsg("تم تعديل حالة الإعلان.");
    } catch (e) {
      console.error(e);
    }
  };

  // Delete announcement
  const handleDeleteAnnouncement = async (id: string) => {
    if (!window.confirm("هل أنت متأكد من حذف هذا الإعلان نهائياً؟")) return;
    try {
      await deleteAnnouncement(id);
      setAnnouncements(prev => prev.filter(item => item.id !== id));
      setSuccessMsg("تم حذف الإعلان.");
    } catch (e) {
      console.error(e);
      setErrorMsg("فشل حذف الإعلان. يرجى المحاولة مرة أخرى.");
    }
  };

  // Fetch YouTube metadata dynamically using keyless oEmbed proxy
  const fetchYouTubeMeta = async (url: string): Promise<{ title: string; description: string; thumbnailUrl: string; sheikh: string } | null> => {
    if (!url) {
      setErrorMsg("الرجاء إدخال رابط يوتيوب أولاً.");
      return null;
    }
    const videoId = getYouTubeId(url);
    if (!videoId) {
      setErrorMsg("رابط اليوتيوب غير صالح.");
      return null;
    }
    
    setLoadingMeta(true);
    try {
      const response = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(url)}`);
      if (!response.ok) throw new Error("تعذر الاتصال بـ oEmbed API");
      const data = await response.json();
      
      if (data.error) {
        throw new Error(data.error);
      }
      
      const fetchedTitle = data.title || "";
      const fetchedSheikh = data.author_name || "خطيب المسجد";
      const fetchedThumb = data.thumbnail_url || `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
      const fetchedDesc = `خطبة/محاضرة منشورة على قناة: ${data.author_name || "مسجد سيد المرسلين"}`;
      
      // Update fields only if they are empty
      setNewLec(prev => ({
        ...prev,
        title: prev.title.trim() ? prev.title : fetchedTitle,
        sheikh: prev.sheikh === 'خطيب المسجد' ? fetchedSheikh : prev.sheikh,
        thumbnailUrl: prev.thumbnailUrl.trim() ? prev.thumbnailUrl : fetchedThumb,
        description: prev.description.trim() ? prev.description : fetchedDesc
      }));
      
      setSuccessMsg("تم جلب تفاصيل الفيديو وتعبئة الحقول بنجاح!");
      return { title: fetchedTitle, sheikh: fetchedSheikh, thumbnailUrl: fetchedThumb, description: fetchedDesc };
    } catch (err: any) {
      console.error("oEmbed fetch failed:", err);
      setErrorMsg("فشل جلب البيانات تلقائياً، يرجى ملء الحقول يدوياً.");
      return null;
    } finally {
      setLoadingMeta(false);
    }
  };

  // --- R2 audio file selection & upload ---
  const handleSelectR2File = (file: File | null) => {
    if (!file) return;
    const extension = getFileExtension(file.name);
    if (!['mp3', 'm4a', 'wav', 'ogg', 'oga', 'opus', 'aac', 'flac'].includes(extension)) {
      setErrorMsg("نوع الملف غير مدعوم. المسموح صوتياً: mp3, m4a, wav, ogg, opus, aac, flac.");
      return;
    }
    setUploadFile(file);
    setUploadProgress(0);
    setNewLec(prev => ({ ...prev, mp3Url: '' }));
  };

  const handleRemoveR2File = () => {
    if (uploadAbortRef.current) {
      uploadAbortRef.current.abort();
    }
    setUploadFile(null);
    setUploading(false);
    setUploadProgress(0);
    setNewLec(prev => ({ ...prev, mp3Url: '' }));
  };

  const handleStartR2Upload = async () => {
    if (!uploadFile || uploading) return;
    if (!process.env.NEXT_PUBLIC_MEDIA_WORKER_URL) {
      setErrorMsg("خدمة رفع R2 غير مهيأة. أضف NEXT_PUBLIC_MEDIA_WORKER_URL في إعدادات النشر ثم أعد النشر.");
      return;
    }
    setUploading(true);
    setUploadProgress(0);
    setErrorMsg('');
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    try {
      const result = await uploadAudioToR2(uploadFile, setUploadProgress, controller.signal);
      setNewLec(prev => ({ ...prev, mp3Url: result.url }));
      setSuccessMsg("تم رفع الملف الصوتي إلى R2 وربط رابطه بالمحاضرة!");
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        setErrorMsg("تم إلغاء عملية الرفع.");
      } else if (e instanceof Error) {
        console.error(e);
        setErrorMsg(e.message || "فشل رفع الملف. حاول مجددًا.");
      } else {
        setErrorMsg("فشل رفع الملف. حاول مجددًا.");
      }
    } finally {
      setUploading(false);
      setUploadProgress(0);
      uploadAbortRef.current = null;
    }
  };

  // Add or Edit lecture
  const handleAddLecture = async (e: React.FormEvent) => {
    e.preventDefault();

    const hasAudio = !!newLec.archiveUrl.trim() || !!newLec.mp3Url.trim();
    const hasYouTube = !!newLec.youtubeUrl;

    if (!hasAudio && !hasYouTube) {
      setErrorMsg("ارفع ملفاً صوتياً إلى R2، أو أدخل رابطاً صوتياً/يوتيوب للمحاضرة.");
      return;
    }

    let videoId = '';
    if (hasYouTube) {
      videoId = getYouTubeId(newLec.youtubeUrl);
      if (!videoId) {
        setErrorMsg("رابط اليوتيوب المدخل غير صالح.");
        return;
      }
    }

    setLoading(true);
    try {
      let finalTitle = newLec.title;
      let finalDescription = newLec.description;
      let finalThumbnail = newLec.thumbnailUrl || (hasYouTube ? getYouTubeThumbnail(newLec.youtubeUrl) : '');
      let finalSheikh = newLec.sheikh;

      // If fields are empty, attempt to auto-fetch from YouTube metadata
      if (hasYouTube && (!finalTitle.trim() || !finalDescription.trim() || !newLec.thumbnailUrl.trim())) {
        const fetched = await fetchYouTubeMeta(newLec.youtubeUrl);
        if (fetched) {
          if (!finalTitle.trim()) finalTitle = fetched.title;
          if (!finalDescription.trim()) finalDescription = fetched.description;
          if (!newLec.thumbnailUrl.trim()) finalThumbnail = fetched.thumbnailUrl;
          if (finalSheikh === 'خطيب المسجد') finalSheikh = fetched.sheikh;
        }
      }

      // Fallback checking if still empty after fetch attempt
      if (!finalTitle.trim()) {
        finalTitle = hasYouTube ? `خطبة/محاضرة يوتيوب #${videoId}` : 'محاضرة صوتية/مرئية مسجلة';
      }
      if (!finalDescription.trim()) {
        finalDescription = "لم يتم إضافة تفاصيل لهذه المحاضرة.";
      }

      const lectureData = {
        title: finalTitle,
        sheikh: finalSheikh,
        youtubeUrl: hasYouTube ? newLec.youtubeUrl : "",
        archiveUrl: newLec.archiveUrl.trim() || "",
        description: finalDescription,
        thumbnailUrl: finalThumbnail,
        mp3Url: newLec.mp3Url.trim() || "",
        slug: newLec.slug.trim() || undefined,
        shortSlug: newLec.shortSlug.trim() || undefined,
        categoryIds: newLec.categoryIds
      };

      if (editingLectureId) {
        await updateLecture(editingLectureId, lectureData);
        setSuccessMsg("تم تعديل المحاضرة بنجاح!");
        setEditingLectureId(null);
      } else {
        await addLecture({
          ...lectureData,
          createdAt: Date.now()
        });
        setSuccessMsg("تمت إضافة المحاضرة/الخطبة بنجاح!");
      }

      setNewLec({
        title: '',
        sheikh: defaultSheikhName,
        youtubeUrl: '',
        archiveUrl: '',
        description: '',
        thumbnailUrl: '',
        mp3Url: '',
        slug: '',
        shortSlug: '',
        categoryIds: []
      });
      setUploadFile(null);
      setUploadProgress(0);

      // Reload lectures list
      const updated = await getLectures(true);
      setLectures(updated);
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e.message || "حدث خطأ أثناء حفظ المحاضرة.");
    } finally {
      setLoading(false);
    }
  };

  const handleEditLecture = (lec: Lecture) => {
    setEditingLectureId(lec.id);
    setNewLec({
      title: lec.title,
      sheikh: lec.sheikh,
      youtubeUrl: lec.youtubeUrl || '',
      archiveUrl: lec.archiveUrl || '',
      description: lec.description,
      thumbnailUrl: lec.thumbnailUrl || '',
      mp3Url: lec.mp3Url || '',
      slug: lec.slug || '',
      shortSlug: lec.shortSlug || '',
      categoryIds: lec.categoryIds || []
    });
    setUploadFile(null);
    setActiveTab('lectures');
  };

  const handleCancelEditLecture = () => {
    setEditingLectureId(null);
    setNewLec({
      title: '',
      sheikh: defaultSheikhName,
      youtubeUrl: '',
      archiveUrl: '',
      description: '',
      thumbnailUrl: '',
      mp3Url: '',
      slug: '',
      shortSlug: '',
      categoryIds: []
    });
    setUploadFile(null);
    setUploadProgress(0);
  };

  // Delete lecture
  const handleDeleteLecture = async (id: string) => {
    if (!window.confirm("هل تريد بالتأكيد حذف هذه المحاضرة؟")) return;
    try {
      await deleteLecture(id);
      setLectures(prev => prev.filter(item => item.id !== id));
      setSuccessMsg("تم حذف المحاضرة بنجاح.");
    } catch (e) {
      console.error(e);
    }
  };

  // --- CATEGORY ACTIONS ---
  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategory.name.trim()) {
      setErrorMsg("يرجى إدخال اسم التصنيف.");
      return;
    }
    setLoading(true);
    try {
      const slug = newCategory.slug.trim() || generateSlug(newCategory.name.trim());
      await addCategory({
        name: newCategory.name.trim(),
        slug,
        sortOrder: newCategory.sortOrder,
        createdAt: Date.now()
      });
      setSuccessMsg("تم إضافة التصنيف بنجاح!");
      setNewCategory({ name: '', slug: '', sortOrder: 999 });
      const updated = await getCategories();
      setCategories(updated);
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e.message || "حدث خطأ أثناء إضافة التصنيف.");
    } finally {
      setLoading(false);
    }
  };

  const handleEditCategory = (cat: Category) => {
    setEditingCategoryId(cat.id);
    setEditingCategoryName(cat.name);
    setEditingCategorySlug(cat.slug);
    setEditingCategorySortOrder(cat.sortOrder ?? 999);
  };

  const handleSaveCategory = async (id: string) => {
    if (!editingCategoryName.trim()) {
      setErrorMsg("اسم التصنيف لا يمكن أن يكون فارغاً.");
      return;
    }
    setLoading(true);
    try {
      const slug = editingCategorySlug.trim() || generateSlug(editingCategoryName.trim());
      await updateCategory(id, {
        name: editingCategoryName.trim(),
        slug,
        sortOrder: editingCategorySortOrder
      });
      setSuccessMsg("تم تعديل التصنيف بنجاح!");
      setEditingCategoryId(null);
      const updated = await getCategories();
      setCategories(updated);
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e.message || "فشل تعديل التصنيف.");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteCategory = async (id: string) => {
    if (!window.confirm("هل أنت متأكد من حذف هذا التصنيف؟")) return;
    setLoading(true);
    try {
      await deleteCategory(id);
      setSuccessMsg("تم حذف التصنيف بنجاح.");
      const updated = await getCategories();
      setCategories(updated);
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e.message || "حدث خطأ أثناء حذف التصنيف.");
    } finally {
      setLoading(false);
    }
  };

  // --- RENDER INITIAL AUTH CHECK LOADING ---
  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 dark:bg-zinc-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent"></div>
          <span className="text-xs text-zinc-500">جاري التحقق من حالة تسجيل الدخول...</span>
        </div>
      </div>
    );
  }

  if (pendingApplication && !isLoggedIn) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-4 dark:bg-zinc-950" dir="rtl">
        <section className="w-full max-w-md rounded-3xl border border-zinc-200 bg-white p-8 text-center shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
          <img src="/logo.png" alt="شعار مسجد سيد المرسلين" className="mx-auto h-16 w-16 rounded-2xl border border-zinc-200 bg-white object-contain p-1.5 dark:border-zinc-700 dark:bg-zinc-800" />
          <div className="mx-auto mt-6 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
            <Timer className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-2xl font-black text-zinc-900 dark:text-white">طلبك قيد المراجعة</h1>
          <p className="mt-3 text-sm leading-7 text-zinc-600 dark:text-zinc-300">
            أرسلنا طلب الإشراف للإدارة. ستبقى هذه الصفحة ظاهرة حتى تتم الموافقة على طلبك.
          </p>
          <p className="mt-4 rounded-xl bg-zinc-50 px-3 py-2 text-sm font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200" dir="ltr">
            {pendingApplication.email}
          </p>
          {loginError && <p className="mt-4 text-sm text-red-600 dark:text-red-400">{loginError}</p>}
          <button
            type="button"
            onClick={handleRefreshApplication}
            disabled={isLoggingIn}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
          >
            {isLoggingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
            <span>{isLoggingIn ? 'جارٍ التحقق...' : 'تحديث حالة الطلب'}</span>
          </button>
        </section>
      </div>
    );
  }

  // --- RENDER LOGIN IF NOT AUTHENTICATED ---
  if (!isLoggedIn) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-4 dark:bg-zinc-950">
        <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white p-8 shadow-xl border border-zinc-200/50 dark:bg-zinc-900 dark:border-zinc-800/50 animate-fade-in">
          <div className="flex flex-col items-center text-center mb-8">
            <img 
              src="/logo.png" 
              alt="شعار مسجد سيد المرسلين" 
              className="h-16 w-16 object-contain rounded-2xl shadow-lg bg-white dark:bg-zinc-800 p-1.5 border border-zinc-200/50 dark:border-zinc-700/50"
            />
            <h2 className="text-2xl font-black text-zinc-900 mt-4 dark:text-white">بوابة المشرفين</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">الرجاء تسجيل الدخول لتحديث مواقيت الصلاة والخطب والتعميمات</p>
          </div>

          <form onSubmit={handleLogin} className="flex flex-col gap-4">
            <div>
              <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">البريد الإلكتروني أو اسم المستخدم</label>
              <input
                type="text"
                placeholder="ammar أو name@example.com"
                value={username}
                onChange={e => setUsername(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-sm focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:focus:border-emerald-500"
                required
                disabled={isLoggingIn}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">كلمة المرور</label>
              <input 
                type="password" 
                placeholder="••••••••"
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-sm focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:focus:border-emerald-500"
                required
                disabled={isLoggingIn}
              />
            </div>

            {loginError && (
              <div className="flex items-center gap-1.5 text-xs text-red-600 bg-red-50 dark:bg-red-950/20 dark:text-red-400 p-2.5 rounded-lg">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}



            <button 
              type="submit" 
              className="mt-2 w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white shadow-md hover:bg-emerald-700 transition-all active:scale-95 flex justify-center items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
              disabled={isLoggingIn}
            >
              {isLoggingIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري تسجيل الدخول...</span>
                </>
              ) : (
                <span>تسجيل الدخول</span>
              )}
            </button>

            {isFirebaseConfigured() && (
              <>
                <div className="my-1 flex items-center gap-3 text-xs text-zinc-400"><span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" /><span>أو</span><span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" /></div>
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={isLoggingIn}
                  className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-zinc-200 bg-white py-3 text-sm font-semibold text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-900 transition-all active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" width="24" height="24">
                    <g transform="matrix(1, 0, 0, 1, 0, 0)">
                      <path d="M21.35,11.1H12v2.7h5.38c-0.24,1.28 -0.96,2.37 -2.04,3.1v2.58h3.3c1.93,-1.78 3.04,-4.4 3.04,-7.4C21.68,11.83 21.56,11.43 21.35,11.1z" fill="#4285F4" />
                      <path d="M12,20.8c2.38,0 4.38,-0.78 5.84,-2.12l-3.3,-2.58c-0.91,0.61 -2.08,0.98 -3.3,0.98 -2.54,0 -4.69,-1.72 -5.46,-4.02H2.38v2.66C3.9,18.06 7.69,20.8 12,20.8z" fill="#34A853" />
                      <path d="M6.54,13.06c-0.2,-0.61 -0.31,-1.25 -0.31,-1.9c0,-0.65 0.11,-1.29 0.31,-1.9V6.6H2.38C1.57,8.21 1.11,10.02 1.11,12c0,1.98 0.46,3.79 1.27,5.4L6.54,13.06z" fill="#FBBC05" />
                      <path d="M12,6.12c1.29,0 2.45,0.44 3.36,1.31l2.52,-2.52C16.37,3.48 14.38,2.7 12,2.7c-4.31,0 -8.1,2.74 -9.62,6.13l4.16,3.23C7.31,7.84 9.46,6.12 12,6.12z" fill="#EA4335" />
                    </g>
                  </svg>
                  <span>المتابعة باستخدام Google</span>
                </button>
              </>
            )}
          </form>
        </div>
      </div>
    );
  }

  // --- RENDER LOADER ON FETCHING ---
  if (loading || !general || !prayer) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 dark:bg-zinc-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent"></div>
          <span className="text-xs text-zinc-500">جاري تحميل لوحة التحكم...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 dark:bg-zinc-950 md:flex-row font-sans">
      
      {/* 1. Notifications Center */}
      <div className="fixed top-5 left-5 z-50 flex flex-col gap-2 max-w-sm w-full px-4 md:px-0">
        {successMsg && (
          <Toast
            message={successMsg}
            type="success"
            onClose={() => setSuccessMsg('')}
          />
        )}
        {errorMsg && (
          <Toast
            message={errorMsg}
            type="error"
            onClose={() => setErrorMsg('')}
          />
        )}
      </div>

      {/* 2. Admin Sidebar Navigation */}
      <aside className="w-full md:w-64 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 flex flex-col shrink-0 border-l border-zinc-200 dark:border-zinc-800">
        {/* Sidebar Header */}
        <div className="p-6 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img 
              src={general.logoUrl || '/logo.png'} 
              alt="شعار المسجد" 
              className="h-8 w-8 object-contain rounded-lg bg-emerald-50 dark:bg-white/10 p-0.5"
            />
            <div>
              <h2 className="font-extrabold text-sm text-zinc-900 dark:text-white truncate max-w-[140px]">{general.mosqueName}</h2>
              <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-medium">لوحة المشرفين</span>
            </div>
          </div>
        </div>

        {/* Logged-in Admin Profile Section */}
        {currentAdminEmail && (
          <div className="p-4 mx-4 my-3 bg-zinc-50 dark:bg-zinc-950/40 border border-zinc-200 dark:border-zinc-800/80 rounded-2xl flex flex-col gap-2.5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400 font-bold shrink-0 shadow-inner">
                {currentAdminEmail.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-zinc-800 dark:text-zinc-200 truncate" title={currentAdminEmail}>
                  {currentAdminEmail}
                </p>
                <span className={`inline-block text-[9px] font-black px-2 py-0.5 rounded-full mt-0.5 ${
                  currentAdminRole === 'super_admin' 
                    ? 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/20' 
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/20'
                }`}>
                  {currentAdminRole === 'super_admin' ? 'مشرف عام' : 'مشرف'}
                </span>
              </div>
            </div>
            <button
              onClick={() => setIsChangingPasswordModalOpen(true)}
              className="w-full flex items-center justify-center gap-1.5 bg-zinc-100 hover:bg-zinc-200/80 dark:bg-zinc-800 dark:hover:bg-zinc-700/80 text-zinc-700 dark:text-zinc-300 text-[10px] font-bold py-2 rounded-xl transition-all cursor-pointer shadow-sm border border-zinc-200/50 dark:border-none"
            >
              <Key className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-500" />
              <span>تغيير كلمة المرور الخاصة بي</span>
            </button>
          </div>
        )}

        {/* Tab Switchers */}
        <nav className="flex-1 p-4 flex flex-col gap-1.5">
          <button 
            onClick={() => setActiveTab('general')}
            className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
              activeTab === 'general' 
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/10' 
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>الإعدادات العامة</span>
          </button>

          <button 
            onClick={() => setActiveTab('prayer')}
            className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
              activeTab === 'prayer' 
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/10' 
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>إعدادات الصلاة والموقع</span>
          </button>

          <button 
            onClick={() => setActiveTab('announcements')}
            className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
              activeTab === 'announcements' 
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/10' 
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <Megaphone className="w-4 h-4" />
            <span>إدارة الإعلانات والتنبيهات</span>
          </button>

          <button 
            onClick={() => setActiveTab('lectures')}
            className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
              activeTab === 'lectures' 
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/10' 
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>إدارة الخطب والمحاضرات</span>
          </button>

          <button 
            onClick={() => setActiveTab('categories')}
            className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
              activeTab === 'categories' 
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/10' 
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <Tags className="w-4 h-4" />
            <span>إدارة التصنيفات</span>
          </button>

          <button 
            onClick={() => setActiveTab('admins')}
            className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
              activeTab === 'admins' 
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/10' 
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>إدارة المشرفين</span>
          </button>
          {currentAdminRole === 'super_admin' && (
            <button
              onClick={() => { setActiveTab('applications'); void refreshAdminApplications(); }}
              className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-all ${activeTab === 'applications' ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/10' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'}`}
            >
              <UserCheck className="h-4 w-4" />
              <span className="flex-1 text-right">طلبات الإشراف</span>
              {adminApplications.length > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-800">{adminApplications.length}</span>}
            </button>
          )}
        </nav>

        {/* Sidebar Footer Controls */}
        <div className="p-4 border-t border-zinc-200 dark:border-zinc-800 flex flex-col gap-2">
          <Link 
            href="/"
            className="flex items-center justify-center gap-2 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 py-2.5 rounded-xl text-xs font-semibold border border-zinc-200/50 dark:border-none transition-colors"
          >
            <Globe className="w-4 h-4" />
            <span>عرض موقع المسجد</span>
          </Link>

          <button 
            onClick={handleLogout}
            className="flex items-center justify-center gap-2 bg-red-50 hover:bg-red-100 dark:bg-red-950/30 dark:hover:bg-red-950/60 text-red-700 dark:text-red-400 py-2.5 rounded-xl text-xs font-semibold border border-red-100 dark:border-red-900/30 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>

      {/* 3. Main Dashboard Work Area */}
      <main className="flex-1 p-6 md:p-8 overflow-y-auto max-w-5xl mx-auto w-full flex flex-col gap-6">
        
        {/* Top Control Bar with Theme Toggle */}
        <div className="flex items-center justify-between pb-4 border-b border-zinc-200/50 dark:border-zinc-800/50 shrink-0">
          <div>
            <h2 className="text-[10px] font-black text-zinc-400 dark:text-zinc-500 uppercase tracking-wider">لوحة الإشراف والمتابعة</h2>
            <h1 className="text-xl md:text-2xl font-black text-zinc-900 dark:text-white mt-0.5">لوحة التحكم والتهيئة</h1>
          </div>
          <div className="flex items-center gap-3">
            <ThemeToggle />
          </div>
        </div>

        
        {/* Tab 1: General Settings */}
        {activeTab === 'general' && (
          <div className="animate-fade-in flex flex-col gap-6">
            <div>
              <h3 className="text-xl font-extrabold text-zinc-900 dark:text-white">الإعدادات العامة للمسجد</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">تحديث اسم المسجد، والوصف التعريفي، وروابط منصات التواصل الرسمية التابعة للمسجد.</p>
            </div>

            <form onSubmit={handleSaveGeneral} className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl p-6 shadow-sm flex flex-col gap-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-2 dark:text-zinc-400">اسم المسجد الرسمي</label>
                  <input 
                    type="text" 
                    value={general.mosqueName}
                    onChange={e => setGeneral({ ...general, mosqueName: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-sm focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-2 dark:text-zinc-400">اسم الإمام الراتب</label>
                  <input
                    type="text"
                    value={general.residentImamName || ''}
                    onChange={e => setGeneral({ ...general, residentImamName: e.target.value })}
                    placeholder="اكتب اسم الإمام الراتب"
                    className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-sm focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                  <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">يظهر تلقائياً كاسم الشيخ عند إضافة مادة جديدة، ويمكن تعديله لكل مادة.</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-2 dark:text-zinc-400">هاتف التواصل</label>
                  <input 
                    type="text" 
                    value={general.contactPhone}
                    onChange={e => setGeneral({ ...general, contactPhone: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-sm focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-2 dark:text-zinc-400">البريد الإلكتروني للتواصل</label>
                  <input 
                    type="email" 
                    value={general.contactEmail || ''}
                    onChange={e => setGeneral({ ...general, contactEmail: e.target.value })}
                    placeholder="example@mosque.com"
                    className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-sm focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-2 dark:text-zinc-400">الوصف التعريفي للمسجد</label>
                <textarea 
                  rows={4}
                  value={general.description}
                  onChange={e => setGeneral({ ...general, description: e.target.value })}
                  className="w-full rounded-xl border border-zinc-200 p-4 text-sm focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  required
                />
              </div>

              <div className="border-t border-zinc-100 dark:border-zinc-800/60 pt-4">
                <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200 mb-4">روابط المنصات والمجموعات الرسمية</h4>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">قناة اليوتيوب الرسمية</label>
                    <input 
                      type="url" 
                      value={general.youtubeChannel}
                      onChange={e => setGeneral({ ...general, youtubeChannel: e.target.value })}
                      className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">رابط مجموعة الواتساب</label>
                    <input 
                      type="url" 
                      value={general.whatsappLink}
                      onChange={e => setGeneral({ ...general, whatsappLink: e.target.value })}
                      className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">صفحة الفيسبوك</label>
                    <input 
                      type="url" 
                      value={general.facebookLink}
                      onChange={e => setGeneral({ ...general, facebookLink: e.target.value })}
                      className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">رابط البث المباشر (يوتيوب/فيسبوك)</label>
                    <input 
                      type="url" 
                      placeholder="رابط البث المباشر النشط"
                      value={general.liveStreamUrl}
                      onChange={e => setGeneral({ ...general, liveStreamUrl: e.target.value })}
                      className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">حساب تيك توك (TikTok)</label>
                    <input 
                      type="url" 
                      placeholder="https://tiktok.com/@..."
                      value={general.tiktokLink || ''}
                      onChange={e => setGeneral({ ...general, tiktokLink: e.target.value })}
                      className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end mt-4">
                <button 
                  type="submit" 
                  className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm px-6 py-3 rounded-xl shadow-md transition-colors"
                >
                  <Save className="w-4 h-4" />
                  <span>حفظ التغييرات</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Tab 2: Prayer Config Settings */}
        {activeTab === 'prayer' && (
          <div className="animate-fade-in flex flex-col gap-6">
            <div>
              <h3 className="text-xl font-extrabold text-zinc-900 dark:text-white">إعدادات مواقيت الصلاة والموقع</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">تعديل طريقة الحساب التلقائية والموقع الجغرافي أو إدخال أوقات الصلاة يدوياً بالكامل.</p>
            </div>

            <form onSubmit={handleSavePrayer} className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl p-6 shadow-sm flex flex-col gap-5">
              
              {/* Toggle Manual Override */}
              <div className="flex items-center justify-between bg-zinc-50 dark:bg-zinc-950 p-4 rounded-2xl border border-zinc-150 dark:border-zinc-800/80">
                <div>
                  <h4 className="text-sm font-bold text-zinc-800 dark:text-zinc-200">التحكم اليدوي الكامل</h4>
                  <p className="text-[10px] text-zinc-400 mt-0.5">تفعيل هذا الخيار يعطل الحسابات الفلكية التلقائية بناء على الموقع ويستخدم الأوقات المكتوبة بالأسفل.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPrayer({ ...prayer, useManualTimes: !prayer.useManualTimes })}
                  className="focus:outline-none"
                >
                  {prayer.useManualTimes ? (
                    <ToggleRight className="w-12 h-8 text-emerald-500" />
                  ) : (
                    <ToggleLeft className="w-12 h-8 text-zinc-400" />
                  )}
                </button>
              </div>

              {/* SECTION A: AUTOMATIC CALCULATIONS */}
              {!prayer.useManualTimes ? (
                <div className="flex flex-col gap-5 animate-fade-in">
                  <h4 className="font-bold text-sm text-emerald-700 dark:text-emerald-400 border-b border-zinc-100 dark:border-zinc-800 pb-2">بيانات الموقع الجغرافي وحساب الفلك</h4>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">خط العرض (Latitude)</label>
                      <input 
                        type="number" 
                        step="any"
                        value={prayer.latitude}
                        onChange={e => setPrayer({ ...prayer, latitude: parseFloat(e.target.value) || 0 })}
                        className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">خط الطول (Longitude)</label>
                      <input 
                        type="number" 
                        step="any"
                        value={prayer.longitude}
                        onChange={e => setPrayer({ ...prayer, longitude: parseFloat(e.target.value) || 0 })}
                        className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">طريقة الحساب الفلكي</label>
                      <select
                        value={prayer.calculationMethod}
                        onChange={e => setPrayer({ ...prayer, calculationMethod: e.target.value as any })}
                        className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                      >
                        <option value="UmmAlQura">جامعة أم القرى (مكة المكرمة)</option>
                        <option value="Egyptian">الهيئة العامة المصرية للمساحة</option>
                        <option value="MWL">رابطة العالم الإسلامي</option>
                        <option value="Karachi">جامعة العلوم الإسلامية بكراتشي</option>
                        <option value="NorthAmerica">الجمعية الإسلامية لأمريكا الشمالية (ISNA)</option>
                        <option value="Kuwait">دولة الكويت</option>
                        <option value="Qatar">دولة قطر</option>
                        <option value="Singapore">سنغافورة</option>
                        <option value="Moonsighting">رؤية الهلال</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">المذهب الفقهي (لصلاة العصر)</label>
                      <select
                        value={prayer.madhab}
                        onChange={e => setPrayer({ ...prayer, madhab: e.target.value as any })}
                        className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                      >
                        <option value="Shafi">جمهور الفقهاء (الشافعي، المالكي، الحنبلي)</option>
                        <option value="Hanafi">المذهب الحنفي</option>
                      </select>
                    </div>
                  </div>

                  {/* MINUTE OFFSETS */}
                  <div className="mt-2">
                    <h5 className="font-bold text-xs text-zinc-600 dark:text-zinc-400 mb-3">تعديلات الدقائق المخصصة (Offsets +/-)</h5>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                      {['Fajr', 'Shuruq', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'].map((key) => {
                        const offsets = { ...prayer.manualOffsets };
                        return (
                          <div key={key} className="bg-zinc-50 dark:bg-zinc-950 p-3 rounded-xl border border-zinc-100 dark:border-zinc-800/40 text-center">
                            <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400 block mb-1">
                              {key === 'Fajr' ? 'الفجر' : key === 'Shuruq' ? 'الشروق' : key === 'Dhuhr' ? 'الظهر' : key === 'Asr' ? 'العصر' : key === 'Maghrib' ? 'المغرب' : 'العشاء'}
                            </span>
                            <input 
                              type="number" 
                              value={offsets[key as keyof typeof offsets] || 0}
                              onChange={e => {
                                const newOffsets = { ...prayer.manualOffsets };
                                newOffsets[key as keyof typeof offsets] = parseInt(e.target.value) || 0;
                                setPrayer({ ...prayer, manualOffsets: newOffsets });
                              }}
                              className="w-16 text-center text-xs font-bold bg-white dark:bg-zinc-900 border border-zinc-200 rounded px-1 py-1"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                // SECTION B: MANUAL TIMES EDITOR
                <div className="flex flex-col gap-4 animate-fade-in">
                  <h4 className="font-bold text-sm text-emerald-700 dark:text-emerald-400 border-b border-zinc-100 dark:border-zinc-800 pb-2">كتابة مواقيت الصلاة اليدوية (صيغة 24 ساعة، مثل: 13:45)</h4>
                  
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                    {['Fajr', 'Shuruq', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'].map((key) => {
                      const times = { ...prayer.manualTimes };
                      return (
                        <div key={key} className="bg-zinc-50 dark:bg-zinc-950 p-3 rounded-xl border border-zinc-100 dark:border-zinc-800/40 text-center">
                          <label className="text-xs font-bold text-zinc-500 dark:text-zinc-400 block mb-1">
                            {key === 'Fajr' ? 'الفجر' : key === 'Shuruq' ? 'الشروق' : key === 'Dhuhr' ? 'الظهر' : key === 'Asr' ? 'العصر' : key === 'Maghrib' ? 'المغرب' : 'العشاء'}
                          </label>
                          <input 
                            type="text" 
                            placeholder="04:30"
                            value={times[key as keyof typeof times] || ''}
                            onChange={e => {
                              const newTimes = { ...prayer.manualTimes };
                              newTimes[key as keyof typeof times] = e.target.value;
                              setPrayer({ ...prayer, manualTimes: newTimes });
                            }}
                            className="w-20 text-center text-xs font-mono font-bold bg-white dark:bg-zinc-900 border border-zinc-200 rounded px-1 py-1"
                            required
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex justify-end mt-4">
                <button 
                  type="submit" 
                  className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm px-6 py-3 rounded-xl shadow-md transition-colors"
                >
                  <Save className="w-4 h-4" />
                  <span>حفظ مواقيت الصلاة</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Tab 3: Announcements Manager */}
        {activeTab === 'announcements' && (
          <div className="animate-fade-in flex flex-col gap-6">
            <div>
              <h3 className="text-xl font-extrabold text-zinc-900 dark:text-white">إدارة الإعلانات والتنبيهات</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">نشر إعلانات جديدة للمصلين، أو تعطيل/تفعيل الإعلانات المنشورة وتعديلها.</p>
            </div>

            {/* Create Announcement Form */}
            <form onSubmit={handleAddAnnouncement} className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl p-6 shadow-sm flex flex-col gap-4">
              <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200">إضافة إعلان وتنبيه جديد</h4>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">عنوان الإعلان</label>
                  <input 
                    type="text" 
                    placeholder="مثال: صلاة عيد الفطر المبارك"
                    value={newAnn.title}
                    onChange={e => setNewAnn({ ...newAnn, title: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="announcement-image" className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">صورة الإعلان (اختياري)</label>
                  <input
                    ref={announcementImageInputRef}
                    id="announcement-image"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    disabled={announcementImageUploading}
                    onChange={e => {
                      setAnnouncementImageFile(e.target.files?.[0] || null);
                      setNewAnn(prev => ({ ...prev, imageUrl: '' }));
                    }}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-3 file:py-1.5 file:font-semibold file:text-emerald-700 focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:file:bg-emerald-950 dark:file:text-emerald-300"
                  />
                  <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">JPG أو PNG أو WebP، بحد أقصى 10 ميغابايت. تُرفع الصورة مباشرة إلى R2 عند نشر الإعلان.</p>
                  {announcementImageFile && (
                    <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-600 dark:text-zinc-300">
                      <span className="truncate">{announcementImageFile.name} · {formatBytes(announcementImageFile.size)}</span>
                      <button type="button" onClick={handleClearAnnouncementImage} disabled={announcementImageUploading} className="shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 disabled:opacity-50 dark:hover:bg-zinc-800" aria-label="إزالة الصورة المختارة">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                  {announcementImageUploading && announcementImageFile && (
                    <div className="mt-2">
                      <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${announcementImageProgress}%` }} />
                      </div>
                      <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">جاري رفع الصورة... {announcementImageProgress}%</p>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">نص الإعلان بالتفصيل</label>
                <textarea 
                  rows={3}
                  placeholder="اكتب تفاصيل الإعلان هنا للمصلين..."
                  value={newAnn.content}
                  onChange={e => setNewAnn({ ...newAnn, content: e.target.value })}
                  className="w-full rounded-xl border border-zinc-200 p-4 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  required
                />
              </div>

              <div className="flex justify-end mt-2">
                <button 
                  type="submit" 
                  disabled={announcementImageUploading}
                  className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-md transition-colors"
                >
                  {announcementImageUploading ? <Upload className="w-4 h-4 animate-pulse" /> : <Plus className="w-4 h-4" />}
                  <span>{announcementImageUploading ? 'جاري الرفع والنشر...' : 'نشر الإعلان'}</span>
                </button>
              </div>
            </form>

            {/* List Announcements */}
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl overflow-hidden shadow-sm">
              <div className="p-5 border-b border-zinc-150 dark:border-zinc-800/50">
                <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200">الإعلانات والتعميمات المنشورة حالياً</h4>
              </div>

              {announcements.length > 0 ? (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                  {announcements.map((ann) => (
                    <div key={ann.id} className="p-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 hover:bg-zinc-50/50 dark:hover:bg-zinc-800/20 transition-colors">
                      <div className="flex items-center gap-4 flex-1">
                        {ann.imageUrl && (
                          <img 
                            src={ann.imageUrl} 
                            alt={ann.title} 
                            className="w-16 h-12 object-cover rounded-lg bg-zinc-800 shrink-0 border border-zinc-200 dark:border-zinc-700"
                          />
                        )}
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className={`h-2.5 w-2.5 rounded-full ${ann.isActive ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-700'}`}></span>
                            <h5 className="font-bold text-sm text-zinc-900 dark:text-white">{ann.title}</h5>
                          </div>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 line-clamp-1">{ann.content}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleToggleAnnActive(ann.id, ann.isActive)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            ann.isActive 
                              ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400' 
                              : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-400'
                          }`}
                        >
                          {ann.isActive ? 'نشط' : 'معطل'}
                        </button>

                        <button
                          onClick={() => handleDeleteAnnouncement(ann.id)}
                          className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-950/20 dark:text-red-400 transition-colors"
                          title="حذف الإعلان"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-8 text-center text-zinc-500">لا توجد إعلانات منشورة بعد.</div>
              )}
            </div>
          </div>
        )}

        {/* Tab 4: Lectures Manager */}
        {activeTab === 'lectures' && (
          <div className="animate-fade-in flex flex-col gap-6">
            <div>
              <h3 className="text-xl font-extrabold text-zinc-900 dark:text-white">إدارة الخطب والمحاضرات</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">تسجيل الخطب الأسبوعية والدروس وربطها بقناة يوتيوب المسجد الرسمية.</p>
            </div>

            <section className="rounded-3xl border border-zinc-200/50 bg-white p-5 shadow-sm dark:border-zinc-800/50 dark:bg-zinc-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="font-bold">مكتبة فيديوهات قناة المسجد</h4>
                  <p className="mt-1 text-xs text-zinc-500">{youtubeSyncStatus?.channelConfigured ? 'اتصال YouTube API جاهز' : 'انشر Worker بعد إضافة YOUTUBE_API_KEY لتفعيل المزامنة.'}</p>
                  {youtubeSyncStatus?.lastSyncAt && <p className="mt-1 text-xs text-zinc-500">آخر مزامنة: {new Date(youtubeSyncStatus.lastSyncAt).toLocaleString('ar')}</p>}
                </div>
                <button type="button" disabled={youtubeBusy || !youtubeSyncStatus?.channelConfigured} onClick={handleYouTubeSync}
                  className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
                  <RefreshCw className={`h-4 w-4 ${youtubeBusy ? 'animate-spin' : ''}`} /> مزامنة القناة الآن
                </button>
              </div>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <input value={youtubeVideoUrl} onChange={(event) => setYoutubeVideoUrl(event.target.value)} type="url" dir="ltr"
                  placeholder="https://www.youtube.com/watch?v=..." className="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950" />
                <button type="button" disabled={youtubeBusy || !youtubeVideoUrl.trim()} onClick={handleYouTubeImport}
                  className="rounded-xl border border-red-200 px-4 py-2 text-sm font-bold text-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-300">استيراد فيديو</button>
              </div>
              {youtubeSyncResult && <p className="mt-3 text-xs text-zinc-600 dark:text-zinc-300">الجديد {youtubeSyncResult.importedCount} · المحدّث {youtubeSyncResult.updatedCount} · المتجاوز {youtubeSyncResult.skippedCount} · الأخطاء {youtubeSyncResult.errors.length}</p>}
              {youtubeSyncStatus?.logs?.length ? <div className="mt-3 border-t border-zinc-100 pt-3 text-xs text-zinc-500 dark:border-zinc-800">آخر العمليات: {youtubeSyncStatus.logs.slice(0, 3).map((log) => `${log.syncType} — ${log.status} — ${new Date(log.startedAt).toLocaleString('ar')}`).join(' | ')}</div> : null}
            </section>

            {/* Create/Edit Lecture Form */}
            <form onSubmit={handleAddLecture} className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl p-6 shadow-sm flex flex-col gap-4">
              <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200">
                {editingLectureId ? 'تعديل المحاضرة الحالية' : 'إضافة درس/خطبة جديدة'}
              </h4>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* R2 Upload — primary audio source */}
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">
                    الملف الصوتي
                  </label>
                  {!uploadFile ? (
                    <label
                      htmlFor="r2-file-input"
                      className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-all ${
                        uploading
                          ? 'border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 opacity-60'
                          : 'border-zinc-300 hover:border-emerald-500 hover:bg-emerald-50/40 cursor-pointer dark:border-zinc-700 dark:hover:border-emerald-600 dark:hover:bg-emerald-950/20'
                      }`}
                    >
                      <input
                        id="r2-file-input"
                        type="file"
                        accept="audio/*,.mp3,.m4a,.wav,.ogg,.oga,.opus,.aac,.flac"
                        disabled={uploading}
                        onChange={(e) => {
                          handleSelectR2File(e.target.files?.[0] || null);
                          e.target.value = '';
                        }}
                      />
                      <span className="w-10 h-10 rounded-2xl bg-emerald-600/10 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400 flex items-center justify-center">
                        <Music className="w-5 h-5" />
                      </span>
                      <div>
                        <p className="text-xs font-bold text-zinc-700 dark:text-zinc-300">اضغط لاختيار ملف صوتي</p>
                        <p className="text-[9px] text-zinc-400 mt-0.5">سيُرفع الملف تلقائيًا ويُضاف إلى المحاضرة</p>
                      </div>
                    </label>
                  ) : (
                    <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${newLec.mp3Url ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400' : 'bg-zinc-200 text-zinc-500 dark:bg-zinc-800'}`}>
                            {newLec.mp3Url ? <CheckCircle2 className="w-4 h-4" /> : <Music className="w-4 h-4" />}
                          </span>
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200 truncate" dir="ltr">{uploadFile.name}</p>
                            <p className="text-[9px] text-zinc-400">
                              {formatBytes(uploadFile.size)}
                              {newLec.mp3Url && ' • تم الرفع ✓'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {!newLec.mp3Url && !uploading && (
                            <button
                              type="button"
                              onClick={handleStartR2Upload}
                              className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] px-3 py-1.5 rounded-xl transition-all"
                            >
                              <Plus className="w-3 h-3" />
                              <span>رفع الآن</span>
                            </button>
                          )}
                          <button
                            type="button"
                            title={uploading ? 'إلغاء الرفع وإزالة الملف' : 'إزالة الملف'}
                            className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-950/20 dark:text-red-400 transition-colors"
                            onClick={handleRemoveR2File}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {uploading && (
                        <div className="flex flex-col gap-1">
                          <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-600 transition-all duration-200"
                              style={{ width: `${uploadProgress}%` }}
                            ></div>
                          </div>
                          <div className="flex items-center justify-between text-[9px] text-zinc-400 font-medium">
                            <span>جاري رفع الملف... {uploadProgress}%</span>
                            <button
                              type="button"
                              onClick={() => uploadAbortRef.current?.abort()}
                              className="text-red-500 hover:underline"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <span className="text-[9px] text-zinc-400 mt-1 block">
                    الملفات الصوتية المدعومة: mp3, m4a, wav, ogg, opus, aac, flac (بحد أقصى 100 ميغابايت).
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">رابط الفيديو من اليوتيوب <span className="text-zinc-400 font-normal">(احتياطي - اختياري)</span></label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      placeholder="https://youtu.be/..."
                      value={newLec.youtubeUrl}
                      onChange={e => setNewLec({ ...newLec, youtubeUrl: e.target.value })}
                      onBlur={() => {
                        if (newLec.youtubeUrl && (!newLec.title.trim() || !newLec.description.trim())) {
                          fetchYouTubeMeta(newLec.youtubeUrl);
                        }
                      }}
                      className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    />
                    <button
                      type="button"
                      onClick={() => fetchYouTubeMeta(newLec.youtubeUrl)}
                      className="shrink-0 bg-zinc-850 hover:bg-zinc-850 text-white font-bold text-[10px] px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 active:scale-95 border border-zinc-700 hover:bg-zinc-800"
                      disabled={loadingMeta}
                    >
                      {loadingMeta ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <span>جلب تلقائي</span>
                      )}
                    </button>
                  </div>
                  <span className="text-[9px] text-zinc-400 mt-1 block">اختياري: يُستخدم تلقائيًا إذا فشل تشغيل ملف الأرشيف. يدعم shorts/ و youtu.be/ و watch?v=</span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">عنوان الخطبة/الدرس (اختياري، يتم جلبه تلقائياً)</label>
                  <input 
                    type="text" 
                    placeholder="مثال: خطبة الجمعة - فضل طاعة الوالدين"
                    value={newLec.title}
                    onChange={e => setNewLec({ ...newLec, title: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">اسم الشيخ/المحاضر</label>
                  <input 
                    type="text" 
                    value={newLec.sheikh}
                    onChange={e => setNewLec({ ...newLec, sheikh: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">ملاحظة/تفاصيل موجزة (اختياري، يتم جلبه تلقائياً)</label>
                  <input 
                    type="text" 
                    placeholder="اكتب ملاحظة أو وصف بسيط هنا..."
                    value={newLec.description}
                    onChange={e => setNewLec({ ...newLec, description: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">رابط صورة المعاينة المصغرة (اختياري، يتم جلبه تلقائياً)</label>
                  <input 
                    type="url" 
                    placeholder="سيتم ملء هذا الحقل تلقائياً عند إدخال رابط يوتيوب صالح"
                    value={newLec.thumbnailUrl}
                    onChange={e => setNewLec({ ...newLec, thumbnailUrl: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">رابط الصوت MP3 مباشر (اختياري)</label>
                  <input 
                    type="url" 
                    placeholder="رابط ملف صوتي مباشر..."
                    value={newLec.mp3Url}
                    onChange={e => setNewLec({ ...newLec, mp3Url: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">الرابط المختصر (Slug - اختياري)</label>
                  <div className="flex gap-2">
                    <input 
                      type="text" 
                      placeholder="مثال: khisal-al-khair"
                      value={newLec.slug}
                      onChange={e => setNewLec({ ...newLec, slug: e.target.value })}
                      className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 ltr:text-left rtl:text-right font-mono"
                      dir="ltr"
                    />
                    {newLec.slug && (
                      <button
                        type="button"
                        onClick={() => setNewLec({ ...newLec, slug: '' })}
                        className="shrink-0 bg-zinc-200 hover:bg-zinc-300 text-zinc-600 font-bold text-xs px-3 py-2 rounded-xl transition-all dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-400"
                      >
                        إعادة تعيين
                      </button>
                    )}
                  </div>
                  <span className="text-[9px] text-zinc-400 mt-1 block">اتركه فارغاً ليتم إنشاؤه تلقائياً. /lectures/khisal-al-khair</span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">الرابط القصير Short Link (اختياري)</label>
                  <div className="flex gap-2">
                    <input 
                      type="text" 
                      placeholder="مثال: khisal-al-khair أو a8x2k9"
                      value={newLec.shortSlug}
                      onChange={e => setNewLec({ ...newLec, shortSlug: e.target.value })}
                      className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 ltr:text-left rtl:text-right font-mono"
                      dir="ltr"
                    />
                    {newLec.shortSlug && (
                      <button
                        type="button"
                        onClick={() => setNewLec({ ...newLec, shortSlug: '' })}
                        className="shrink-0 bg-zinc-200 hover:bg-zinc-300 text-zinc-600 font-bold text-xs px-3 py-2 rounded-xl transition-all dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-400"
                      >
                        إعادة تعيين
                      </button>
                    )}
                  </div>
                  <span className="text-[9px] text-zinc-400 mt-1 block">اتركه فارغاً ليتم إنشاؤه تلقائياً. /l/khisal-al-khair</span>
                </div>

                {/* Categories Multi-Select Checkboxes */}
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-2 dark:text-zinc-400">التصنيفات المرتبطة</label>
                  {categories.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {categories.map((cat) => {
                        const checked = newLec.categoryIds.includes(cat.id);
                        return (
                          <label key={cat.id} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer select-none transition-all ${
                            checked 
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/30 dark:text-emerald-400' 
                              : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900'
                          }`}>
                            <input 
                              type="checkbox"
                              checked={checked}
                              className="hidden"
                              onChange={(e) => {
                                const isChecked = e.target.checked;
                                const updatedIds = isChecked
                                  ? [...newLec.categoryIds, cat.id]
                                  : newLec.categoryIds.filter(id => id !== cat.id);
                                setNewLec({ ...newLec, categoryIds: updatedIds });
                              }}
                            />
                            <span>{cat.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-400">لا توجد تصنيفات بعد. أضفها أولاً من تبويب إدارة التصنيفات.</p>
                  )}
                </div>
              </div>

              {/* YouTube Thumbnail Realtime Preview */}
              {(newLec.thumbnailUrl || (newLec.youtubeUrl && getYouTubeId(newLec.youtubeUrl))) && (
                <div className="p-3 bg-zinc-50 dark:bg-zinc-950 rounded-2xl border border-zinc-150 dark:border-zinc-800/80 flex items-center gap-4">
                  <img 
                    src={newLec.thumbnailUrl || getYouTubeThumbnail(newLec.youtubeUrl)} 
                    alt="Preview" 
                    className="w-24 aspect-video object-cover rounded-lg bg-zinc-800 shrink-0" 
                  />
                  <div>
                    <span className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-bold flex items-center gap-1 w-max">
                      <YoutubeIcon className="w-3 h-3 fill-current" />
                      معاينة الصورة المصغرة
                    </span>
                    <p className="text-[10px] text-zinc-400 mt-1">يتم الكشف وتحديث الصورة المصغرة للفيديو تلقائياً.</p>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 mt-2">
                {editingLectureId && (
                  <button 
                    type="button"
                    onClick={handleCancelEditLecture}
                    className="flex items-center gap-1 bg-zinc-200 hover:bg-zinc-300 text-zinc-700 font-bold text-xs px-4 py-2.5 rounded-xl transition-all"
                  >
                    <span>إلغاء التعديل</span>
                  </button>
                )}
                <button 
                  type="submit" 
                  className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-md transition-colors"
                >
                  {editingLectureId ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>{editingLectureId ? 'تحديث المحاضرة' : 'إضافة المحاضرة'}</span>
                </button>
              </div>
            </form>

            {/* List Lectures */}
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl overflow-hidden shadow-sm">
              <div className="p-5 border-b border-zinc-150 dark:border-zinc-800/50">
                <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200">الخطب والمحاضرات المسجلة حالياً</h4>
              </div>

              {lectures.length > 0 ? (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                  {lectures.map((lec) => (
                    <div key={lec.id} className="p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:bg-zinc-50/50 dark:hover:bg-zinc-800/20 transition-colors">
                      <div className="flex items-center gap-4">
                        {lec.thumbnailUrl || getYouTubeThumbnail(lec.youtubeUrl) ? (
                          <img
                            src={lec.thumbnailUrl || getYouTubeThumbnail(lec.youtubeUrl)}
                            alt={lec.title}
                            className="w-16 md:w-20 aspect-video object-cover rounded-lg bg-zinc-800 shrink-0"
                          />
                        ) : (
                          <div className="w-16 md:w-20 aspect-video rounded-lg bg-emerald-600/10 dark:bg-emerald-950/40 flex items-center justify-center shrink-0">
                            <Music className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                          </div>
                        )}
                        <div>
                          <h5 className="font-bold text-xs md:text-sm text-zinc-900 dark:text-white leading-snug line-clamp-1">{lec.title}</h5>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            <span className="text-[10px] text-zinc-400 font-medium">بصوت/إلقاء: {lec.sheikh}</span>
                            {lec.categoryIds && lec.categoryIds.length > 0 && (
                              <div className="flex gap-1">
                                {lec.categoryIds.map(cId => {
                                  const cat = categories.find(c => c.id === cId);
                                  return cat ? (
                                    <span key={cId} className="text-[9px] bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400 px-1.5 py-0.5 rounded-full font-bold">
                                      {cat.name}
                                    </span>
                                  ) : null;
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        <button
                          onClick={() => handleLectureVisibility(lec)}
                          className="p-1.5 rounded-lg bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 transition-colors"
                          title={lec.visibility === 'hidden' ? 'إظهار الفيديو' : 'إخفاء الفيديو'}
                        >
                          {lec.visibility === 'hidden' ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                        </button>
                        <button
                          onClick={() => handleEditLecture(lec)}
                          className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400 transition-colors"
                          title="تعديل الدرس"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteLecture(lec.id)}
                          className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-950/20 dark:text-red-400 transition-colors"
                          title="حذف الدرس"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-8 text-center text-zinc-500">لا توجد محاضرات مسجلة بعد.</div>
              )}
            </div>
          </div>
        )}

        {/* Tab Categories Manager */}
        {activeTab === 'categories' && (
          <div className="animate-fade-in flex flex-col gap-6">
            <div>
              <h3 className="text-xl font-extrabold text-zinc-900 dark:text-white">إدارة تصنيفات المحاضرات</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">تحديد وتعديل التصنيفات المختلفة لتسهيل البحث والفرز للمحاضرات والخطب.</p>
            </div>

            {/* Create Category Form */}
            <form onSubmit={handleAddCategory} className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl p-6 shadow-sm flex flex-col gap-4">
              <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200">إضافة تصنيف جديد</h4>
              
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">اسم التصنيف</label>
                  <input 
                    type="text" 
                    placeholder="مثال: خطب الجمعة، التلاوات..."
                    value={newCategory.name}
                    onChange={e => setNewCategory({ ...newCategory, name: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">الرابط اللطيف (Slug) - اختياري (يتم توليده تلقائياً)</label>
                  <input 
                    type="text" 
                    placeholder="مثال: friday-sermons"
                    value={newCategory.slug}
                    onChange={e => setNewCategory({ ...newCategory, slug: e.target.value })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">ترتيب العرض (Sort Order)</label>
                  <input 
                    type="number" 
                    min="1"
                    placeholder="1"
                    value={newCategory.sortOrder || ''}
                    onChange={e => setNewCategory({ ...newCategory, sortOrder: parseInt(e.target.value) || 999 })}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>
              </div>

              <div className="flex justify-end mt-2">
                <button 
                  type="submit" 
                  className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-md transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة التصنيف</span>
                </button>
              </div>
            </form>

            {/* List Categories */}
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl overflow-hidden shadow-sm">
              <div className="p-5 border-b border-zinc-150 dark:border-zinc-800/50 flex justify-between items-center">
                <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200">التصنيفات المتاحة حالياً</h4>
                <span className="text-[10px] bg-zinc-100 text-zinc-500 px-2 py-0.5 rounded-full font-bold dark:bg-zinc-800 dark:text-zinc-400">
                  {categories.length} تصنيف
                </span>
              </div>

              {categories.length > 0 ? (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                  {categories.map((cat) => (
                    <div key={cat.id} className="p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:bg-zinc-50/50 dark:hover:bg-zinc-800/20 transition-colors">
                      {editingCategoryId === cat.id ? (
                        /* Inline Edit Form */
                        <div className="flex-1 flex flex-col sm:flex-row gap-3 w-full">
                          <div className="flex-1">
                            <input 
                              type="text" 
                              value={editingCategoryName}
                              onChange={e => setEditingCategoryName(e.target.value)}
                              className="w-full rounded-xl border border-emerald-500 px-3 py-2 text-xs focus:outline-none dark:bg-zinc-950"
                              placeholder="اسم التصنيف"
                              required
                            />
                          </div>
                          <div className="flex-1">
                            <input 
                              type="text" 
                              value={editingCategorySlug}
                              onChange={e => setEditingCategorySlug(e.target.value)}
                              className="w-full rounded-xl border border-emerald-500 px-3 py-2 text-xs focus:outline-none dark:bg-zinc-950"
                              placeholder="الرابط اللطيف (Slug)"
                            />
                          </div>
                          <div className="w-20">
                            <input 
                              type="number" 
                              min="1"
                              value={editingCategorySortOrder}
                              onChange={e => setEditingCategorySortOrder(parseInt(e.target.value) || 999)}
                              className="w-full rounded-xl border border-emerald-500 px-3 py-2 text-xs focus:outline-none dark:bg-zinc-950"
                              placeholder="ترتيب"
                            />
                          </div>
                          <div className="flex gap-1">
                            <button
                              onClick={() => handleSaveCategory(cat.id)}
                              className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3 py-2 rounded-xl transition-all"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>حفظ</span>
                            </button>
                            <button
                              onClick={() => setEditingCategoryId(null)}
                              className="flex items-center gap-1 bg-zinc-200 hover:bg-zinc-300 text-zinc-700 font-bold text-xs px-3 py-2 rounded-xl transition-all dark:bg-zinc-800 dark:text-zinc-300"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>إلغاء</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        /* Standard View Row */
                        <>
                          <div className="flex-1">
                            <h5 className="font-bold text-sm text-zinc-900 dark:text-white leading-snug">{cat.name}</h5>
                            <span className="text-[10px] text-zinc-400 font-medium block mt-1">الرابط اللطيف (Slug): {cat.slug} · الترتيب: {cat.sortOrder ?? 999}</span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                            <button
                              onClick={() => handleEditCategory(cat)}
                              className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400 transition-colors"
                              title="تعديل التصنيف"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteCategory(cat.id)}
                              className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-950/20 dark:text-red-400 transition-colors"
                              title="حذف التصنيف"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-8 text-center text-zinc-500">لا توجد تصنيفات معرفة بعد.</div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'applications' && currentAdminRole === 'super_admin' && (
          <div className="animate-fade-in flex flex-col gap-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-xl font-extrabold text-zinc-900 dark:text-white">طلبات الإشراف</h3>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">لن يتمكن مقدم الطلب من دخول لوحة الإدارة حتى توافق عليه.</p>
              </div>
              <button onClick={() => void refreshAdminApplications()} className="rounded-xl border border-zinc-200 px-3 py-2 text-xs font-bold text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800">تحديث</button>
            </div>
            <div className="overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              {adminApplications.length === 0 ? (
                <div className="p-10 text-center text-sm text-zinc-500">لا توجد طلبات معلّقة حاليًا.</div>
              ) : adminApplications.map((application) => (
                <div key={application.email} className="flex flex-col gap-4 border-b border-zinc-100 p-5 last:border-0 dark:border-zinc-800 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {application.photoUrl ? <img src={application.photoUrl} alt="" className="h-11 w-11 rounded-full object-cover" /> : <div className="flex h-11 w-11 items-center justify-center rounded-full bg-zinc-100 font-bold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{(application.displayName || application.email).slice(0, 1).toUpperCase()}</div>}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-zinc-900 dark:text-white">{application.displayName || 'مستخدم Google'}</p>
                      <p className="truncate text-xs text-zinc-500" dir="ltr">{application.email}</p>
                      <p className="mt-1 text-[10px] text-zinc-400">تاريخ الطلب: {new Date(application.requestedAt).toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' })}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => void handleApproveApplication(application.email)}
                    disabled={approvingEmail === application.email}
                    className="flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
                  >
                    {approvingEmail === application.email ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    الموافقة وإضافة كمشرف
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 5: Admins Manager */}
        {activeTab === 'admins' && (
          <div className="animate-fade-in flex flex-col gap-6">
            <div>
              <h3 className="text-xl font-extrabold text-zinc-900 dark:text-white">إدارة المشرفين وصلاحيات الوصول</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">إضافة مشرفين جدد للمسجد وتحديد صلاحياتهم (مشرف عام / مشرف عادي) لحماية وتحديث محتوى الموقع.</p>
            </div>

            {/* Create Admin Form */}
            <form onSubmit={handleAddAdmin} className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl p-6 shadow-sm flex flex-col gap-4">
              <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200 flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                إضافة مشرف جديد للمسجد
              </h4>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">البريد الإلكتروني للمشرف</label>
                  <input 
                    type="email" 
                    placeholder="example@gmail.com"
                    value={newAdminEmail}
                    onChange={e => setNewAdminEmail(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">اسم المستخدم</label>
                  <input 
                    type="text" 
                    placeholder="اختياري، مثل ammar"
                    value={newAdminUsername}
                    onChange={e => setNewAdminUsername(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">كلمة المرور المؤقتة</label>
                  <input
                    type="password"
                    placeholder="12 خانة على الأقل"
                    value={newAdminPassword}
                    onChange={e => setNewAdminPassword(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                    required
                    minLength={12}
                    autoComplete="new-password"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5 dark:text-zinc-400">صلاحية الوصول</label>
                  <select
                    value={newAdminRole}
                    onChange={e => setNewAdminRole(e.target.value as any)}
                    className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  >
                    <option value="admin">مشرف (إدارة المحتوى والإعلانات)</option>
                    <option value="super_admin">مشرف عام (Super Admin)</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end mt-2">
                <button 
                  type="submit" 
                  className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-md transition-colors"
                  disabled={loading}
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري الحفظ...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      <span>إضافة المشرف الجديد</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* List Admins */}
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl overflow-hidden shadow-sm">
              <div className="p-5 border-b border-zinc-150 dark:border-zinc-800/50 flex justify-between items-center">
                <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200 flex items-center gap-2">
                  <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  المشرفون المسجلون حالياً
                </h4>
                <span className="text-[10px] bg-zinc-100 text-zinc-500 px-2 py-0.5 rounded-full font-bold dark:bg-zinc-800 dark:text-zinc-400">
                  {admins.length} مشرفين
                </span>
              </div>

              {admins.length > 0 ? (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                  {admins.map((adm) => (
                    <div key={adm.id} className="p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:bg-zinc-50/50 dark:hover:bg-zinc-800/20 transition-colors">
                      {editingAdminEmail === adm.email ? (
                        /* Inline Admin Password Editor */
                        <div className="flex-1 flex flex-col sm:flex-row gap-3 w-full">
                          <div className="flex-1">
                            <span className="text-[10px] text-emerald-600 font-bold block mb-1">تعديل كلمة مرور المشرف: ({adm.email})</span>
                            <input
                              type="password"
                              value={editingAdminPassword}
                              onChange={e => setEditingAdminPassword(e.target.value)}
                              className="w-full rounded-xl border border-emerald-500 px-3 py-2 text-xs focus:outline-none dark:bg-zinc-950 dark:text-white"
                              placeholder="كلمة المرور الجديدة (12 خانة على الأقل)"
                              minLength={12}
                              autoComplete="new-password"
                              required
                            />
                          </div>
                          <div className="flex gap-1 items-end">
                            <button
                              onClick={() => handleSaveAdminPassword(adm.email)}
                              className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3 py-2 rounded-xl transition-all"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>حفظ</span>
                            </button>
                            <button
                              onClick={() => {
                                setEditingAdminEmail(null);
                                setEditingAdminPassword('');
                              }}
                              className="flex items-center gap-1 bg-zinc-200 hover:bg-zinc-300 text-zinc-700 font-bold text-xs px-3 py-2 rounded-xl transition-all dark:bg-zinc-800 dark:text-zinc-300"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>إلغاء</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        /* Standard View Row */
                        <>
                          <div className="flex-1">
                            <div className="flex items-center gap-2">
                              <h5 className="font-bold text-sm text-zinc-900 dark:text-white leading-snug">{adm.email || 'بدون بريد'}</h5>
                              {adm.email && currentAdminEmail && adm.email.toLowerCase() === currentAdminEmail.toLowerCase() && (
                                <span className="text-[8px] bg-emerald-100 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400 px-1.5 py-0.5 rounded-full font-bold animate-pulse">أنت حالياً</span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-3 mt-1.5">
                              <span className="text-[10px] text-zinc-400 font-medium">
                                الدور: {adm.role === 'super_admin' ? 'مشرف عام (Super Admin)' : 'مشرف (Admin)'}
                              </span>
                              {adm.mustChangePassword && (
                                <span className="text-[10px] text-amber-700 bg-amber-50 dark:bg-amber-950/30 dark:text-amber-400 px-2 py-0.5 rounded-lg">
                                  يلزم تغيير كلمة المرور عند أول دخول
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                            {currentAdminRole === 'super_admin' && (
                              <button
                                onClick={() => {
                                  setEditingAdminEmail(adm.email);
                                  setEditingAdminPassword('');
                                }}
                                className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400 transition-colors"
                                title="تعديل كلمة المرور"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              onClick={() => handleDeleteAdmin(adm.email)}
                              className={`p-1.5 rounded-lg transition-colors ${
                                adm.email && currentAdminEmail && adm.email.toLowerCase() === currentAdminEmail.toLowerCase() 
                                  ? 'bg-zinc-100 text-zinc-400 cursor-not-allowed dark:bg-zinc-800 dark:text-zinc-600'
                                  : 'bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-950/20 dark:text-red-400'
                              }`}
                              title="حذف المشرف"
                              disabled={!!(adm.email && currentAdminEmail && adm.email.toLowerCase() === currentAdminEmail.toLowerCase())}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-8 text-center text-zinc-500">لا يوجد مشرفين مسجلين بعد.</div>
              )}
            </div>
          </div>
        )}

      </main>

      {/* 4. Change Password Modal (For Logged-in Admin) */}
      {isChangingPasswordModalOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in font-sans"
          onClick={() => {
            if (passwordChangeRequired) return;
            setIsChangingPasswordModalOpen(false);
            setMyNewPassword('');
            setMyConfirmPassword('');
            setMyPasswordError('');
            setMyPasswordSuccess('');
          }}
        >
          <div 
            className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/80 rounded-3xl p-6 shadow-2xl w-full max-w-md flex flex-col gap-4 relative"
            onClick={(e) => e.stopPropagation()}
          >
            {!passwordChangeRequired && (
              <button
                onClick={() => {
                  setIsChangingPasswordModalOpen(false);
                  setMyNewPassword('');
                  setMyConfirmPassword('');
                  setMyPasswordError('');
                  setMyPasswordSuccess('');
                }}
                className="absolute top-4 left-4 p-1.5 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-600 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            )}

            <div className="flex items-center gap-2 pb-2 border-b border-zinc-100 dark:border-zinc-800">
              <div className="w-8 h-8 rounded-lg bg-emerald-600/10 dark:bg-emerald-500/10 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <Key className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-extrabold text-base text-zinc-900 dark:text-white leading-snug">{passwordChangeRequired ? 'غيّر كلمة المرور المؤقتة' : 'تغيير كلمة المرور الخاصة بي'}</h3>
                <p className="text-[10px] text-zinc-400 dark:text-zinc-500 font-medium">حساب المشرف: {currentAdminEmail}</p>
              </div>
            </div>

            {myPasswordError && (
              <div className="bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/30 rounded-xl p-3 flex items-center gap-2 text-red-600 dark:text-red-400 text-xs font-bold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{myPasswordError}</span>
              </div>
            )}

            {myPasswordSuccess && (
              <div className="bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/30 rounded-xl p-3 flex items-center gap-2 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{myPasswordSuccess}</span>
              </div>
            )}

            <form onSubmit={handleSaveMyPassword} className="flex flex-col gap-4">
              <div>
                <label className="block text-xs font-bold text-zinc-500 dark:text-zinc-400 mb-1.5">كلمة المرور الجديدة</label>
                <input 
                  type="password"
                  value={myNewPassword}
                  onChange={(e) => setMyNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 dark:bg-zinc-950 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none"
                  placeholder="أدخل 12 خانة على الأقل"
                  required
                  minLength={12}
                  autoComplete="new-password"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-500 dark:text-zinc-400 mb-1.5">تأكيد كلمة المرور الجديدة</label>
                <input 
                  type="password"
                  value={myConfirmPassword}
                  onChange={(e) => setMyConfirmPassword(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 dark:bg-zinc-950 px-4 py-2.5 text-xs focus:border-emerald-600 focus:outline-none"
                  placeholder="أعد إدخال كلمة المرور الجديدة"
                  required
                  minLength={12}
                  autoComplete="new-password"
                />
              </div>

              <div className="flex gap-2.5 mt-2 border-t border-zinc-100 dark:border-zinc-800 pt-3">
                <button
                  type="submit"
                  disabled={isSavingMyPassword}
                  className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs py-2.5 rounded-xl transition-all cursor-pointer shadow-lg hover:shadow-emerald-600/10 disabled:opacity-50"
                >
                  {isSavingMyPassword ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>حفظ كلمة المرور الجديدة</span>
                </button>
                
                <button
                  type="button"
                  onClick={() => {
                    setIsChangingPasswordModalOpen(false);
                    setMyNewPassword('');
                    setMyConfirmPassword('');
                    setMyPasswordError('');
                    setMyPasswordSuccess('');
                  }}
                  className="bg-zinc-150 hover:bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-300 font-bold text-xs px-5 py-2.5 rounded-xl transition-all cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating Accessibility Widget */}
      <AccessibilityWidget />

    </div>
  );
}
