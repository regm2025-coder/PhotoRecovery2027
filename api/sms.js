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
 const m=String(req.headers.authorization||"").match(/^Bearer (.+)$/i);
 if(!m)return null;
 const origin=new URL(process.env.NEON_AUTH_BASE_URL).origin;
 const {payload}=await jwtVerify(m[1],getJwks(),{issuer:origin,audience:origin});
 return typeof payload.sub==="string"?payload.sub:null;
}
async function workerDevice(client,req){
 const raw=String(req.headers["x-qadaa-device"]||"");
 if(raw.length<32||raw.length>200)return null;
 const q=await client.query("select id,owner_id from public.sms_devices where token_hash=$1 and enabled=true",[hash(raw)]);
 return q.rows[0]||null;
}
// A customer's number as typed (spaces, dashes, 00967...) turned into +967XXXXXXXXX.
const PHONE_SQL=`(select case when n ~ '^7[0-9]{8}$' then '+967'||n when n ~ '^967[0-9]{9}$' then '+'||n when n ~ '^00[0-9]+$' then '+'||substr(n,3) else n end from (select regexp_replace(d.customer_phone,'[^0-9+]','','g') as n) x)`;
const BALANCE_SQL=`(d.principal-coalesce((select sum(p.amount) from public.payments p where p.debt_id=d.id and p.owner_id=d.owner_id),0))`;
const MESSAGE_SQL=`'السلام عليكم '||d.customer_name||'، نذكّركم بأن المبلغ المتبقي عليكم '||to_char(${BALANCE_SQL},'FM999,999,999,990.00')||' ريال. وشكراً لكم.'`;

// Turns due reminders into outbox rows. Runs when the phone polls AND when the web app loads,
// so a due message is visible as "waiting for the phone" even while the phone is offline.
async function generateDue(client,owner,deviceId){
 await client.query(`update public.sms_outbox o set status='cancelled',last_error='سُدد الدين أو أوقف التذكير' from public.debts d where o.debt_id=d.id and o.owner_id=$1 and d.owner_id=$1 and o.status='pending' and (${BALANCE_SQL}<=0 or (o.idempotency_key like 'auto:%' and not exists(select 1 from public.reminder_settings r where r.debt_id=d.id and r.owner_id=$1 and r.enabled)))`,[owner]);
 // One statement: lock due reminders, queue at most one open message per debt, move the schedule on.
 await client.query(`with due as (
   select r.debt_id,r.next_send_at,r.interval_minutes from public.reminder_settings r where r.owner_id=$1 and r.enabled and r.next_send_at<=now() for update skip locked
  ), queued as (
   insert into public.sms_outbox(owner_id,debt_id,device_id,phone,message,status,scheduled_at,idempotency_key,last_error)
   select d.owner_id,d.id,$2::uuid,
    case when ${PHONE_SQL} ~ '^[+]?[0-9]{7,15}$' then ${PHONE_SQL} else rpad(left(d.customer_phone,20),5,'-') end,
    ${MESSAGE_SQL},
    case when ${PHONE_SQL} ~ '^[+]?[0-9]{7,15}$' then 'pending' else 'failed' end,
    now(),'auto:'||d.id::text||':'||to_char(due.next_send_at at time zone 'UTC','YYYYMMDDHH24MISS'),
    case when ${PHONE_SQL} ~ '^[+]?[0-9]{7,15}$' then '' else 'رقم هاتف العميل غير صالح' end
   from due join public.debts d on d.id=due.debt_id and d.owner_id=$1
   where ${BALANCE_SQL}>0 and not exists(select 1 from public.sms_outbox o where o.debt_id=d.id and o.owner_id=$1 and o.status in ('pending','processing'))
   on conflict(idempotency_key) do nothing returning debt_id
  )
  update public.reminder_settings r set
   last_sent_at=case when exists(select 1 from queued q where q.debt_id=r.debt_id) then now() else r.last_sent_at end,
   next_send_at=case when r.interval_minutes<1440 then now()+make_interval(mins=>r.interval_minutes)
    else r.next_send_at+make_interval(mins=>r.interval_minutes*(floor(extract(epoch from now()-r.next_send_at)/60/r.interval_minutes)::int+1)) end,
   updated_at=now()
  from due where r.debt_id=due.debt_id and r.owner_id=$1`,[owner,deviceId]);
}

