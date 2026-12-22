import { Pool } from "pg";
import { createRemoteJWKSet, jwtVerify } from "jose";

let pool;
let jwks;
function getPool() {
 if(!pool) pool=new Pool({ connectionString: process.env.NEON_DATABASE_URL, ssl: { rejectUnauthorized: true }, max: 3 });
 return pool;
}
function getJwks() {
 if(!jwks) jwks=createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL));
 return jwks;
}

async function getOwner(req) {
  const match = String(req.headers.authorization || "").match(/^Bearer (.+)$/i);
  if (!match) return null;
  const { payload } = await jwtVerify(match[1], getJwks(), { issuer: process.env.NEON_AUTH_BASE_URL });
  return typeof payload.sub === "string" ? payload.sub : null;
}
const send=(res,status,body)=>res.status(status).json(body);
const validDebt=b=>b&&typeof b.customer_name==="string"&&b.customer_name.trim().length>0&&b.customer_name.trim().length<=100&&Number.isFinite(Number(b.principal))&&Number(b.principal)>0&&Number(b.principal)<=999999999999;

export default async function handler(req,res) {
 if(req.method==="OPTIONS") return res.status(204).end();
 if(!["GET","POST","PATCH","DELETE"].includes(req.method)) return send(res,405,{error:"Method not allowed"});
 if(!process.env.NEON_DATABASE_URL||!process.env.NEON_AUTH_JWKS_URL||!process.env.NEON_AUTH_BASE_URL) return send(res,503,{error:"Backend configuration incomplete"});
 let owner;
 try { owner=await getOwner(req); } catch { return send(res,401,{error:"جلسة الدخول غير صالحة"}); }
 if(!owner) return send(res,401,{error:"يرجى تسجيل الدخول"});
 const client=await getPool().connect();
 try {
  await client.query("begin");
  await client.query("set local role qadaa_api");
  await client.query("select set_config('app.user_id',$1,true)",[owner]);
  if(req.method==="GET") {
   const q=await client.query(`select d.id,d.customer_name,d.customer_phone,d.principal,d.debt_date,d.notes,d.created_at,
    coalesce(json_agg(json_build_object('id',p.id,'amount',p.amount,'paid_at',p.paid_at,'note',p.note)) filter(where p.id is not null),'[]'::json) as payments
    from public.debts d left join public.payments p on p.debt_id=d.id and p.owner_id=d.owner_id
    where d.owner_id=$1 group by d.id order by d.debt_date desc,d.created_at desc`,[owner]);
   await client.query("commit"); return send(res,200,{debts:q.rows});
  }
  if(req.method==="POST") {
   const b=req.body||{};
   if(b.action==="payment") {
    const amount=Number(b.amount);
    if(!b.debt_id||!Number.isFinite(amount)||amount<=0) {await client.query("rollback");return send(res,400,{error:"قيمة الدفعة غير صحيحة"});}
    const d=await client.query("select principal from public.debts where id=$1 and owner_id=$2 for update",[b.debt_id,owner]);
    if(!d.rowCount) {await client.query("rollback");return send(res,404,{error:"الدين غير موجود"});}
    const p=await client.query("select coalesce(sum(amount),0) as paid from public.payments where debt_id=$1 and owner_id=$2",[b.debt_id,owner]);
    if(Number(p.rows[0].paid)+amount>Number(d.rows[0].principal)) {await client.query("rollback");return send(res,400,{error:"الدفعة أكبر من المبلغ المتبقي"});}
    const saved=await client.query("insert into public.payments(debt_id,owner_id,amount,paid_at,note) values($1,$2,$3,coalesce($4::date,current_date),$5) returning *",[b.debt_id,owner,amount,b.paid_at||null,String(b.note||"").slice(0,500)]);
    await client.query("commit");return send(res,201,{payment:saved.rows[0]});
   }
   if(!validDebt(b)) {await client.query("rollback");return send(res,400,{error:"بيانات الدين غير صحيحة"});}
   const saved=await client.query("insert into public.debts(owner_id,customer_name,customer_phone,principal,debt_date,notes) values($1,$2,$3,$4,coalesce($5::date,current_date),$6) returning *",[owner,b.customer_name.trim(),String(b.customer_phone||"").slice(0,20),Number(b.principal),b.debt_date||null,String(b.notes||"").slice(0,1000)]);
   await client.query("commit");return send(res,201,{debt:saved.rows[0]});
  }
  const id=String(req.body?.id||req.query?.id||"");
  if(!id) {await client.query("rollback");return send(res,400,{error:"معرّف السجل مطلوب"});}
  if(req.method==="PATCH") {
   const b=req.body||{};
   if(!validDebt(b)) {await client.query("rollback");return send(res,400,{error:"بيانات الدين غير صحيحة"});}
   const current=await client.query("select id from public.debts where id=$1 and owner_id=$2 for update",[id,owner]);
   if(!current.rowCount){await client.query("rollback");return send(res,404,{error:"الدين غير موجود"});}
   const paid=await client.query("select coalesce(sum(amount),0) as total from public.payments where debt_id=$1 and owner_id=$2",[id,owner]);
   if(Number(b.principal)<Number(paid.rows[0].total)){await client.query("rollback");return send(res,400,{error:"لا يمكن جعل قيمة الدين أقل من المبلغ المسدّد"});}
   const saved=await client.query("update public.debts set customer_name=$3,customer_phone=$4,principal=$5,debt_date=coalesce($6::date,debt_date),notes=$7,updated_at=now() where id=$1 and owner_id=$2 returning *",[id,owner,b.customer_name.trim(),String(b.customer_phone||"").slice(0,20),Number(b.principal),b.debt_date||null,String(b.notes||"").slice(0,1000)]);
   await client.query("commit");return send(res,200,{debt:saved.rows[0]});
  }
  const gone=await client.query("delete from public.debts where id=$1 and owner_id=$2 returning id",[id,owner]);
  await client.query("commit");return gone.rowCount?send(res,200,{deleted:true}):send(res,404,{error:"الدين غير موجود"});
 } catch(e) {
  try{await client.query("rollback")}catch{}
  console.error("qadaa api error",e.message);return send(res,500,{error:"حدث خطأ في الخادم"});
 } finally {client.release();}
}