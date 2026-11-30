'use client'

import React, { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getLectures,
  getLectureBySlugOrId,
  getCategories,
  incrementLectureViews,
  incrementLectureDownloads,
  getYouTubeId,
  getYouTubeThumbnail,
  getGeneralSettings,
  getPrayerSettings
} from '../../../lib/d1/db'
import { Lecture, Category, GeneralSettings, PrayerSettings } from '../../../lib/types'
import {
  ARCHIVE_AUDIO_EXTENSIONS,
  getFileExtension
} from '../../../lib/archiveUpload'
import {
  ArrowRight,
  User,
  Calendar,
  Eye,
  Music,
  Radio,
  Compass,
  Loader2,
  AlertCircle,
  Share2,
  Play
} from 'lucide-react'
import Link from 'next/link'
import AccessibilityWidget from '../../../components/AccessibilityWidget'
import ThemeToggle from '../../../components/ThemeToggle'
import Toast from '../../../components/Toast'

type Props = {
  initialLecture: Lecture | null
  initialGeneralSettings: GeneralSettings | null
  initialCategories: Category[]
  initialPrayerSettings: PrayerSettings | null
  initialAllLectures: Lecture[]
  slug: string
}

type MediaSource = 'archive' | 'youtube' | 'none'

const isAudioArchiveUrl = (url: string): boolean =>
  ARCHIVE_AUDIO_EXTENSIONS.includes(getFileExtension((url || '').split('?')[0]))

