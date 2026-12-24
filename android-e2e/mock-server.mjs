// Stands in for /api/sms so the real APK can be driven on an emulator. Test only.
import http from "node:http";
const queue = [], acks = [], claims = [];
http.createServer(async (req, res) => {
 let raw = ""; for await (const c of req) raw += c;
 const url = new URL(req.url, "http://x");
 const json = o => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
 if (url.pathname === "/queue") { queue.push(JSON.parse(raw)); return json({ ok: true }); }
 if (url.pathname === "/state") return json({ acks, claims: claims.length, app: claims.at(-1) || "" });
 const action = url.searchParams.get("action");
 if (action === "claim") { claims.push(req.headers["x-qadaa-app"] || ""); return json({ message: queue.shift() || null }); }
 if (action === "ack") { acks.push(JSON.parse(raw)); return json({ ok: true }); }
 res.statusCode = 404; json({});
}).listen(8080);
