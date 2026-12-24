// Runs the real SMS API against a throwaway PostgreSQL. Never point TEST_DATABASE_URL at production.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { generateKeyPair, exportJWK, SignJWT } from "jose";

const url = process.env.TEST_DATABASE_URL;

test("SMS: hourly reminder is queued at once, tracked to delivery, never silently lost", { skip: !url && "TEST_DATABASE_URL not set", timeout: 60000 }, async t => {
 const owners = (process.env.TEST_USER_IDS || "").split(",");
 const { publicKey, privateKey } = await generateKeyPair("EdDSA");
 const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "EdDSA" };
 const server = http.createServer((req, res) => res.end(JSON.stringify({ keys: [jwk] })));
 await new Promise(done => server.listen(0, done));
 // The API keeps its pool open for reuse. Always end the process, also after a failed assertion.
 t.after(() => { server.close(); setTimeout(() => process.exit(), 200); });
 const origin = `http://localhost:${server.address().port}`;
 Object.assign(process.env, { NEON_DATABASE_URL: url, NEON_AUTH_BASE_URL: origin + "/neondb/auth", NEON_AUTH_JWKS_URL: origin + "/jwks" });
 const { default: sms } = await import("../api/sms.js");
 const { default: debts } = await import("../api/debts.js");
 const sign = sub => new SignJWT({}).setProtectedHeader({ alg: "EdDSA", kid: "k1" }).setSubject(sub).setIssuer(origin).setAudience(origin).setExpirationTime("15m").sign(privateKey);
 const [a, b] = await Promise.all(owners.map(sign));
 const call = async (handler, method, action, body, headers, query = {}) => {
  const res = { setHeader() {}, status(s) { this.code = s; return this; }, json(v) { this.body = v; }, end() {} };
  await handler({ method, body, query: { action, ...query }, headers }, res);
  return res;
 };
 const user = (token, method, action, body) => call(sms, method, action, body, { authorization: "Bearer " + token });

 const debtId = crypto.randomUUID();
 assert.equal((await call(debts, "POST", "", { request_id: debtId, customer_name: "زبون", customer_phone: "77 123-4567", principal: 350 }, { authorization: "Bearer " + a })).code, 201);
 const reminder = { debt_id: debtId, enabled: true, interval_minutes: 60, send_time: "09:00", weekday: 1 };
 assert.equal((await user(a, "PATCH", "reminder", reminder)).code, 400, "needs a linked phone");
 const device = await user(a, "POST", "device", { phone_number: "+967770000000" });
 const phone = (action, body) => call(sms, "POST", action, body, { "x-qadaa-device": device.body.device_token, "x-qadaa-app": "app=test" });
 const history = async () => (await user(a, "GET", "history")).body.messages.filter(m => m.debt_id === debtId);

 assert.equal((await user(a, "PATCH", "reminder", reminder)).code, 200);
 let rows = await history();
 assert.equal(rows.length, 1, "queued immediately, before the phone ever polls");
 assert.equal(rows[0].status, "pending");
 assert.equal(rows[0].phone, "+967771234567");
 await user(a, "PATCH", "reminder", reminder);
 assert.equal((await history()).length, 1, "saving again does not queue a duplicate");

 const claimed = (await phone("claim")).body.message;
 assert.match(claimed.message, /350\.00/);
 assert.equal((await phone("claim")).body.message, null);
 assert.equal((await phone("ack", { id: claimed.id, status: "sent" })).body.status, "sent");
 assert.equal((await phone("ack", { id: claimed.id, status: "sent" })).code, 200, "repeated ack is harmless");
 assert.equal((await history())[0].delivered_at, null, "sent is not delivered");
 assert.equal((await phone("ack", { id: claimed.id, status: "delivered" })).code, 200);
 assert.ok((await history())[0].delivered_at);
 await phone("ack", { id: claimed.id, status: "undelivered" });
 assert.equal((await history())[0].status, "sent", "a delivered message cannot be downgraded");
 await user(a, "PATCH", "reminder", reminder);
 assert.equal((await history()).length, 1, "re-saving does not resend within the interval");

 assert.equal((await user(b, "POST", "send", { debt_id: debtId })).code, 400);
 assert.equal((await user(a, "POST", "send", { debt_id: debtId })).code, 201);
 assert.equal((await user(a, "POST", "send", { debt_id: debtId })).code, 409);
 const second = (await phone("claim")).body.message;
 const failed = await phone("ack", { id: second.id, status: "failed", error: "لا توجد خدمة" });
 assert.equal(failed.body.status, "pending", "retried later");
 assert.equal((await history())[0].last_error, "لا توجد خدمة");
 assert.equal((await phone("claim")).body.message, null, "not retried within seconds");
 assert.equal((await user(b, "GET", "history")).body.messages.some(m => m.debt_id === debtId), false);

 // Paying the debt cancels what is still waiting.
 await call(debts, "POST", "", { action: "payment", debt_id: debtId, amount: 350 }, { authorization: "Bearer " + a });
 await user(a, "GET", "device");
 assert.equal((await history())[0].status, "cancelled");
 assert.equal((await call(debts, "DELETE", "", undefined, { authorization: "Bearer " + a }, { id: debtId })).code, 200);
});
