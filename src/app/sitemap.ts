import { MetadataRoute } from 'next';
import { getCategories, getLectures } from '../lib/d1/db';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = 'https://sayid-al-mursaleen.vercel.app';

  const [lectures, categories] = await Promise.all([
    getLectures().catch(() => []),
    getCategories().catch(() => []),
  ]);

  const lectureUrls = lectures.map((lec) => ({
    url: `${baseUrl}/l/${lec.shortSlug || lec.slug || lec.id}`,
    changeFrequency: 'monthly' as const,
    priority: 0.8,
  }));

  const categoryUrls = categories.map((cat) => ({
    url: `${baseUrl}/category/${cat.slug || cat.id}`,
    changeFrequency: 'weekly' as const,
    priority: 0.7,
  }));

  return [
    {
      url: baseUrl,
      changeFrequency: 'daily' as const,
      priority: 1.0,
    },
    ...categoryUrls,
    ...lectureUrls,
  ];
}
