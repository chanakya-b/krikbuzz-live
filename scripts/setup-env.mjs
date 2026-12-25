// Creates .env from .env.example with generated local secrets. Never overwrites an existing file.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env already exists, leaving it unchanged.');
} else {
  const env = readFileSync('.env.example', 'utf8')
    .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${randomBytes(32).toString('hex')}`)
    .replace(/^ADMIN_PASSWORD=.*$/m, `ADMIN_PASSWORD=${randomBytes(9).toString('base64url')}`);
  writeFileSync('.env', env, { mode: 0o600 });
  console.log('Created .env. The generated admin login is in ADMIN_EMAIL and ADMIN_PASSWORD.');
}
