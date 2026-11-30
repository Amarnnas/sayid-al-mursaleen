import { describe, expect, it } from 'vitest';
import { handleD1Api } from '../src/d1Api';
import type { Env } from '../src/index';

const admin = {
  email: 'admin@example.com',
  username: 'admin',
  role: 'admin' as const,
  password_hash: null,
  password_salt: null,
  password_iterations: null,
  password_algorithm: null,
  must_change_password: 0,
  firebase_allowed: 0,
  created_at: 1,
};

function makeEnv(): Env {
  const DB = {
    prepare: () => ({
      bind: () => ({
        first: async () => admin,
      }),
    }),
  } as unknown as D1Database;
  return {
    DB,
    R2_ACCOUNT_ID: 'test-account',
    R2_ACCESS_KEY_ID: 'test-access-key',
    R2_SECRET_ACCESS_KEY: 'test-secret-key',
    R2_BUCKET_NAME: 'test-bucket',
  } as Env;
}

function uploadRequest(file: { filename: string; contentType: string; size: number }, authenticated = true) {
  return new Request('https://worker.example.com/d1/media/upload-url', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authenticated ? { Cookie: 'sayid_session=test-session' } : {}),
    },
    body: JSON.stringify(file),
  });
}

describe('D1-authorized R2 image uploads', () => {
  it('keeps authenticated audio uploads on the existing R2 audio path', async () => {
    const response = await handleD1Api(
      uploadRequest({ filename: 'lecture.mp3', contentType: 'audio/mpeg', size: 1024 }),
      makeEnv(),
    );

    expect(response.status).toBe(200);
    const body = await response.json() as { key: string };
    expect(body.key).toMatch(/^media\/audio\/[0-9a-f-]+\.mp3$/);
  });

  it('issues a public R2 upload URL for a supported image', async () => {
    const response = await handleD1Api(
      uploadRequest({ filename: 'poster.webp', contentType: 'image/webp', size: 1024 }),
      makeEnv(),
    );

    expect(response.status).toBe(200);
    const body = await response.json() as { key: string; uploadUrl: string; publicUrl: string };
    expect(body.key).toMatch(/^media\/images\/[0-9a-f-]+\.webp$/);
    expect(body.uploadUrl).toContain('https://test-account.r2.cloudflarestorage.com/');
    expect(body.publicUrl).toBe(`https://worker.example.com/media/${body.key}`);
  });

  it('rejects mismatched image extensions and MIME types', async () => {
    const response = await handleD1Api(
      uploadRequest({ filename: 'poster.jpg', contentType: 'image/png', size: 1024 }),
      makeEnv(),
    );

    expect(response.status).toBe(415);
  });

  it('enforces the image upload size limit', async () => {
    const response = await handleD1Api(
      uploadRequest({ filename: 'poster.png', contentType: 'image/png', size: 10 * 1024 * 1024 + 1 }),
      makeEnv(),
    );

    expect(response.status).toBe(413);
  });

  it('requires an authenticated admin session', async () => {
    const response = await handleD1Api(
      uploadRequest({ filename: 'poster.jpg', contentType: 'image/jpeg', size: 1024 }, false),
      makeEnv(),
    );

    expect(response.status).toBe(401);
  });
});
