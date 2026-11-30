import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function proxy(request: NextRequest): Promise<Response> {
  const worker = process.env.NEXT_PUBLIC_MEDIA_WORKER_URL?.replace(/\/+$/, '');
  if (!worker) return Response.json({ ok: false, error: 'واجهة D1 غير مهيأة.' }, { status: 503 });

  const requestUrl = new URL(request.url);
  const suffix = requestUrl.pathname.replace(/^\/api\/d1\/?/, '');
  if (!suffix || suffix.split('/').some((segment) => segment === '..')) {
    return Response.json({ ok: false, error: 'المسار غير صالح.' }, { status: 400 });
  }
  const method = request.method.toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method)) {
    return Response.json({ ok: false, error: 'طريقة الطلب غير مدعومة.' }, { status: 405 });
  }
  if (['POST', 'PUT', 'DELETE'].includes(method)) {
    const origin = request.headers.get('Origin');
    if (origin && origin !== requestUrl.origin) {
      return Response.json({ ok: false, error: 'مصدر الطلب غير مسموح.' }, { status: 403 });
    }
  }

  let upstream: Response;
  try {
    const headers = new Headers();
    for (const name of ['Accept', 'Content-Type', 'Cookie']) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    upstream = await fetch(`${worker}/d1/${suffix}${requestUrl.search}`, {
      method,
      headers,
      body: ['GET', 'HEAD', 'OPTIONS'].includes(method) ? undefined : await request.arrayBuffer(),
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return Response.json({ ok: false, error: 'تعذر الاتصال بخدمة D1.' }, { status: 502 });
  }
  const responseHeaders = new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
  });
  const cookie = upstream.headers.get('Set-Cookie');
  if (cookie) responseHeaders.set('Set-Cookie', cookie);
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
