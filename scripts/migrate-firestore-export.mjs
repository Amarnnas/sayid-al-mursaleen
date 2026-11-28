#!/usr/bin/env node
import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));
const apply = args.includes('--apply');
const dbName = process.env.CLOUDFLARE_D1_DATABASE || 'sayid-al-mursaleen';
if (!file) {
  console.error('Usage: node scripts/migrate-firestore-export.mjs <firestore-export.json> [--apply]');
  process.exit(2);
}

const parsed = JSON.parse(await readFile(file, 'utf8'));
const collections = parsed.collections || parsed;
const names = ['settings', 'categories', 'lectures', 'announcements', 'admins'];
const docs = Object.fromEntries(names.map((name) => [name, normalizeCollection(collections[name]) ]));

function normalizeCollection(value) {
  if (Array.isArray(value)) return value.map((item) => ({ ...item, id: String(item.id ?? item.documentId ?? '') }));
  if (value && typeof value === 'object') return Object.entries(value).map(([id, item]) => ({ id, ...item }));
  return [];
}
function esc(value) { return String(value ?? '').replaceAll("'", "''"); }
function num(value, fallback = 0) { const result = Number(value); return Number.isFinite(result) ? result : fallback; }
function json(value) { return esc(JSON.stringify(value)); }

const statements = [];
for (const [id, value] of docs.settings.map((item) => [item.id || item.key, item])) {
  if (!id) continue;
  statements.push(`INSERT INTO settings(id,payload,updated_at) VALUES('${esc(id)}','${json(value)}',${num(value.updatedAt, Date.now())}) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at;`);
}
for (const item of docs.categories) {
  if (!item.id) continue;
  statements.push(`INSERT INTO categories(id,name,slug,sort_order,created_at,payload) VALUES('${esc(item.id)}','${esc(item.name)}','${esc(item.slug)}',${num(item.sortOrder,999)},${num(item.createdAt)},'${json(item)}') ON CONFLICT(id) DO UPDATE SET name=excluded.name,slug=excluded.slug,sort_order=excluded.sort_order,created_at=excluded.created_at,payload=excluded.payload;`);
}
for (const item of docs.lectures) {
  if (!item.id) continue;
  statements.push(`INSERT INTO lectures(id,title,slug,short_slug,created_at,views,downloads,audio_key,archive_url,payload) VALUES('${esc(item.id)}','${esc(item.title)}','${esc(item.slug)}','${esc(item.shortSlug)}',${num(item.createdAt)},${num(item.views)},${num(item.downloads)},'${esc(item.audioKey)}','${esc(item.archiveUrl)}','${json(item)}') ON CONFLICT(id) DO UPDATE SET title=excluded.title,slug=excluded.slug,short_slug=excluded.short_slug,created_at=excluded.created_at,views=excluded.views,downloads=excluded.downloads,audio_key=excluded.audio_key,archive_url=excluded.archive_url,payload=excluded.payload;`);
  if (item.shortSlug) statements.push(`INSERT INTO short_links(slug,lecture_id,created_at) VALUES('${esc(item.shortSlug)}','${esc(item.id)}',${num(item.createdAt)}) ON CONFLICT(slug) DO UPDATE SET lecture_id=excluded.lecture_id;`);
}
for (const item of docs.announcements) {
  if (!item.id) continue;
  statements.push(`INSERT INTO announcements(id,title,created_at,is_active,payload) VALUES('${esc(item.id)}','${esc(item.title)}',${num(item.createdAt)},${item.isActive === false ? 0 : 1},'${json(item)}') ON CONFLICT(id) DO UPDATE SET title=excluded.title,created_at=excluded.created_at,is_active=excluded.is_active,payload=excluded.payload;`);
}
for (const item of docs.admins) {
  const id = String(item.id || item.email || '').toLowerCase();
  if (!id) continue;
  statements.push(`INSERT INTO admins(id,email,role,created_at,payload) VALUES('${esc(id)}','${esc(item.email || id)}','${esc(item.role || 'admin')}',${num(item.createdAt)},'${json(item)}') ON CONFLICT(id) DO UPDATE SET email=excluded.email,role=excluded.role,created_at=excluded.created_at,payload=excluded.payload;`);
}

console.log('Firestore export preview (read only)');
console.table(Object.entries(docs).map(([collection, records]) => ({ collection, records: records.length })));
console.log(`Prepared ${statements.length} idempotent SQL statements; D1 rows will retain all source fields in payload JSON.`);
if (!apply) {
  console.log('Dry run only. Review the export and counts, then pass --apply to write to the configured D1 database.');
  process.exit(0);
}
if (process.env.CONFIRM_D1_IMPORT !== 'yes') {
  console.error('Refusing write: set CONFIRM_D1_IMPORT=yes after reviewing the dry run. Firestore is never modified.');
  process.exit(2);
}
const { spawn } = await import('node:child_process');
const batchSize = 35;
for (let i = 0; i < statements.length; i += batchSize) {
  const batch = statements.slice(i, i + batchSize).join('\n');
  await new Promise((resolve, reject) => {
    const child = spawn('npx', ['wrangler', 'd1', 'execute', dbName, '--remote', '--command', batch], { stdio: 'inherit', shell: process.platform === 'win32' });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Wrangler exited with ${code}`)));
  });
}
console.log('Import finished. Compare D1 counts with the preview and source export.');
