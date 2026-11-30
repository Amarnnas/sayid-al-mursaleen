import { getCategories, getLectures } from '../../lib/d1/db';

const baseUrl = 'https://sayid-al-mursaleen.vercel.app';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [categories, lectures] = await Promise.all([
    getCategories().catch(() => []),
    getLectures().catch(() => []),
  ]);

  const categoryLinks = categories
    .map((category) => `- [${category.name}](${baseUrl}/category/${encodeURIComponent(category.slug || category.id)})`)
    .join('\n');
  const lectureLinks = lectures
    .slice(0, 50)
    .map((lecture) => `- [${lecture.title}](${baseUrl}/l/${encodeURIComponent(lecture.shortSlug || lecture.slug || lecture.id)})`)
    .join('\n');

  const body = `# مسجد سيد المرسلين

> الموقع الرسمي لمسجد سيد المرسلين، ويضم الخطب والدروس والتلاوات المنشورة، ومواقيت الصلاة والإعلانات.

## معلومات الموقع
- الاسم: مسجد سيد المرسلين
- اللغة الأساسية: العربية
- الموقع: ${baseUrl}
- قناة YouTube: https://www.youtube.com/@OfficialSydAL-Mursalin
- خريطة الموقع: ${baseUrl}/sitemap.xml

## التصنيفات
${categoryLinks || '- تصفح المحتوى من الصفحة الرئيسية.'}

## مواد منشورة حديثاً
${lectureLinks || '- لا تتوفر حالياً قائمة مواد.'}
`;

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=900, s-maxage=900',
    },
  });
}
