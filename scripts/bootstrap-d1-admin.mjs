#!/usr/bin/env node
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { stdin, stdout } from 'node:process';

const email = (process.env.D1_ADMIN_EMAIL || 'ammmar@ammar.com').trim().toLowerCase();
const username = (process.env.D1_ADMIN_USERNAME || 'ammar').trim().toLowerCase();
const database = process.env.CLOUDFLARE_D1_DATABASE || 'database';
const iterations = 600_000;
const stepIterations = 100_000;
const algorithm = 'pbkdf2-sha256-chain-v1';

if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
  console.error('شغّل هذا الأمر من طرفية تفاعلية لإدخال كلمة المرور بشكل مخفي.');
  process.exit(2);
}

function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const finish = (error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      stdout.write('\n');
      error ? reject(error) : resolve(value);
    };
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') return finish(new Error('تم الإلغاء.'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    };
    stdin.on('data', onData);
  });
}

const password = await readHidden('أدخل كلمة المرور المؤقتة للحساب (لن تظهر أثناء الكتابة): ');
if (!password || password.length > 1024) {
  console.error('كلمة المرور غير صالحة.');
  process.exit(2);
}

const salt = randomBytes(16);
let material = Buffer.from(password, 'utf8');
for (let step = 0; step < iterations / stepIterations; step++) {
  material = pbkdf2Sync(material, salt, stepIterations, 32, 'sha256');
}
const hash = material.toString('hex');
const saltHex = salt.toString('hex');
const now = Date.now();
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const sql = `INSERT INTO auth_users(email,username,role,password_hash,password_salt,password_iterations,password_algorithm,must_change_password,firebase_allowed,created_at,updated_at) VALUES(${quote(email)},${quote(username)},'super_admin','${hash}','${saltHex}',${iterations},'${algorithm}',1,1,${now},${now}) ON CONFLICT(email) DO UPDATE SET username=excluded.username,role='super_admin',password_hash=excluded.password_hash,password_salt=excluded.password_salt,password_iterations=excluded.password_iterations,password_algorithm=excluded.password_algorithm,must_change_password=1,firebase_allowed=1,updated_at=excluded.updated_at; INSERT INTO admins(id,email,role,created_at,payload) VALUES(${quote(email)},${quote(email)},'super_admin',${now},${quote(JSON.stringify({ id: email, email, role: 'super_admin', createdAt: now }))}) ON CONFLICT(id) DO UPDATE SET email=excluded.email,role='super_admin',created_at=excluded.created_at,payload=excluded.payload;`;

const child = spawn('npx', ['wrangler', 'd1', 'execute', database, '--remote', '--command', sql, '--config', 'worker/wrangler.jsonc'], { stdio: 'inherit', shell: process.platform === 'win32' });
child.once('error', (error) => { console.error(`تعذر تشغيل Wrangler: ${error.message}`); process.exitCode = 1; });
child.once('exit', (code) => {
  if (code !== 0) process.exitCode = code || 1;
  else console.log(`تم إنشاء/تحديث مشرف D1: ${username} (${email}). يجب تغيير كلمة المرور عند أول دخول.`);
});