// Result reported by the phone. Safe to repeat: a second identical report changes nothing.
async function applyAck(client,device,id,status,error){
 const reason=text(error,300);
 const where="id=$1 and device_id=$2";
 const sql={
  sent:["update public.sms_outbox set status='sent',sent_at=now(),processing_at=null,last_error='' where "+where+" and (status='processing' or (status='failed' and sent_at is null)) returning status",[]],
  delivered:["update public.sms_outbox set status='sent',sent_at=coalesce(sent_at,now()),delivered_at=now(),processing_at=null,last_error='' where "+where+" and status in ('processing','sent','failed') returning status",[]],
  undelivered:["update public.sms_outbox set status='failed',processing_at=null,last_error=left($3,300) where "+where+" and status in ('processing','sent') and delivered_at is null returning status",[reason||"أبلغت شبكة الاتصالات بعدم وصول الرسالة"]],
  failed:["update public.sms_outbox set status=case when attempts<3 then 'pending' else 'failed' end,scheduled_at=now()+interval '5 minutes',processing_at=null,last_error=left($3,300) where "+where+" and status='processing' returning status",[reason||"فشل الإرسال"]]
 }[status];
 if(!sql)return null;
 const q=await client.query(sql[0],[id,device.id,...sql[1]]);
 if(q.rowCount)return q.rows[0].status;
 const current=await client.query("select status from public.sms_outbox where "+where,[id,device.id]);
 return current.rows[0]?.status||null;
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function rollbackSend(client,res,status,body){
 await client.query("rollback");
 return send(res,status,body);
}

export default async function handler(req,res){
 res.setHeader("Cache-Control","no-store");
 if(req.method==="OPTIONS")return res.status(204).end();
 if(!["GET","POST","PATCH"].includes(req.method))return send(res,405,{error:"Method not allowed"});
 if(!process.env.NEON_DATABASE_URL||!process.env.NEON_AUTH_JWKS_URL||!process.env.NEON_AUTH_BASE_URL)return send(res,503,{error:"Backend configuration incomplete"});
 const action=String(req.query?.action||"");
 let client;
 try{
  client=await getPool().connect();
  await client.query("begin");

  if(action==="claim"||action==="ack"){
   if(req.method!=="POST")return await rollbackSend(client,res,405,{error:"Method not allowed"});
   const device=await workerDevice(client,req);
   if(!device)return await rollbackSend(client,res,401,{error:"رمز الهاتف غير صالح أو الربط موقوف"});
   await client.query("set local role qadaa_api");
   await client.query("select set_config('app.user_id',$1,true)",[device.owner_id]);
   await client.query("update public.sms_devices set last_seen_at=now(),app_info=$2 where id=$1",[device.id,text(req.headers["x-qadaa-app"],120)]);

   if(action==="ack"){
    const b=req.body||{},id=String(b.id||"");
    const status=UUID.test(id)?await applyAck(client,device,id,String(b.status||""),b.error):null;
    if(!status)return await rollbackSend(client,res,404,{error:"الرسالة غير موجودة"});
    await client.query("commit");
    return send(res,200,{ok:true,status});
   }

   // No result from the phone: it may or may not have sent, so never resend automatically.
   await client.query("update public.sms_outbox set status='failed',processing_at=null,last_error='لم يصل من الهاتف تأكيد الإرسال. ربما خرجت الرسالة، فلم تُعد المحاولة تلقائياً' where device_id=$1 and status='processing' and processing_at<now()-interval '10 minutes'",[device.id]);
   await generateDue(client,device.owner_id,device.id);
   // Refresh the amount at the moment of sending, in case a payment arrived while waiting.
   const q=await client.query(`with next as (select id from public.sms_outbox where owner_id=$2 and status='pending' and scheduled_at<=now() order by scheduled_at,created_at for update skip locked limit 1) update public.sms_outbox o set status='processing',attempts=attempts+1,processing_at=now(),device_id=$1,message=${MESSAGE_SQL} from next, public.debts d where o.id=next.id and d.id=o.debt_id and d.owner_id=$2 returning o.id,o.phone,o.message,o.attempts`,[device.id,device.owner_id]);
   await client.query("commit");
   return send(res,200,{message:q.rows[0]||null,poll_after:60});
  }

  let owner;
  try{owner=await ownerFrom(req)}catch{return await rollbackSend(client,res,401,{error:"جلسة الدخول غير صالحة"});}
  if(!owner)return await rollbackSend(client,res,401,{error:"يرجى تسجيل الدخول"});
  await client.query("set local role qadaa_api");
  await client.query("select set_config('app.user_id',$1,true)",[owner]);

  if(action==="history"&&req.method==="GET"){
   const debtId=String(req.query?.debt_id||"");
   if(debtId){
    const owns=await client.query("select id from public.debts where id=$1 and owner_id=$2",[debtId,owner]);
    if(!owns.rowCount)return await rollbackSend(client,res,404,{error:"الدين غير موجود"});
   }
   const q=await client.query("select id,debt_id,phone,status,attempts,scheduled_at,sent_at,delivered_at,last_error,created_at from public.sms_outbox where owner_id=$1 and ($2='' or debt_id=$2::uuid) order by created_at desc limit 100",[owner,debtId]);
   await client.query("commit");
   return send(res,200,{messages:q.rows});
  }
  if(action==="device"&&req.method==="GET"){
   const q=await client.query("select id,device_name,phone_number,enabled,last_seen_at,app_info,extract(epoch from now()-last_seen_at)::int as seen_seconds_ago from public.sms_devices where owner_id=$1",[owner]);
   if(q.rows[0]?.enabled)await generateDue(client,owner,q.rows[0].id);
   const rr=await client.query("select debt_id,enabled,cadence,interval_minutes,to_char(send_time,'HH24:MI') as send_time,weekday,next_send_at from public.reminder_settings where owner_id=$1",[owner]);
   await client.query("commit");
   return send(res,200,{device:q.rows[0]||null,reminders:rr.rows});
  }
  if(action==="device"&&req.method==="POST"){
   const b=req.body||{},phone=text(b.phone_number,20),name=text(b.device_name,80)||"هاتف المحل";
   if(!phoneOk(phone))return await rollbackSend(client,res,400,{error:"أدخل رقم الشريحة بصيغة دولية مثل +9677xxxxxxxx"});
   const deviceToken=randomBytes(32).toString("base64url");
   const q=await client.query("insert into public.sms_devices(owner_id,device_name,phone_number,token_hash,enabled) values($1,$2,$3,$4,true) on conflict(owner_id) do update set device_name=excluded.device_name,phone_number=excluded.phone_number,token_hash=excluded.token_hash,enabled=true,updated_at=now() returning id,device_name,phone_number,enabled,last_seen_at",[owner,name,phone,hash(deviceToken)]);
   await client.query("commit");
   return send(res,201,{device:q.rows[0],device_token:deviceToken});
  }
  if(action==="device"&&req.method==="PATCH"){
   const enabled=!!req.body?.enabled;
   const q=await client.query("update public.sms_devices set enabled=$2,updated_at=now() where owner_id=$1 returning id,enabled",[owner,enabled]);
   if(!q.rowCount)return await rollbackSend(client,res,404,{error:"لم يتم ربط هاتف بعد"});
   if(!enabled)await client.query("update public.sms_outbox set status='cancelled',processing_at=null where owner_id=$1 and status in ('pending','processing')",[owner]);
   await client.query("commit");
   return send(res,200,{device:q.rows[0]});
  }
  if(action==="reminder"&&req.method==="PATCH"){
   const b=req.body||{},debtId=String(b.debt_id||""),enabled=!!b.enabled;
   const interval=Number(b.interval_minutes),sendTime=String(b.send_time||"09:00"),weekday=Number(b.weekday);
   if(![60,120,1440,2880,4320,10080].includes(interval))return await rollbackSend(client,res,400,{error:"اختر فترة تذكير صحيحة"});
   if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(sendTime))return await rollbackSend(client,res,400,{error:"وقت الإرسال غير صحيح"});
   if(!Number.isInteger(weekday)||weekday<0||weekday>6)return await rollbackSend(client,res,400,{error:"يوم الإرسال غير صحيح"});
   const debt=await client.query("select id,customer_phone from public.debts where id=$1 and owner_id=$2",[debtId,owner]);
   if(!debt.rowCount)return await rollbackSend(client,res,404,{error:"الدين غير موجود"});
   const customerPhone=String(debt.rows[0].customer_phone||"").replace(/[^0-9]/g,"");
   const normalizedPhone=/^7[0-9]{8}$/.test(customerPhone)?"967"+customerPhone:customerPhone;
   if(enabled&&!phoneOk(normalizedPhone))return await rollbackSend(client,res,400,{error:"أضف رقم هاتف العميل الصحيح أولاً"});
   const device=await client.query("select id from public.sms_devices where owner_id=$1 and enabled=true",[owner]);
   if(enabled&&!device.rowCount)return await rollbackSend(client,res,400,{error:"اربط هاتف المحل أولاً"});
   const q=await client.query("insert into public.reminder_settings(debt_id,owner_id,enabled,cadence,interval_minutes,send_time,weekday,next_send_at) values($1,$2,$3,$4,$5,$6::time,$7::smallint,case when not $3 then null when $5<1440 then now() else (date_trunc('day',timezone('Asia/Aden',now()))+$6::time+make_interval(days=>case when $5=10080 then (($7::int-extract(dow from timezone('Asia/Aden',now()))::int+7)%7)+case when (($7::int-extract(dow from timezone('Asia/Aden',now()))::int+7)%7=0 and date_trunc('day',timezone('Asia/Aden',now()))+$6::time<=timezone('Asia/Aden',now())) then 7 else 0 end when date_trunc('day',timezone('Asia/Aden',now()))+$6::time<=timezone('Asia/Aden',now()) then 1 else 0 end)) at time zone 'Asia/Aden' end) on conflict(debt_id) do update set enabled=excluded.enabled,cadence=excluded.cadence,interval_minutes=excluded.interval_minutes,send_time=excluded.send_time,weekday=excluded.weekday,next_send_at=case when excluded.enabled and excluded.interval_minutes<1440 then greatest(now(),coalesce(reminder_settings.last_sent_at+make_interval(mins=>excluded.interval_minutes),now())) else excluded.next_send_at end,updated_at=now() returning debt_id,enabled,cadence,interval_minutes,to_char(send_time,'HH24:MI') as send_time,weekday,next_send_at",[debtId,owner,enabled,interval===10080?"weekly":"twice_weekly",interval,sendTime,weekday]);
   if(!enabled)await client.query("update public.sms_outbox set status='cancelled',processing_at=null where debt_id=$1 and owner_id=$2 and status='pending' and idempotency_key like 'auto:%'",[debtId,owner]);
   if(enabled)await generateDue(client,owner,device.rows[0].id);
   await client.query("commit");
   return send(res,200,{reminder:q.rows[0]});
  }
  if(action==="send"&&req.method==="POST"){
   const debtId=String(req.body?.debt_id||"");
   if(!UUID.test(debtId))return await rollbackSend(client,res,400,{error:"معرّف الدين غير صحيح"});
   const device=await client.query("select id from public.sms_devices where owner_id=$1 and enabled=true",[owner]);
   if(!device.rowCount)return await rollbackSend(client,res,400,{error:"اربط هاتف المحل أولاً"});
   const debt=await client.query(`select ${PHONE_SQL} as phone,${BALANCE_SQL}>0 as owes from public.debts d where d.id=$1 and d.owner_id=$2 for update`,[debtId,owner]);
   if(!debt.rowCount)return await rollbackSend(client,res,404,{error:"الدين غير موجود"});
   if(!debt.rows[0].owes)return await rollbackSend(client,res,400,{error:"هذا الدين مسدّد"});
   if(!phoneOk(debt.rows[0].phone))return await rollbackSend(client,res,400,{error:"رقم هاتف العميل غير صالح"});
   const open=await client.query("select id from public.sms_outbox where debt_id=$1 and owner_id=$2 and status in ('pending','processing')",[debtId,owner]);
   if(open.rowCount)return await rollbackSend(client,res,409,{error:"توجد رسالة لهذا الدين بانتظار الإرسال"});
   await client.query(`insert into public.sms_outbox(owner_id,debt_id,device_id,phone,message,status,scheduled_at,idempotency_key) select d.owner_id,d.id,$3::uuid,$4,${MESSAGE_SQL},'pending',now(),'manual:'||gen_random_uuid()::text from public.debts d where d.id=$1 and d.owner_id=$2`,[debtId,owner,device.rows[0].id,debt.rows[0].phone]);
   await client.query("commit");
   return send(res,201,{queued:true});
  }
  return await rollbackSend(client,res,404,{error:"المسار غير موجود"});
 }catch(e){
  try{await client?.query("rollback")}catch{}
  console.error("qadaa sms api error",e.code,e.message);
  return send(res,500,{error:"حدث خطأ في خدمة الرسائل"});
 }finally{client?.release();}
}
