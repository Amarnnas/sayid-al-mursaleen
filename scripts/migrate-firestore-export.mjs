#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pbkdf2Sync, randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));
const apply = args.includes('--apply');
const dbName = process.env.CLOUDFLARE_D1_DATABASE || 'database';
if (!file) {
  console.error('Usage: node scripts/migrate-firestore-export.mjs <firestore-export.json> [--apply]');
  process.exit(2);
}

const parsed = JSON.parse(await readFile(file, 'utf8'));
const collections = parsed.collections || parsed;
const names = ['settings', 'categories', 'lectures', 'announcements', 'admins'];
const docs = Object.fromEntries(names.map((name) => [name, normalizeCollection(collections[name]) ]));
const PASSWORD_ITERATIONS = 600_000;
const PBKDF2_STEP_ITERATIONS = 100_000;
const PASSWORD_ALGORITHM = 'pbkdf2-sha256-chain-v1';

function normalizeCollection(value) {
  if (Array.isArray(value)) return value.map((item) => ({ ...item, id: String(item.id ?? item.documentId ?? '') }));
  if (value && typeof value === 'object') return Object.entries(value).map(([id, item]) => ({ id, ...item }));
  return [];
}
function esc(value) { return String(value ?? '').replaceAll("'", "''"); }
function num(value, fallback = 0) { const result = Number(value); return Number.isFinite(result) ? result : fallback; }
function json(value) { return esc(JSON.stringify(value)); }
function nullable(value) { return value === undefined || value === null || value === '' ? 'NULL' : `'${esc(value)}'`; }
function withoutPasswordFields(value) {
  if (Array.isArray(value)) return value.map(withoutPasswordFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/^(password|passwordhash|password_hash|passwordsalt|password_salt)$/i.test(key))
    .map(([key, nested]) => [key, withoutPasswordFields(nested)]));
}
function hashPassword(password) {
  const salt = randomBytes(16);
  let material = Buffer.from(password, 'utf8');
  for (let step = 0; step < PASSWORD_ITERATIONS / PBKDF2_STEP_ITERATIONS; step++) {
    material = pbkdf2Sync(material, salt, PBKDF2_STEP_ITERATIONS, 32, 'sha256');
  }
  return {
    hash: material.toString('hex'),
    salt: salt.toString('hex'),
  };
}

