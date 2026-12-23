import { Pool } from "pg";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createHash, randomBytes } from "node:crypto";
let pool, jwks;
const getPool=()=>pool||(pool=new Pool({connectionString:process.env.NEON_DATABASE_URL,ssl:{rejectUnauthorized:true},max:3}));
const getJwks=()=>jwks||(jwks=createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL)));
const send=(res,status,body)=>res.status(status).json(body);
const hash=s=>createHash("sha256").update(s).digest("hex");
const phoneOk=s=>typeof s==="string"&&/^\+?[0-9]{7,15}$/.test(s);
const text=(v,n)=>String(v||"").trim().slice(0,n);
async function ownerFrom(req){
 const m=String(req.headers.authorization||"").match(/^Bearer (.+)$/i);if(!m)return null;
 const origin=new URL(process.env.NEON_AUTH_BASE_URL).origin;
 const {payload}=await jwtVerify(m[1],getJwks(),{issuer:origin,audience:origin});
 return typeof payload.sub==="string"?payload.sub:null;
}
async function workerDevice(client,req){
 const token=String(req.headers["x-qadaa-device"]||"");
 if(token.length<32||token.length>200)return null;
 const q=await client.query("select id,owner_id from public.sms_devices where token_hash=$1 and enabled=true",[hash(token)]);
 return q.rows[0]||null;
}
export default async function handler(req,res){
 res.setHeader("Cache-Control","no-store");
 if(req.method==="OPTIONS")return res.status(204).end();
 if(!["GET","POST","PATCH"].includes(req.method))return send(res,405,{error:"Method not allowed"});
 if(!process.env.NEON_DATABASE_URL||!process.env.NEON_AUTH_JWKS_URL||!process.env.NEON_AUTH_BASE_URL)return send(res,503,{error:"Backend configuration incomplete"});
 const action=String(req.query?.action||"");let client;
 try{
  client=await getPool().connect();await client.query("begin");
  if(action==="claim"||action==="ack"){
   if(req.method!=="POST")return await rollbackSend(client,res,405,{error:"Method not allowed"});
   const device=await workerDevice(client,req);
   if(!device)return await rollbackSend(client,res,401,{error:"رمز الهاتف غير صالح أو الربط موقوف"});
   await client.query("set local role qadaa_api");
   await client.query("select set_config('app.user_id',$1,true)",[device.owner_id]);
   await client.query("update public.sms_devices set last_seen_at=now() where id=$1",[device.id]);
   if(action==="ack"){
    const b=req.body||{},id=String(b.id||""),ok=b.status==="sent";
    const q=await client.query(`update public.sms_outbox set status=case when $3 then 'sent' when attempts<3 then 'pending' else 'failed' end,
      sent_at=case when $3 then now() else null end,processing_at=null,last_error=case when $3 then '' else left($4,300) end
      where id=$1 and device_id=$2 and status='processing' returning id,status`,[id,device.id,ok,text(b.error,300)]);
    if(!q.rowCount)return await rollbackSend(client,res,404,{error:"الرسالة غير موجودة"});
    await client.query("commit");return send(res,200,{ok:true,status:q.rows[0].status});
   }
   await client.query("update public.sms_outbox set status=case when attempts>=3 then 'failed' else 'pending' end,processing_at=null,last_error='انقطع اتصال الهاتف أثناء الإرسال' where device_id=$1 and status='processing' and processing_at<now()-interval '5 minutes'",[device.id]);
   await client.query(`with due as (
     select d.id,d.owner_id,d.customer_name,
       case when d.customer_phone ~ '^7[0-9]{8}$' then '+967'||d.customer_phone
            when d.customer_phone ~ '^967[0-9]{9}$' then '+'||d.customer_phone
            else d.customer_phone end as phone,
       d.principal,
       coalesce((select sum(p.amount) from public.payments p where p.debt_id=d.id and p.owner_id=d.owner_id),0) paid,
       r.cadence
     from public.debts d join public.reminder_settings r on r.debt_id=d.id and r.owner_id=d.owner_id
     where d.owner_id=$1 and r.enabled=true and d.customer_phone<>''
       and (r.last_sent_at is null or now()-r.last_sent_at >= case r.cadence when 'twice_weekly' then interval '3 days' else interval '7 days' end)
   ), inserted as (
     insert into public.sms_outbox(owner_id,debt_id,device_id,phone,message,status,scheduled_at,idempotency_key)
     select owner_id,id,$2,phone,
       'السلام عليكم '||customer_name||'، نذكّركم بأن المبلغ المتبقي عليكم '||to_char(principal-paid,'FM999,999,999,990.00')||' ريال. وشكراً لكم.',
       'pending',now(),'auto:'||id::text||':'||to_char(now() at time zone 'UTC','YYYY-MM-DD')
     from due where principal>paid and phone ~ '^[+]?[0-9]{7,15}
     on conflict(idempotency_key) do nothing returning debt_id,owner_id
   )
   update public.reminder_settings r set last_sent_at=now(),updated_at=now()
   from inserted i where r.debt_id=i.debt_id and r.owner_id=i.owner_id`,[device.owner_id,device.id]);
   const q=await client.query(`with next as (
      select id from public.sms_outbox where device_id=$1 and owner_id=$2 and status='pending' and scheduled_at<=now()
      order by scheduled_at,created_at for update skip locked limit 1
    ) update public.sms_outbox o set status='processing',attempts=attempts+1,processing_at=now()
      from next where o.id=next.id returning o.id,o.phone,o.message,o.attempts`,[device.id,device.owner_id]);
   await client.query("commit");return send(res,200,{message:q.rows[0]||null,poll_after:15});
  }
  let owner;try{owner=await ownerFrom(req)}catch{return await rollbackSend(client,res,401,{error:"جلسة الدخول غير صالحة"})}
  if(!owner)return await rollbackSend(client,res,401,{error:"يرجى تسجيل الدخول"});
  await client.query("set local role qadaa_api");
  await client.query("select set_config('app.user_id',$1,true)",[owner]);
  if(action==="device"&&req.method==="GET"){
   const q=await client.query("select id,device_name,phone_number,enabled,last_seen_at from public.sms_devices where owner_id=$1",[owner]);
   const rr=await client.query("select debt_id,enabled,cadence from public.reminder_settings where owner_id=$1",[owner]);
   await client.query("commit");return send(res,200,{device:q.rows[0]||null,reminders:rr.rows});
  }
  if(action==="device"&&req.method==="POST"){
   const b=req.body||{},phone=text(b.phone_number,20),name=text(b.device_name,80)||"هاتف المحل";
   if(!phoneOk(phone))return await rollbackSend(client,res,400,{error:"أدخل رقم الشريحة بصيغة دولية مثل +9677xxxxxxxx"});
   const deviceToken=randomBytes(32).toString("base64url");
   const q=await client.query(`insert into public.sms_devices(owner_id,device_name,phone_number,token_hash,enabled)
     values($1,$2,$3,$4,true) on conflict(owner_id) do update set device_name=excluded.device_name,
     phone_number=excluded.phone_number,token_hash=excluded.token_hash,enabled=true,updated_at=now()
     returning id,device_name,phone_number,enabled,last_seen_at`,[owner,name,phone,hash(deviceToken)]);
   await client.query("commit");return send(res,201,{device:q.rows[0],device_token:deviceToken});
  }
  if(action==="device"&&req.method==="PATCH"){
   const enabled=!!req.body?.enabled;
   const q=await client.query("update public.sms_devices set enabled=$2,updated_at=now() where owner_id=$1 returning id,enabled",[owner,enabled]);
   if(!q.rowCount)return await rollbackSend(client,res,404,{error:"لم يتم ربط هاتف بعد"});
   if(!enabled)await client.query("update public.sms_outbox set status='cancelled',processing_at=null where owner_id=$1 and status in ('pending','processing')",[owner]);
   await client.query("commit");return send(res,200,{device:q.rows[0]});
  }
  if(action==="reminder"&&req.method==="PATCH"){
   const b=req.body||{},debtId=String(b.debt_id||""),enabled=!!b.enabled,cadence=b.cadence==="twice_weekly"?"twice_weekly":"weekly";
   const debt=await client.query("select id,customer_phone from public.debts where id=$1 and owner_id=$2",[debtId,owner]);
   if(!debt.rowCount)return await rollbackSend(client,res,404,{error:"الدين غير موجود"});
   const customerPhone=String(debt.rows[0].customer_phone||"").replace(/[^0-9]/g,"");
   const normalizedPhone=/^7[0-9]{8}$/.test(customerPhone)?"967"+customerPhone:customerPhone;
   if(enabled&&!phoneOk(normalizedPhone))return await rollbackSend(client,res,400,{error:"أضف رقم هاتف العميل الصحيح أولاً"});
   const device=await client.query("select id from public.sms_devices where owner_id=$1 and enabled=true",[owner]);
   if(enabled&&!device.rowCount)return await rollbackSend(client,res,400,{error:"اربط هاتف المحل أولاً"});
   const q=await client.query(`insert into public.reminder_settings(debt_id,owner_id,enabled,cadence)
     values($1,$2,$3,$4) on conflict(debt_id) do update set enabled=excluded.enabled,cadence=excluded.cadence,updated_at=now()
     returning debt_id,enabled,cadence`,[debtId,owner,enabled,cadence]);
   await client.query("commit");return send(res,200,{reminder:q.rows[0]});
  }
  return await rollbackSend(client,res,404,{error:"المسار غير موجود"});
 }catch(e){
  try{await client?.query("rollback")}catch{}
  console.error("qadaa sms api error",e.code,e.message);
  return send(res,500,{error:"حدث خطأ في خدمة الرسائل"});
 }finally{client?.release()}
}
async function rollbackSend(client,res,status,body){await client.query("rollback");return send(res,status,body)}

     on conflict(idempotency_key) do nothing returning debt_id,owner_id
   )
   update public.reminder_settings r set last_sent_at=now(),updated_at=now()
   from inserted i where r.debt_id=i.debt_id and r.owner_id=i.owner_id`,[device.owner_id,device.id]);
   const q=await client.query(`with next as (
      select id from public.sms_outbox where device_id=$1 and owner_id=$2 and status='pending' and scheduled_at<=now()
      order by scheduled_at,created_at for update skip locked limit 1
    ) update public.sms_outbox o set status='processing',attempts=attempts+1,processing_at=now()
      from next where o.id=next.id returning o.id,o.phone,o.message,o.attempts`,[device.id,device.owner_id]);
   await client.query("commit");return send(res,200,{message:q.rows[0]||null,poll_after:15});
  }
  let owner;try{owner=await ownerFrom(req)}catch{return await rollbackSend(client,res,401,{error:"جلسة الدخول غير صالحة"})}
  if(!owner)return await rollbackSend(client,res,401,{error:"يرجى تسجيل الدخول"});
  await client.query("set local role qadaa_api");
  await client.query("select set_config('app.user_id',$1,true)",[owner]);
  if(action==="device"&&req.method==="GET"){
   const q=await client.query("select id,device_name,phone_number,enabled,last_seen_at from public.sms_devices where owner_id=$1",[owner]);
   const rr=await client.query("select debt_id,enabled,cadence from public.reminder_settings where owner_id=$1",[owner]);
   await client.query("commit");return send(res,200,{device:q.rows[0]||null,reminders:rr.rows});
  }
  if(action==="device"&&req.method==="POST"){
   const b=req.body||{},phone=text(b.phone_number,20),name=text(b.device_name,80)||"هاتف المحل";
   if(!phoneOk(phone))return await rollbackSend(client,res,400,{error:"أدخل رقم الشريحة بصيغة دولية مثل +9677xxxxxxxx"});
   const deviceToken=randomBytes(32).toString("base64url");
   const q=await client.query(`insert into public.sms_devices(owner_id,device_name,phone_number,token_hash,enabled)
     values($1,$2,$3,$4,true) on conflict(owner_id) do update set device_name=excluded.device_name,
     phone_number=excluded.phone_number,token_hash=excluded.token_hash,enabled=true,updated_at=now()
     returning id,device_name,phone_number,enabled,last_seen_at`,[owner,name,phone,hash(deviceToken)]);
   await client.query("commit");return send(res,201,{device:q.rows[0],device_token:deviceToken});
  }
  if(action==="device"&&req.method==="PATCH"){
   const enabled=!!req.body?.enabled;
   const q=await client.query("update public.sms_devices set enabled=$2,updated_at=now() where owner_id=$1 returning id,enabled",[owner,enabled]);
   if(!q.rowCount)return await rollbackSend(client,res,404,{error:"لم يتم ربط هاتف بعد"});
   if(!enabled)await client.query("update public.sms_outbox set status='cancelled',processing_at=null where owner_id=$1 and status in ('pending','processing')",[owner]);
   await client.query("commit");return send(res,200,{device:q.rows[0]});
  }
  if(action==="reminder"&&req.method==="PATCH"){
   const b=req.body||{},debtId=String(b.debt_id||""),enabled=!!b.enabled,cadence=b.cadence==="twice_weekly"?"twice_weekly":"weekly";
   const debt=await client.query("select id,customer_phone from public.debts where id=$1 and owner_id=$2",[debtId,owner]);
   if(!debt.rowCount)return await rollbackSend(client,res,404,{error:"الدين غير موجود"});
   const customerPhone=String(debt.rows[0].customer_phone||"").replace(/[^0-9]/g,"");
   const normalizedPhone=/^7[0-9]{8}$/.test(customerPhone)?"967"+customerPhone:customerPhone;
   if(enabled&&!phoneOk(normalizedPhone))return await rollbackSend(client,res,400,{error:"أضف رقم هاتف العميل الصحيح أولاً"});
   const device=await client.query("select id from public.sms_devices where owner_id=$1 and enabled=true",[owner]);
   if(enabled&&!device.rowCount)return await rollbackSend(client,res,400,{error:"اربط هاتف المحل أولاً"});
   const q=await client.query(`insert into public.reminder_settings(debt_id,owner_id,enabled,cadence)
     values($1,$2,$3,$4) on conflict(debt_id) do update set enabled=excluded.enabled,cadence=excluded.cadence,updated_at=now()
     returning debt_id,enabled,cadence`,[debtId,owner,enabled,cadence]);
   await client.query("commit");return send(res,200,{reminder:q.rows[0]});
  }
  return await rollbackSend(client,res,404,{error:"المسار غير موجود"});
 }catch(e){
  try{await client?.query("rollback")}catch{}
  console.error("qadaa sms api error",e.code,e.message);
  return send(res,500,{error:"حدث خطأ في خدمة الرسائل"});
 }finally{client?.release()}
}
async function rollbackSend(client,res,status,body){await client.query("rollback");return send(res,status,body)}

     on conflict(idempotency_key) do nothing returning debt_id,owner_id
   )
   update public.reminder_settings r set last_sent_at=now(),updated_at=now()
   from inserted i where r.debt_id=i.debt_id and r.owner_id=i.owner_id`,[device.owner_id,device.id]);
   const q=await client.query(`with next as (
      select id from public.sms_outbox where device_id=$1 and owner_id=$2 and status='pending' and scheduled_at<=now()
      order by scheduled_at,created_at for update skip locked limit 1
    ) update public.sms_outbox o set status='processing',attempts=attempts+1,processing_at=now()
      from next where o.id=next.id returning o.id,o.phone,o.message,o.attempts`,[device.id,device.owner_id]);
   await client.query("commit");return send(res,200,{message:q.rows[0]||null,poll_after:15});
  }
  let owner;try{owner=await ownerFrom(req)}catch{return await rollbackSend(client,res,401,{error:"جلسة الدخول غير صالحة"})}
  if(!owner)return await rollbackSend(client,res,401,{error:"يرجى تسجيل الدخول"});
  await client.query("set local role qadaa_api");
  await client.query("select set_config('app.user_id',$1,true)",[owner]);
  if(action==="device"&&req.method==="GET"){
   const q=await client.query("select id,device_name,phone_number,enabled,last_seen_at from public.sms_devices where owner_id=$1",[owner]);
   const rr=await client.query("select debt_id,enabled,cadence from public.reminder_settings where owner_id=$1",[owner]);
   await client.query("commit");return send(res,200,{device:q.rows[0]||null,reminders:rr.rows});
  }
  if(action==="device"&&req.method==="POST"){
   const b=req.body||{},phone=text(b.phone_number,20),name=text(b.device_name,80)||"هاتف المحل";
   if(!phoneOk(phone))return await rollbackSend(client,res,400,{error:"أدخل رقم الشريحة بصيغة دولية مثل +9677xxxxxxxx"});
   const deviceToken=randomBytes(32).toString("base64url");
   const q=await client.query(`insert into public.sms_devices(owner_id,device_name,phone_number,token_hash,enabled)
     values($1,$2,$3,$4,true) on conflict(owner_id) do update set device_name=excluded.device_name,
     phone_number=excluded.phone_number,token_hash=excluded.token_hash,enabled=true,updated_at=now()
     returning id,device_name,phone_number,enabled,last_seen_at`,[owner,name,phone,hash(deviceToken)]);
   await client.query("commit");return send(res,201,{device:q.rows[0],device_token:deviceToken});
  }
  if(action==="device"&&req.method==="PATCH"){
   const enabled=!!req.body?.enabled;
   const q=await client.query("update public.sms_devices set enabled=$2,updated_at=now() where owner_id=$1 returning id,enabled",[owner,enabled]);
   if(!q.rowCount)return await rollbackSend(client,res,404,{error:"لم يتم ربط هاتف بعد"});
   if(!enabled)await client.query("update public.sms_outbox set status='cancelled',processing_at=null where owner_id=$1 and status in ('pending','processing')",[owner]);
   await client.query("commit");return send(res,200,{device:q.rows[0]});
  }
  if(action==="reminder"&&req.method==="PATCH"){
   const b=req.body||{},debtId=String(b.debt_id||""),enabled=!!b.enabled,cadence=b.cadence==="twice_weekly"?"twice_weekly":"weekly";
   const debt=await client.query("select id,customer_phone from public.debts where id=$1 and owner_id=$2",[debtId,owner]);
   if(!debt.rowCount)return await rollbackSend(client,res,404,{error:"الدين غير موجود"});
   const customerPhone=String(debt.rows[0].customer_phone||"").replace(/[^0-9]/g,"");
   const normalizedPhone=/^7[0-9]{8}$/.test(customerPhone)?"967"+customerPhone:customerPhone;
   if(enabled&&!phoneOk(normalizedPhone))return await rollbackSend(client,res,400,{error:"أضف رقم هاتف العميل الصحيح أولاً"});
   const device=await client.query("select id from public.sms_devices where owner_id=$1 and enabled=true",[owner]);
   if(enabled&&!device.rowCount)return await rollbackSend(client,res,400,{error:"اربط هاتف المحل أولاً"});
   const q=await client.query(`insert into public.reminder_settings(debt_id,owner_id,enabled,cadence)
     values($1,$2,$3,$4) on conflict(debt_id) do update set enabled=excluded.enabled,cadence=excluded.cadence,updated_at=now()
     returning debt_id,enabled,cadence`,[debtId,owner,enabled,cadence]);
   await client.query("commit");return send(res,200,{reminder:q.rows[0]});
  }
  return await rollbackSend(client,res,404,{error:"المسار غير موجود"});
 }catch(e){
  try{await client?.query("rollback")}catch{}
  console.error("qadaa sms api error",e.code,e.message);
  return send(res,500,{error:"حدث خطأ في خدمة الرسائل"});
 }finally{client?.release()}
}
async function rollbackSend(client,res,status,body){await client.query("rollback");return send(res,status,body)}

     on conflict(idempotency_key) do nothing returning debt_id,owner_id
   )
   update public.reminder_settings r set last_sent_at=now(),updated_at=now()
   from inserted i where r.debt_id=i.debt_id and r.owner_id=i.owner_id`,[device.owner_id,device.id]);
   const q=await client.query(`with next as (
      select id from public.sms_outbox where device_id=$1 and owner_id=$2 and status='pending' and scheduled_at<=now()
      order by scheduled_at,created_at for update skip locked limit 1
    ) update public.sms_outbox o set status='processing',attempts=attempts+1,processing_at=now()
      from next where o.id=next.id returning o.id,o.phone,o.message,o.attempts`,[device.id,device.owner_id]);
   await client.query("commit");return send(res,200,{message:q.rows[0]||null,poll_after:15});
  }
  let owner;try{owner=await ownerFrom(req)}catch{return await rollbackSend(client,res,401,{error:"جلسة الدخول غير صالحة"})}
  if(!owner)return await rollbackSend(client,res,401,{error:"يرجى تسجيل الدخول"});
  await client.query("set local role qadaa_api");
  await client.query("select set_config('app.user_id',$1,true)",[owner]);
  if(action==="device"&&req.method==="GET"){
   const q=await client.query("select id,device_name,phone_number,enabled,last_seen_at from public.sms_devices where owner_id=$1",[owner]);
   const rr=await client.query("select debt_id,enabled,cadence from public.reminder_settings where owner_id=$1",[owner]);
   await client.query("commit");return send(res,200,{device:q.rows[0]||null,reminders:rr.rows});
  }
  if(action==="device"&&req.method==="POST"){
   const b=req.body||{},phone=text(b.phone_number,20),name=text(b.device_name,80)||"هاتف المحل";
   if(!phoneOk(phone))return await rollbackSend(client,res,400,{error:"أدخل رقم الشريحة بصيغة دولية مثل +9677xxxxxxxx"});
   const deviceToken=randomBytes(32).toString("base64url");
   const q=await client.query(`insert into public.sms_devices(owner_id,device_name,phone_number,token_hash,enabled)
     values($1,$2,$3,$4,true) on conflict(owner_id) do update set device_name=excluded.device_name,
     phone_number=excluded.phone_number,token_hash=excluded.token_hash,enabled=true,updated_at=now()
     returning id,device_name,phone_number,enabled,last_seen_at`,[owner,name,phone,hash(deviceToken)]);
   await client.query("commit");return send(res,201,{device:q.rows[0],device_token:deviceToken});
  }
  if(action==="device"&&req.method==="PATCH"){
   const enabled=!!req.body?.enabled;
   const q=await client.query("update public.sms_devices set enabled=$2,updated_at=now() where owner_id=$1 returning id,enabled",[owner,enabled]);
   if(!q.rowCount)return await rollbackSend(client,res,404,{error:"لم يتم ربط هاتف بعد"});
   if(!enabled)await client.query("update public.sms_outbox set status='cancelled',processing_at=null where owner_id=$1 and status in ('pending','processing')",[owner]);
   await client.query("commit");return send(res,200,{device:q.rows[0]});
  }
  if(action==="reminder"&&req.method==="PATCH"){
   const b=req.body||{},debtId=String(b.debt_id||""),enabled=!!b.enabled,cadence=b.cadence==="twice_weekly"?"twice_weekly":"weekly";
   const debt=await client.query("select id,customer_phone from public.debts where id=$1 and owner_id=$2",[debtId,owner]);
   if(!debt.rowCount)return await rollbackSend(client,res,404,{error:"الدين غير موجود"});
   const customerPhone=String(debt.rows[0].customer_phone||"").replace(/[^0-9]/g,"");
   const normalizedPhone=/^7[0-9]{8}$/.test(customerPhone)?"967"+customerPhone:customerPhone;
   if(enabled&&!phoneOk(normalizedPhone))return await rollbackSend(client,res,400,{error:"أضف رقم هاتف العميل الصحيح أولاً"});
   const device=await client.query("select id from public.sms_devices where owner_id=$1 and enabled=true",[owner]);
   if(enabled&&!device.rowCount)return await rollbackSend(client,res,400,{error:"اربط هاتف المحل أولاً"});
   const q=await client.query(`insert into public.reminder_settings(debt_id,owner_id,enabled,cadence)
     values($1,$2,$3,$4) on conflict(debt_id) do update set enabled=excluded.enabled,cadence=excluded.cadence,updated_at=now()
     returning debt_id,enabled,cadence`,[debtId,owner,enabled,cadence]);
   await client.query("commit");return send(res,200,{reminder:q.rows[0]});
  }
  return await rollbackSend(client,res,404,{error:"المسار غير موجود"});
 }catch(e){
  try{await client?.query("rollback")}catch{}
  console.error("qadaa sms api error",e.code,e.message);
  return send(res,500,{error:"حدث خطأ في خدمة الرسائل"});
 }finally{client?.release()}
}
async function rollbackSend(client,res,status,body){await client.query("rollback");return send(res,status,body)}