export default function LectureDetailClient({
  initialLecture,
  initialGeneralSettings,
  initialCategories,
  initialPrayerSettings,
  initialAllLectures,
  slug
}: Props) {
  const router = useRouter()
  const [generalSettings, setGeneralSettings] = useState<GeneralSettings | null>(initialGeneralSettings)
  const [prayerSettings, setPrayerSettings] = useState<PrayerSettings | null>(initialPrayerSettings)
  const [lecture, setLecture] = useState<Lecture | null>(initialLecture)
  const [categories, setCategories] = useState<Category[]>(initialCategories)
  const [suggestedLectures, setSuggestedLectures] = useState<Lecture[]>([])
  const [loading, setLoading] = useState(!initialLecture)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [playbackMode, setPlaybackMode] = useState<'video' | 'audio'>('video')
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  // Per-lecture playback override after an archive failure ('youtube' | 'none').
  const [sourceOverride, setSourceOverride] = useState<{ id: string; mode: 'youtube' | 'none' } | null>(null)

  const initialLoadDone = useRef(false)

  const handleArchiveMediaError = () => {
    if (!lecture) return
    if (getYouTubeId(lecture.youtubeUrl)) {
      // Primary archive source failed -> transparent fallback to YouTube.
      setSourceOverride({ id: lecture.id, mode: 'youtube' })
    } else {
      // No fallback available; show a clear error state without looping.
      setSourceOverride({ id: lecture.id, mode: 'none' })
    }
  }

  // Derived media source: archive is primary, YouTube is the fallback, and an
  // override (set on playback error) wins for the current lecture only.
  const mediaSource: MediaSource = sourceOverride && sourceOverride.id === lecture?.id
    ? sourceOverride.mode
    : lecture?.archiveUrl && (!isAudioArchiveUrl(lecture.archiveUrl) || !getYouTubeId(lecture.youtubeUrl))
      ? 'archive'
      : lecture?.youtubeUrl
        ? 'youtube'
        : 'none'

  useEffect(() => {
    if (initialLecture && !initialLoadDone.current) {
      initialLoadDone.current = true
      const currentCategoryIds = initialLecture.categoryIds || []
      const related = initialAllLectures.filter((l) => {
        if (l.id === initialLecture.id) return false
        if (currentCategoryIds.length > 0 && l.categoryIds) {
          return l.categoryIds.some((catId) => currentCategoryIds.includes(catId))
        }
        return false
      })
      setSuggestedLectures(
        related.length > 0
          ? related.slice(0, 4)
          : initialAllLectures.filter((l) => l.id !== initialLecture.id).slice(0, 4)
      )
      return
    }

    const loadPageData = async () => {
      try {
        const currentLecture = await getLectureBySlugOrId(slug)

        if (!currentLecture) {
          setError('المحاضرة المطلوبة غير موجودة.')
          try {
            const gen = await getGeneralSettings()
            const pray = await getPrayerSettings()
            const cats = await getCategories()
            setGeneralSettings(gen)
            setPrayerSettings(pray)
            setCategories(cats)
          } catch (layoutErr) {
            console.error("Error loading layout settings on error state:", layoutErr)
          }
          setLoading(false)
          return
        }

        setLecture(currentLecture)

        const [gen, pray, cats, allLectures] = await Promise.all([
          getGeneralSettings().catch(() => null),
          getPrayerSettings().catch(() => null),
          getCategories().catch(() => []),
          getLectures().catch(() => [])
        ])

        if (gen) setGeneralSettings(gen)
        if (pray) setPrayerSettings(pray)
        setCategories(cats)

        const viewedStorageKey = `saed_viewed_${currentLecture.id}`
        const lastViewed = localStorage.getItem(viewedStorageKey)
        const now = Date.now()
        const oneDayMs = 24 * 60 * 60 * 1000

        if (!lastViewed || now - parseInt(lastViewed) > oneDayMs) {
          await incrementLectureViews(currentLecture.id)
          localStorage.setItem(viewedStorageKey, now.toString())
          currentLecture.views = (currentLecture.views || 0) + 1
        }

        const currentCategoryIds = currentLecture.categoryIds || []
        const related = allLectures.filter((l) => {
          if (l.id === currentLecture.id) return false
          if (currentCategoryIds.length > 0 && l.categoryIds) {
            return l.categoryIds.some((catId) => currentCategoryIds.includes(catId))
          }
          return false
        })

        if (related.length === 0) {
          setSuggestedLectures(allLectures.filter((l) => l.id !== currentLecture.id).slice(0, 4))
        } else {
          setSuggestedLectures(related.slice(0, 4))
        }
      } catch (e) {
        console.error('Error loading watch page details:', e)
        setError('حدث خطأ أثناء تحميل تفاصيل المحاضرة.')
      } finally {
        setLoading(false)
      }
    }

    loadPageData()
  }, [slug, initialLecture, initialAllLectures])

  const handleDownloadMedia = async () => {
    if (!lecture) return
    const source = lecture.archiveUrl || lecture.mp3Url
    if (!source) return
    setDownloading(true)
    setToast(null)
    try {
      await incrementLectureDownloads(lecture.id)
      setLecture(prev => prev ? { ...prev, downloads: (prev.downloads || 0) + 1 } : null)

      const cleanBase = lecture.title.replace(/[\\/:*?"<>|]/g, '')
      const path = source.split('?')[0]
      const dotIndex = path.lastIndexOf('.')
      const ext = dotIndex > -1 ? path.slice(dotIndex).toLowerCase() : ''
      const safeExt = /^\.[a-z0-9]{2,5}$/.test(ext) ? ext : '.mp3'
      const safeFilename = `${cleanBase}${safeExt}`
      const downloadUrl = `/api/download?url=${encodeURIComponent(source)}&filename=${encodeURIComponent(safeFilename)}`

      const link = document.createElement('a')
      link.href = downloadUrl
      link.setAttribute('download', safeFilename)
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    } catch (e) {
      console.error(e)
      setToast({ message: 'تعذر تحميل الملف', type: 'error' })
    } finally {
      setDownloading(false)
    }
  }

  const handleShare = async () => {
    if (!lecture) return
    setSharing(true)
    try {
      const shortId = lecture.shortSlug || lecture.slug || lecture.id
      const shareUrl = `${window.location.origin}/l/${shortId}`
      const shareText = `🎙 ${lecture.title}\n👤 ${lecture.sheikh}\n📖 منصة مسجد سيد المرسلين\n🔗 ${shareUrl}`

      if (typeof navigator !== 'undefined' && 'share' in navigator) {
        await navigator.share({
          title: lecture.title,
          text: shareText,
          url: shareUrl,
        })
        return
      }
      const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`
      window.open(whatsappUrl, '_blank', 'noopener')
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      if (!lecture) return
      const shortId = lecture.shortSlug || lecture.slug || lecture.id
      const shareUrl = `${window.location.origin}/l/${shortId}`
      const shareText = `🎙 ${lecture.title}\n👤 ${lecture.sheikh}\n📖 منصة مسجد سيد المرسلين\n🔗 ${shareUrl}`
      const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`
      window.open(whatsappUrl, '_blank', 'noopener')
    } finally {
      setSharing(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 dark:bg-zinc-950">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent"></div>
          <span className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">جاري تحميل المحاضرة...</span>
        </div>
      </div>
    )
  }

  const videoId = lecture ? getYouTubeId(lecture.youtubeUrl) : ''
  const audioSource = lecture
    ? lecture.r2Url || lecture.audioUrl || lecture.mp3Url ||
      (lecture.archiveUrl && isAudioArchiveUrl(lecture.archiveUrl) ? lecture.archiveUrl : '')
    : ''
  const canSwitchPlaybackMode = Boolean(videoId && audioSource)
  const gen = generalSettings || {
    mosqueName: "مسجد سيد المرسلين",
    logoUrl: "/logo.png",
    description: "",
    contactPhone: "",
    whatsappLink: "",
    facebookLink: "",
    youtubeChannel: "",
    liveStreamUrl: "",
    tiktokLink: ""
  }

  const formatDate = (timestamp: number) => {
    const date = new Date(timestamp)
    return date.toLocaleDateString('ar-EG', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  }

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 dark:bg-zinc-950 font-sans antialiased text-zinc-900 dark:text-zinc-100 transition-colors duration-300">

      {/* Header */}
      <header className="sticky top-0 z-40 w-full border-b border-zinc-200/50 bg-white/80 dark:border-zinc-900/50 dark:bg-zinc-950/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 md:px-6">
          <Link href="/" className="flex items-center gap-3">
            {gen.logoUrl ? (
              <img
                src={gen.logoUrl}
                alt="Logo"
                className="h-10 w-10 object-contain rounded-xl bg-white p-1 dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 shadow-sm"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-600 text-white dark:bg-emerald-500 shadow-md">
                <Compass className="w-5 h-5" />
              </div>
            )}
            <div>
              <h1 className="text-lg font-bold text-zinc-900 dark:text-white leading-tight">
                {gen.mosqueName}
              </h1>
              <p className="text-[10px] text-zinc-400 dark:text-zinc-500 font-medium">البوابة الإلكترونية</p>
            </div>
          </Link>

          <div className="flex items-center gap-3">
            {gen.liveStreamUrl && (
              <a
                href={gen.liveStreamUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold px-3 py-1.5 rounded-full shadow-md animate-pulse"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>البث المباشر</span>
              </a>
            )}

            <ThemeToggle />

            <Link
              href="/"
              className="flex items-center gap-1.5 border border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900 text-zinc-600 dark:text-zinc-300 text-xs font-semibold px-4 py-2 rounded-xl transition-all"
            >
              <ArrowRight className="w-3.5 h-3.5 text-emerald-600" />
              <span>رجوع</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="mx-auto w-full max-w-6xl px-4 py-6 md:py-10 md:px-6 flex-1 flex flex-col lg:flex-row gap-8">

        {error || !lecture ? (
          <div className="flex-1 flex flex-col items-center justify-center py-12 px-4">
            <div className="flex flex-col items-center gap-4 text-center w-full max-w-md bg-white dark:bg-zinc-900 p-8 rounded-3xl border border-zinc-200/50 dark:border-zinc-800/50 shadow-lg animate-fade-in">
              <AlertCircle className="w-12 h-12 text-red-500" />
              <h2 className="text-xl font-bold text-zinc-900 dark:text-white">عذراً، حدث خطأ</h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">{error || 'لم نتمكن من العثور على المحاضرة المطلوبة.'}</p>
              <button
                onClick={() => router.push('/')}
                className="mt-4 flex items-center gap-2 bg-emerald-600 text-white font-bold text-sm px-6 py-2.5 rounded-2xl hover:bg-emerald-700 transition-colors"
              >
                <ArrowRight className="w-4 h-4" />
                <span>العودة للرئيسية</span>
              </button>
            </div>
          </div>
        ) : (
          /* Left Side: Video Player & Details */
          <div className="flex-1 flex flex-col gap-6">

            {canSwitchPlaybackMode && (
              <button
                type="button"
                onClick={() => setPlaybackMode(mode => mode === 'video' ? 'audio' : 'video')}
                aria-pressed={playbackMode === 'audio'}
                className="flex w-fit items-center gap-2 self-end rounded-xl border border-emerald-600/30 bg-white px-4 py-2.5 text-sm font-bold text-emerald-700 shadow-sm transition-colors hover:bg-emerald-50 dark:bg-zinc-900 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
              >
                {playbackMode === 'video' ? <Music className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                <span>{playbackMode === 'video' ? 'الاستماع صوتيًا' : 'مشاهدة الفيديو'}</span>
              </button>
            )}

            {/* Cinema Player Container — Archive primary with YouTube fallback */}
            <div className="relative aspect-video w-full overflow-hidden rounded-3xl bg-black shadow-xl border border-zinc-200/20 dark:border-zinc-800/40">
              {playbackMode === 'audio' && audioSource ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-gradient-to-b from-zinc-900 via-zinc-950 to-black p-6">
                  <Music className="h-12 w-12 text-emerald-500" />
                  <p className="text-sm font-bold text-white">{lecture.title}</p>
                  <audio
                    key={`${lecture.id}-stored-audio`}
                    src={audioSource}
                    controls
                    autoPlay
                    preload="metadata"
                    className="w-full max-w-md"
                  >
                    متصفحك لا يدعم تشغيل الصوت.
                  </audio>
                </div>
              ) : mediaSource === 'archive' && lecture.archiveUrl ? (
                isAudioArchiveUrl(lecture.archiveUrl) ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-gradient-to-b from-zinc-900 via-zinc-950 to-black p-6">
                    <Music className="w-12 h-12 text-emerald-500" />
                    <audio
                      key={`${lecture.id}-archive-audio`}
                      src={lecture.archiveUrl}
                      controls
                      autoPlay
                      preload="metadata"
                      onError={handleArchiveMediaError}
                      className="w-full max-w-md"
                    >
                      متصفحك لا يدعم تشغيل الصوت.
                    </audio>
                  </div>
                ) : (
                  <video
                    key={`${lecture.id}-archive-video`}
                    src={lecture.archiveUrl}
                    controls
                    autoPlay
                    preload="metadata"
                    onError={handleArchiveMediaError}
                    className="absolute inset-0 h-full w-full"
                  >
                    متصفحك لا يدعم تشغيل الفيديو.
                  </video>
                )
              ) : videoId ? (
                <iframe
                  src={`https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0`}
                  title={lecture.title}
                  frameBorder="0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  className="absolute inset-0 h-full w-full"
                ></iframe>
              ) : (
                <div className="absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-2 text-zinc-400">
                  <AlertCircle className="w-12 h-12 mb-1" />
                  {mediaSource === 'none' && (lecture.archiveUrl || lecture.youtubeUrl)
                    ? 'تعذر تشغيل الوسائط من المصادر المتاحة حاليًا. حاول تحديث الصفحة.'
                    : 'لا توجد وسائط متاحة لهذه المحاضرة.'}
                </div>
              )}
            </div>

            {/* Lecture Meta Details Card */}
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200/50 dark:border-zinc-800/50 rounded-3xl p-6 shadow-sm flex flex-col gap-4">

              {/* Title & Sheikh */}
              <div>
                <h2 className="text-xl md:text-2xl font-black text-zinc-900 dark:text-white leading-snug">
                  {lecture.title}
                </h2>

                <div className="flex flex-wrap items-center gap-4 mt-3 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    <User className="w-4 h-4 text-emerald-600 dark:text-emerald-500" />
                    <span className="font-bold text-zinc-700 dark:text-zinc-300">{lecture.sheikh}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-500" />
                    <span>{formatDate(lecture.createdAt)}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Eye className="w-4 h-4 text-emerald-600 dark:text-emerald-500" />
                    <span>{lecture.views || 0} مشاهدة</span>
                  </span>
                </div>
              </div>

              {/* Categories */}
              {lecture.categoryIds && lecture.categoryIds.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800/60">
                  {lecture.categoryIds.map(cId => {
                    const cat = categories.find(c => c.id === cId)
                    return cat ? (
                      <span key={cId} className="text-xs bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400 px-3 py-1 rounded-full font-bold">
                        {cat.name}
                      </span>
                    ) : null
                  })}
                </div>
              )}

              {/* Description */}
              <div className="pt-4 border-t border-zinc-100 dark:border-zinc-800/60">
                <h4 className="font-bold text-sm text-zinc-800 dark:text-zinc-200 mb-2">الوصف والملخص:</h4>
                <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-300 whitespace-pre-wrap">
                  {lecture.description || 'لا يوجد وصف متاح لهذه المحاضرة.'}
                </p>
              </div>

              {/* Action Buttons Row */}
              <div className="pt-4 border-t border-zinc-100 dark:border-zinc-800/60 mt-2 flex flex-col sm:flex-row gap-3">
                {(lecture.archiveUrl || lecture.mp3Url) && (
                  <button
                    onClick={handleDownloadMedia}
                    disabled={downloading}
                    className="flex-1 flex items-center justify-center gap-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 px-6 rounded-2xl shadow-lg hover:shadow-emerald-600/20 active:scale-99 transition-all cursor-pointer text-base md:text-lg"
                  >
                    {downloading ? (
                      <Loader2 className="w-6 h-6 animate-spin" />
                    ) : (
                      <Music className="w-5.5 h-5.5" />
                    )}
                    <span>
                      {lecture.archiveUrl && !isAudioArchiveUrl(lecture.archiveUrl)
                        ? 'تحميل الفيديو'
                        : 'تحميل الصوت MP3'}
                    </span>
                    <span className="text-xs font-normal opacity-85">({lecture.downloads || 0} تحميل)</span>
                  </button>
                )}

                <button
                  onClick={handleShare}
                  disabled={sharing}
                  className="w-full flex items-center justify-center gap-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-4 px-6 rounded-2xl shadow-lg hover:shadow-emerald-600/20 active:scale-99 transition-all cursor-pointer text-base md:text-lg"
                >
                  {sharing ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : (
                    <Share2 className="w-5.5 h-5.5" />
                  )}
                  <span>🔗 مشاركة المحاضرة</span>
                </button>
              </div>

            </div>

          </div>
        )}

        {/* Right Side: Suggested Lectures */}
        <div className="w-full lg:w-80 shrink-0 flex flex-col gap-5">
          <h3 className="text-base font-extrabold text-zinc-950 dark:text-white flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2.5">
            <span className="w-2 h-5 bg-emerald-600 dark:bg-emerald-500 rounded-full"></span>
            محاضرات مقترحة
          </h3>

          {suggestedLectures.length > 0 ? (
            <div className="flex flex-col gap-4">
              {suggestedLectures.map((lec) => {
                return (
                  <Link
                    href={`/l/${lec.shortSlug || lec.slug || lec.id}`}
                    key={lec.id}
                    className="group flex gap-3 overflow-hidden rounded-2xl border border-zinc-200/50 bg-white p-2.5 shadow-sm hover:shadow-md transition-all dark:border-zinc-800/50 dark:bg-zinc-900 hover:-translate-y-0.5"
                  >
                    {/* Thumbnail */}
                    <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-xl bg-zinc-800">
                      {lec.thumbnailUrl || getYouTubeThumbnail(lec.youtubeUrl) ? (
                        <img
                          src={lec.thumbnailUrl || getYouTubeThumbnail(lec.youtubeUrl)}
                          alt={lec.title}
                          className="h-full w-full object-cover transform group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-emerald-950/60">
                          <Music className="w-6 h-6 text-emerald-500" />
                        </div>
                      )}
                    </div>
                    {/* Details */}
                    <div className="flex flex-col justify-between py-0.5">
                      <h4 className="text-xs font-bold leading-snug text-zinc-900 group-hover:text-emerald-700 dark:text-zinc-100 dark:group-hover:text-emerald-400 transition-colors line-clamp-2">
                        {lec.title}
                      </h4>
                      <div className="text-[10px] text-zinc-400 dark:text-zinc-500 mt-1">
                        <span className="block font-medium">{lec.sheikh}</span>
                        <span className="block mt-0.5">{lec.views || 0} مشاهدة</span>
                      </div>
                    </div>
                  </Link>
                )
              })}
            </div>
          ) : (
            <p className="text-xs text-zinc-500 text-center py-6">لا توجد محاضرات مقترحة حالياً.</p>
          )}
        </div>

      </main>

      {/* Footer */}
      <footer className="bg-white dark:bg-zinc-950 border-t border-zinc-200/50 dark:border-zinc-900/50 mt-12">
        <div className="mx-auto max-w-6xl px-4 py-8 text-center text-[10px] text-zinc-400 dark:text-zinc-500">
          <p>جميع الحقوق محفوظة لمسجد سيد المرسلين © {new Date().getFullYear()}</p>
        </div>
      </footer>

      {/* Floating Accessibility Controls for Elderly */}
      <AccessibilityWidget />

      {/* Toast Overlay */}
      {toast && (
        <div className="fixed bottom-5 left-5 z-50 max-w-sm w-full px-4 md:px-0">
          <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />
        </div>
      )}
    </div>
  )
}
