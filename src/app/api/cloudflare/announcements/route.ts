import { getCloudflareBindings } from '@/lib/cloudflareEnv';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const env = await getCloudflareBindings();
    if (!env.DB) return Response.json({ error: 'D1 is not bound' }, { status: 503 });
    const { results } = await env.DB.prepare('SELECT payload FROM announcements WHERE is_active = 1 ORDER BY created_at DESC').all<{ payload: string }>();
    return Response.json((results || []).map((row) => JSON.parse(row.payload)), { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } });
  } catch {
    return Response.json({ error: 'Cloudflare D1 is not available in this runtime' }, { status: 503 });
  }
}
