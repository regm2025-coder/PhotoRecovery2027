import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/auth.js";

const run = async (method, path, headers = {}, body) => {
 const res = { headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(c) { this.code = c; return this; }, json(v) { this.body = v; }, send(v) { this.body = v; } };
 await handler({ method, headers, body, query: { path } }, res);
 return res;
};

test("auth proxy forwards only what is needed and makes the cookie first-party", async t => {
 process.env.NEON_AUTH_BASE_URL = "https://auth.example/neondb/auth";
 const seen = [];
 t.mock.method(globalThis, "fetch", async (url, options) => {
  seen.push({ url, options });
  return new Response('{"ok":true}', { headers: [["content-type", "application/json"], ["set-auth-jwt", "j"], ["set-cookie", "s=1; Path=/; HttpOnly; Secure; SameSite=None; Partitioned"]] });
 });
 const res = await run("POST", "sign-in/email", { origin: "https://app.example", host: "app.example", "x-forwarded-host": "app.example", authorization: "x" }, { email: "a@b.c" });
 assert.equal(res.code, 200);
 assert.equal(seen[0].url, "https://auth.example/neondb/auth/sign-in/email");
 assert.deepEqual(Object.keys(seen[0].options.headers).sort(), ["accept", "content-type", "origin"]);
 assert.deepEqual(res.headers["set-cookie"], ["s=1; Path=/; HttpOnly; Secure; SameSite=Lax"]);
 assert.equal(res.headers["set-auth-jwt"], "j");
 assert.equal((await run("GET", "admin/list-users")).code, 404);
 assert.equal((await run("GET", "sign-out")).code, 405);
 assert.equal(seen.length, 1);
});
