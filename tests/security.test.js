import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("API verifies Neon Auth JWT before accessing private records", async () => {
 const api = await read("../api/debts.js");
 assert.match(api, /jwtVerify\(/);
 assert.match(api, /NEON_AUTH_JWKS_URL/);
 assert.match(api, /set local role qadaa_api/);
 assert.match(api, /set_config\('app\.user_id',\$1,true\)/);
 assert.match(api, /owner_id=\$1/);
 assert.doesNotMatch(api, /req\.body\.owner_id/);
});

test("database schema forces row-level ownership policies", async () => {
 const sql = await read("../neon/migrations/20261222170000_qadaa_neon_schema.sql");
 for (const table of ["debts","payments","reminder_settings","sms_outbox"]) {
  assert.match(sql, new RegExp("alter table public\\."+table+" force row level security","i"));
  assert.match(sql, new RegExp("create policy qadaa_.* on public\\."+table,"i"));
 }
});

test("SMS devices are private to each account and device tokens are hashed", async () => {
 const sql = await read("../neon/migrations/20261223143000_qadaa_sms_devices.sql");
 const api = await read("../api/sms.js");
 assert.match(sql, /sms_devices/);
 assert.match(sql, /force row level security/i);
 assert.match(sql, /qadaa_sms_devices_owner/);
 assert.match(api, /createHash\("sha256"\)/);
 assert.match(api, /token_hash/);
 assert.match(api, /set_config\('app\.user_id',\$1,true\)/);
 assert.match(api, /where id=\$1 and device_id=\$2 and status='processing'/);
});

test("browser app includes device setup and per-debt reminder controls", async () => {
 const app = await read("../app.js");
 const vercel = JSON.parse(await read("../vercel.json"));
 assert.match(app, /sign-up\/email/);
 assert.match(app, /sign-in\/email/);
 assert.match(app, /api\/sms\?action=device/);
 assert.match(app, /data-action="reminder"/);
 assert.doesNotMatch(app, /localStorage|indexedDB|https:\/\/esm\.sh/);
 assert.ok(vercel.rewrites.some(r => r.destination === "/api/auth?path=:path*"));
});

test("service worker never caches private API responses", async () => {
 const sw = await read("../sw.js");
 assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
});
