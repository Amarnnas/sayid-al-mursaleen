import type { Metadata } from 'next'
import { permanentRedirect } from 'next/navigation'
import { getLectureBySlugOrId, getLectures, getCategories, getGeneralSettings, getPrayerSettings, getYouTubeThumbnail } from '../../../lib/d1/db'
import LectureDetailClient from './client-page'

type Props = {
  params: Promise<{ slug: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const decodedSlug = decodeURIComponent(slug)
  const lecture = await getLectureBySlugOrId(decodedSlug)

  if (!lecture) {
    return { title: 'محاضرة - مسجد سيد المرسلين' }
  }

  const thumbnail = lecture.thumbnailUrl || (lecture.youtubeUrl ? getYouTubeThumbnail(lecture.youtubeUrl) : '')
  const canonicalSlug = lecture.shortSlug || lecture.slug || lecture.id

  return {
    title: lecture.sheikh ? `${lecture.title} - ${lecture.sheikh}` : lecture.title,
    description: lecture.description?.slice(0, 160) || (lecture.sheikh ? `محاضرة للشيخ ${lecture.sheikh} من مسجد سيد المرسلين` : `مادة منشورة على موقع مسجد سيد المرسلين: ${lecture.title}`),
    alternates: {
      canonical: `https://sayid-al-mursaleen.vercel.app/l/${canonicalSlug}`,
    },

    openGraph: {
      title: lecture.title,
      description: lecture.description?.slice(0, 200) || (lecture.sheikh ? `محاضرة للشيخ ${lecture.sheikh}` : `مادة منشورة على موقع مسجد سيد المرسلين: ${lecture.title}`),
      type: 'article',
      locale: 'ar_AR',
      siteName: 'مسجد سيد المرسلين',
      url: `https://sayid-al-mursaleen.vercel.app/l/${canonicalSlug}`,
      images: thumbnail ? [{ url: thumbnail, width: 1200, height: 630, alt: lecture.title }] : [],
    },
    twitter: {
      card: 'summary_large_image',
      title: lecture.title,
      description: lecture.description?.slice(0, 200) || (lecture.sheikh ? `محاضرة للشيخ ${lecture.sheikh}` : `مادة منشورة على موقع مسجد سيد المرسلين: ${lecture.title}`),
      images: thumbnail ? [thumbnail] : [],
    },
  }
}

export default async function LecturePage({ params }: Props) {
  const { slug } = await params
  const decodedSlug = decodeURIComponent(slug)

  const [lecture, general, allLectures, cats, pray] = await Promise.all([
    getLectureBySlugOrId(decodedSlug),
    getGeneralSettings().catch(() => null),
    getLectures().catch(() => []),
    getCategories().catch(() => []),
    getPrayerSettings().catch(() => null),
  ])

  // 308 redirect to /l/shortSlug if the incoming slug doesn't match the lecture's short slug
  if (lecture?.shortSlug && decodedSlug !== lecture.shortSlug) {
    permanentRedirect(`/l/${lecture.shortSlug}`)
  }

  let structuredData = null
  if (lecture) {
    const isVideo = !!lecture.youtubeUrl
    const videoThumbnail = lecture.thumbnailUrl || (lecture.youtubeUrl ? getYouTubeThumbnail(lecture.youtubeUrl) : '')
    structuredData = {
      '@context': 'https://schema.org',
      '@type': isVideo ? 'VideoObject' : 'AudioObject',
      name: lecture.title,
      description: lecture.description || '',
      ...(lecture.sheikh?.trim() ? { author: { '@type': 'Person', name: lecture.sheikh.trim() } } : {}),
      dateCreated: new Date(lecture.createdAt).toISOString(),
      ...(isVideo ? { thumbnailUrl: videoThumbnail, contentUrl: lecture.youtubeUrl } : {}),
      ...(lecture.mp3Url ? { contentUrl: lecture.mp3Url } : {}),
    }
  }

  return (
    <>
      {structuredData && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
      )}
      <LectureDetailClient
        initialLecture={lecture}
        initialGeneralSettings={general}
        initialCategories={cats}
        initialPrayerSettings={pray}
        initialAllLectures={allLectures}
        slug={decodedSlug}
      />
    </>
  )
}
