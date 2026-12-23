// Same-origin proxy to Neon Auth, so the session cookie is first-party on the app's domain.
// (A plain vercel.json rewrite is rejected by Neon with INVALID_HOSTNAME.)
const ALLOWED={"get-session":"GET","token":"GET",".well-known/jwks.json":"GET","sign-up/email":"POST","sign-in/email":"POST","sign-out":"POST"};
const FORWARD=["cookie","origin","user-agent","x-forwarded-for"];

export default async function handler(req,res) {
 res.setHeader("Cache-Control","no-store");
 const path=String(req.query?.path||"");
 if(!Object.hasOwn(ALLOWED,path)) return res.status(404).json({message:"Not found"});
 if(req.method!==ALLOWED[path]) return res.status(405).json({message:"Method not allowed"});
 if(!process.env.NEON_AUTH_BASE_URL) return res.status(503).json({message:"Backend configuration incomplete"});
 const headers={accept:"application/json"};
 for(const name of FORWARD) if(req.headers[name]) headers[name]=req.headers[name];
 let body;
 if(req.method==="POST") {
  headers["content-type"]="application/json";
  try { body=JSON.stringify(req.body||{}); } catch { return res.status(400).json({message:"طلب غير صحيح"}); }
 }
 try {
  const upstream=await fetch(process.env.NEON_AUTH_BASE_URL.replace(/\/$/,"")+"/"+path,{method:req.method,headers,body,redirect:"manual",signal:AbortSignal.timeout(20000)});
  // The cookie now belongs to this site, so it no longer needs to be cross-site.
  const cookies=upstream.headers.getSetCookie().map(c=>c.replace(/;\s*Domain=[^;]*/i,"").replace(/;\s*Partitioned/i,"").replace(/SameSite=None/i,"SameSite=Lax"));
  if(cookies.length) res.setHeader("Set-Cookie",cookies);
  for(const name of ["content-type","set-auth-jwt"]) { const v=upstream.headers.get(name); if(v) res.setHeader(name,v); }
  return res.status(upstream.status).send(await upstream.text());
 } catch(e) {
  console.error("qadaa auth proxy error",e.message);
  return res.status(502).json({message:"تعذر الاتصال بخدمة الحسابات"});
 }
}
