// Runs the real API handler against a throwaway PostgreSQL (see .github/workflows/qadaa-check.yml).
// Never point TEST_DATABASE_URL at production.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { generateKeyPair, exportJWK, SignJWT } from "jose";

const url = process.env.TEST_DATABASE_URL;

test("API: save, edit, pay, delete and isolate accounts", { skip: !url && "TEST_DATABASE_URL not set", timeout: 60000 }, async t => {
 const users = (process.env.TEST_USER_IDS || "").split(",");
 assert.equal(users.length, 2);
 const { publicKey, privateKey } = await generateKeyPair("EdDSA");
 const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "EdDSA" };
 const server = http.createServer((req, res) => res.end(JSON.stringify({ keys: [jwk] })));
 await new Promise(done => server.listen(0, done));
 // The API keeps its pool open for reuse. Always end the process, also after a failed assertion.
 t.after(() => { server.close(); setTimeout(() => process.exit(), 200); });
 const origin = `http://localhost:${server.address().port}`;
 Object.assign(process.env, { NEON_DATABASE_URL: url, NEON_AUTH_BASE_URL: origin + "/neondb/auth", NEON_AUTH_JWKS_URL: origin + "/jwks" });
 const { default: handler } = await import("../api/debts.js");
 const sign = (sub, iss = origin) => new SignJWT({}).setProtectedHeader({ alg: "EdDSA", kid: "k1" }).setSubject(sub).setIssuer(iss).setAudience(origin).setExpirationTime("15m").sign(privateKey);
 const [a, b] = await Promise.all(users.map(id => sign(id)));
 const call = async (token, method, body, query = {}) => {
  const res = { setHeader() {}, status(s) { this.code = s; return this; }, json(v) { this.body = v; }, end() {} };
  await handler({ method, body, query, headers: { authorization: "Bearer " + token } }, res);
  return res;
 };

 assert.equal((await call(await sign(users[0], origin + "/neondb/auth"), "GET")).code, 401);
 const debt = { request_id: crypto.randomUUID(), customer_name: "عميل", principal: 0.3, debt_date: "2026-01-05" };
 assert.equal((await call(a, "POST", debt)).code, 201);
 assert.equal((await call(a, "POST", debt)).code, 200);
 const id = debt.request_id;
 const pay = (token, amount) => call(token, "POST", { action: "payment", debt_id: id, amount });
 const first = await pay(a, 0.1);
 assert.equal(first.code, 201);
 assert.equal((await pay(a, 0.2)).code, 201);
 assert.equal((await pay(a, 0.01)).code, 400);
 assert.equal((await call(a, "PATCH", { ...debt, id, principal: 0.2 })).code, 400);
 assert.equal((await call(a, "PATCH", { ...debt, id, principal: 5 })).code, 200);
 assert.equal((await call(b, "GET")).body.debts.some(d => d.id === id), false);
 assert.equal((await call(b, "PATCH", { ...debt, id, principal: 9 })).code, 404);
 assert.equal((await call(b, "DELETE", undefined, { id })).code, 404);
 assert.equal((await call(b, "DELETE", undefined, { payment_id: first.body.payment.id })).code, 404);
 assert.equal((await pay(b, 1)).code, 404);
 assert.equal((await call(a, "DELETE", undefined, { payment_id: first.body.payment.id })).code, 200);
 const mine = (await call(a, "GET")).body.debts.find(d => d.id === id);
 assert.equal(mine.debt_date, "2026-01-05");
 assert.equal(mine.payments.length, 1);
 assert.equal((await call(a, "DELETE", undefined, { id })).code, 200);
});
