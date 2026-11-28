export interface CloudflareBindings {
  DB?: D1Database;
  MEDIA?: R2Bucket;
}

/** Resolve Workers bindings only when running in the Cloudflare runtime. */
export async function getCloudflareBindings(): Promise<CloudflareBindings> {
  try {
    const workers = await import('cloudflare:workers' as string);
    return (workers.env || {}) as CloudflareBindings;
  } catch {
    return {};
  }
}