const statements = [];
const usernames = new Set();
for (const [id, value] of docs.settings.map((item) => [item.id || item.key, item])) {
  if (!id) continue;
  statements.push(`INSERT INTO settings(id,payload,updated_at) VALUES('${esc(id)}','${json(value)}',${num(value.updatedAt, Date.now())}) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at;`);
}
const categorySlugs = new Set();
let duplicateCategorySlugCount = 0;
for (const item of docs.categories) {
  if (!item.id) continue;
  const originalSlug = String(item.slug || '').trim();
  const baseSlug = originalSlug || `category-${item.id}`;
  let slug = baseSlug;
  if (categorySlugs.has(slug)) {
    duplicateCategorySlugCount++;
    const suffix = String(item.id).slice(-6).toLowerCase();
    slug = `${baseSlug}-${suffix}`;
    let collision = 2;
    while (categorySlugs.has(slug)) slug = `${baseSlug}-${suffix}-${collision++}`;
  }
  categorySlugs.add(slug);
  const normalized = slug === originalSlug ? item : { ...item, ...(originalSlug ? { sourceSlug: originalSlug } : {}), slug };
  statements.push(`INSERT INTO categories(id,name,slug,sort_order,created_at,payload) VALUES('${esc(item.id)}','${esc(item.name)}','${esc(slug)}',${num(item.sortOrder,999)},${num(item.createdAt)},'${json(normalized)}') ON CONFLICT(id) DO UPDATE SET name=excluded.name,slug=excluded.slug,sort_order=excluded.sort_order,created_at=excluded.created_at,payload=excluded.payload;`);
}
for (const item of docs.lectures) {
  if (!item.id) continue;
  statements.push(`INSERT INTO lectures(id,title,slug,short_slug,created_at,views,downloads,audio_key,archive_url,payload) VALUES('${esc(item.id)}','${esc(item.title)}',${nullable(item.slug)},${nullable(item.shortSlug)},${num(item.createdAt)},${num(item.views)},${num(item.downloads)},${nullable(item.audioKey)},${nullable(item.archiveUrl)},'${json(item)}') ON CONFLICT(id) DO UPDATE SET title=excluded.title,slug=excluded.slug,short_slug=excluded.short_slug,created_at=excluded.created_at,views=excluded.views,downloads=excluded.downloads,audio_key=excluded.audio_key,archive_url=excluded.archive_url,payload=excluded.payload;`);
  if (item.shortSlug) statements.push(`INSERT INTO short_links(slug,lecture_id,created_at) VALUES('${esc(item.shortSlug)}','${esc(item.id)}',${num(item.createdAt)}) ON CONFLICT(slug) DO UPDATE SET lecture_id=excluded.lecture_id;`);
}
for (const item of docs.announcements) {
  if (!item.id) continue;
  statements.push(`INSERT INTO announcements(id,title,created_at,is_active,payload) VALUES('${esc(item.id)}','${esc(item.title)}',${num(item.createdAt)},${item.isActive === false ? 0 : 1},'${json(item)}') ON CONFLICT(id) DO UPDATE SET title=excluded.title,created_at=excluded.created_at,is_active=excluded.is_active,payload=excluded.payload;`);
}
for (const item of docs.admins) {
  const id = String(item.id || item.email || '').toLowerCase();
  if (!id) continue;
  const email = String(item.email || id).trim().toLowerCase();
  if (!email.includes('@')) continue;
  const role = item.role === 'super_admin' ? 'super_admin' : 'admin';
  const createdAt = num(item.createdAt, Date.now());
  const safePayload = withoutPasswordFields({ ...item, id, email, role });
  statements.push(`INSERT INTO admins(id,email,role,created_at,payload) VALUES('${esc(id)}','${esc(email)}','${role}',${createdAt},'${json(safePayload)}') ON CONFLICT(id) DO UPDATE SET email=excluded.email,role=excluded.role,created_at=excluded.created_at,payload=excluded.payload;`);

  const password = typeof item.password === 'string' ? item.password : '';
  const credential = password ? hashPassword(password) : { hash: null, salt: null };
  const baseUsername = String(item.username || email.split('@')[0] || 'admin').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 50) || 'admin';
  let username = baseUsername;
  let suffix = 1;
  while (usernames.has(username)) username = `${baseUsername.slice(0, 42)}-${suffix++}`;
  usernames.add(username);
  const mustChangePassword = !password || password.length < 12 ? 1 : 0;
  statements.push(`INSERT INTO auth_users(email,username,role,password_hash,password_salt,password_iterations,password_algorithm,must_change_password,firebase_allowed,created_at,updated_at) VALUES('${esc(email)}','${esc(username)}','${role}',${credential.hash ? `'${credential.hash}'` : 'NULL'},${credential.salt ? `'${credential.salt}'` : 'NULL'},${credential.hash ? PASSWORD_ITERATIONS : 'NULL'},${credential.hash ? `'${PASSWORD_ALGORITHM}'` : 'NULL'},${mustChangePassword},1,${createdAt},${Date.now()}) ON CONFLICT(email) DO UPDATE SET username=excluded.username,role=excluded.role,password_hash=excluded.password_hash,password_salt=excluded.password_salt,password_iterations=excluded.password_iterations,password_algorithm=excluded.password_algorithm,must_change_password=excluded.must_change_password,firebase_allowed=1,updated_at=excluded.updated_at;`);
}

console.log('Firestore export preview (read only)');
console.table(Object.entries(docs).map(([collection, records]) => ({ collection, records: records.length })));
if (duplicateCategorySlugCount) console.log(`Made ${duplicateCategorySlugCount} duplicate category URL(s) unique using a stable document-ID suffix.`);
console.log(`Prepared ${statements.length} idempotent SQL statements. Admin password fields are removed from payloads; only salted PBKDF2 hashes enter D1.`);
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
