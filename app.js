// Auth requests go to /api/auth/* on this same origin (rewritten to Neon Auth in vercel.json),
// so the session cookie is first-party and survives closing the app on Android.
const AUTH='/api/auth';
const $=id=>document.getElementById(id);
let token=null,debts=[],editing=null,paying=null,signup=false,loaded=false,currentKey=null,requestId=null,smsDevice=null,reminders={},smsHistory={};

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>Number(n||0).toLocaleString('ar-YE',{maximumFractionDigits:2})+' ر.ي';
// Accept Arabic-Indic and Persian digits and Arabic separators from Arabic keyboards.
const latin=s=>String(s).replace(/[٠-٩]/g,c=>c.charCodeAt(0)-0x660).replace(/[۰-۹]/g,c=>c.charCodeAt(0)-0x6f0);
const parseAmount=s=>{const v=latin(s).replace(/[\s٬,]/g,'').replace('٫','.');return /^\d+(\.\d{1,2})?$/.test(v)?Number(v):NaN};
const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
const newId=()=>crypto.randomUUID();
const paid=d=>d.payments.reduce((s,p)=>s+Math.round(p.amount*100),0)/100;
const left=d=>(Math.round(d.amount*100)-Math.round(paid(d)*100))/100;

function smsNumber(phone){let n=latin(phone).replace(/[^\d+]/g,'');if(/^7\d{8}$/.test(n))n='+967'+n;else if(n.startsWith('00'))n='+'+n.slice(2);else if(/^967\d{9}$/.test(n))n='+'+n;return n}
function smsLink(d){const body='السلام عليكم '+d.customer+'، نذكّركم بأن المبلغ المتبقي عليكم '+money(left(d))+'. وشكراً لكم.';return 'sms:'+smsNumber(d.phone)+'?body='+encodeURIComponent(body)}

async function request(url,options={}){
 let r;
 try{r=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(30000),...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}})}
 catch{const e=new Error('تعذر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.');e.offline=true;throw e}
 const data=await r.json().catch(()=>null);
 return {r,data};
}

// Returns {user, jwt}, or null when there is no session. Throws when the server cannot be reached.
async function getSession(){
 const {r,data}=await request(AUTH+'/get-session');
 if(r.status===401)return null;
 if(!r.ok)throw new Error('تعذر التحقق من الجلسة. أعد المحاولة.');
 if(!data?.user)return null;
 let jwt=r.headers.get('set-auth-jwt');
 if(!jwt){const t=await request(AUTH+'/token');jwt=t.data?.token||null}
 if(!jwt)throw new Error('تعذر الحصول على رمز الجلسة. أعد المحاولة.');
 return {user:data.user,jwt};
}

async function api(path,options={},retried=false){
 if(!token){const s=await getSession();if(!s){showAuth();throw new Error('انتهت الجلسة. سجّل الدخول مرة أخرى.')}token=s.jwt}
 const {r,data}=await request(path,{...options,headers:{Authorization:'Bearer '+token}});
 // The access token lives 15 minutes: fetch a fresh one once before giving up.
 if(r.status===401&&!retried){token=null;return api(path,options,true)}
 if(!r.ok)throw new Error(data?.error||'تعذر الاتصال بالخادم');
 return data;
}

function view(name){for(const v of ['loading','auth','app'])$(v+'View').classList.toggle('hidden',v!==name);$('logoutBtn').classList.toggle('hidden',name!=='app')}
function closeAll(){document.querySelectorAll('dialog[open]').forEach(d=>d.close())}
function showAuth(){if(signup)$('authSwitch').click();$('authPassword').value='';token=null;debts=[];loaded=false;currentKey=null;closeAll();history.replaceState(null,'',location.pathname+location.search);$('search').value='';userEmail='';$('accountLabel').textContent='ديونك وعملاؤك في حسابك الخاص';view('auth');renderRoute();render()}
function showApp(s){token=s.jwt;debts=[];loaded=false;userEmail=s.user.email;view('app');renderRoute();load()}

async function load(){
 const status=$('syncStatus');status.className='msg';status.textContent='جارٍ تحميل البيانات…';
 try{
  const data=await api('/api/debts');
  debts=(data.debts||[]).map(d=>({id:d.id,customer:d.customer_name,phone:d.customer_phone||'',amount:Number(d.principal),date:String(d.debt_date).slice(0,10),notes:d.notes||'',payments:(d.payments||[]).map(p=>({id:p.id,amount:Number(p.amount),date:String(p.paid_at).slice(0,10),note:p.note||''}))}));
  loaded=true;render();await loadSmsState();status.textContent='';
 }catch(e){status.className='msg error';status.textContent=e.message}
}

// The phone polls every minute, so a longer silence means it is not running in the background.
const phoneSilent=()=>!!smsDevice?.enabled&&(smsDevice.seen_seconds_ago==null||smsDevice.seen_seconds_ago>600);
const when=t=>new Date(t).toLocaleString('ar-YE');
let smsSnapshot='';
async function loadSmsState(){
 try{
  const data=await api('/api/sms?action=device');smsDevice=data.device||null;reminders={};smsHistory={};
  for(const r of data.reminders||[])reminders[r.debt_id]=r;
  const history=await api('/api/sms?action=history');
  for(const m of history.messages||[]){(smsHistory[m.debt_id]??=[]).push(m)}
  const d=smsDevice;
  $('smsDeviceStatus').textContent=!d?'لم يتم ربط هاتف بعد.':!d.enabled?'الإرسال متوقف حالياً':'الهاتف مربوط: '+d.device_name+' · '+d.phone_number+(d.last_seen_at?' · آخر اتصال '+when(d.last_seen_at):' · لم يتصل بعد');
  $('smsWarning').textContent=phoneSilent()?'⚠ هاتف المحل لا يتصل منذ أكثر من 10 دقائق، ولن تخرج أي رسالة. افتح تطبيق «مرسل الرسائل» وتأكد من الإنترنت ومن استثنائه من توفير البطارية.':d?.enabled&&!d.app_info?'⚠ حدّث تطبيق «مرسل الرسائل» إلى أحدث إصدار.':'';
  if(document.activeElement!==$('smsDeviceName'))$('smsDeviceName').value=d?.device_name||'هاتف المحل';
  if(document.activeElement!==$('smsPhoneNumber'))$('smsPhoneNumber').value=d?.phone_number||'';
  $('pauseSmsBtn').disabled=!d||!d.enabled;
  $('settingsBtn').classList.toggle('alert',phoneSilent());$('settingsBtn').setAttribute('aria-label',phoneSilent()?'الإعدادات: هاتف المحل لا يتصل':'الإعدادات');
  // Re-render only on change, so a half-chosen reminder setting is not reset under the user's finger.
  const next=JSON.stringify([reminders,smsHistory,phoneSilent(),!!smsDevice?.enabled]);
  if(next!==smsSnapshot){smsSnapshot=next;render()}
 }catch(e){$('smsDeviceMessage').textContent=e.message}
}
async function sendNow(debt,button){
 if(!confirm('إرسال رسالة تذكير الآن إلى '+debt.customer+'؟'))return;
 button.disabled=true;
 try{await api('/api/sms?action=send',{method:'POST',body:JSON.stringify({debt_id:debt.id})});await loadSmsState()}
 catch(e){alert(e.message)}finally{button.disabled=false}
}
setInterval(()=>{if(token&&!document.hidden&&!$('appView').classList.contains('hidden')&&!document.activeElement?.matches('#customerView select,#customerView input'))loadSmsState()},30000);
async function registerSmsDevice(){
 const button=$('registerSmsBtn');button.disabled=true;$('smsDeviceMessage').textContent='';
 try{
  const phone=smsNumber($('smsPhoneNumber').value.trim());
  const data=await api('/api/sms?action=device',{method:'POST',body:JSON.stringify({phone_number:phone,device_name:$('smsDeviceName').value.trim()||'هاتف المحل'})});
  smsDevice=data.device;$('smsDeviceToken').value=data.device_token;$('smsTokenArea').classList.remove('hidden');
  $('smsDeviceStatus').textContent='تم إنشاء رمز الربط. انسخه إلى هاتف المحل لتشغيل عامل الإرسال.';
  $('pauseSmsBtn').disabled=false;$('smsDeviceMessage').textContent='تم ربط رقم الشريحة. لم تُرسل أي رسالة حتى الآن.';
 }catch(e){$('smsDeviceMessage').textContent=e.message}
 finally{button.disabled=false}
}
async function toggleReminder(debt,enabled,button){
 button.disabled=true;
 try{
  const interval=Number(document.getElementById('reminderInterval-'+debt.id)?.value||10080);
  const sendTime=document.getElementById('reminderTime-'+debt.id)?.value||'09:00';
  const weekday=Number(document.getElementById('reminderDay-'+debt.id)?.value||1);
  const data=await api('/api/sms?action=reminder',{method:'PATCH',body:JSON.stringify({debt_id:debt.id,enabled,interval_minutes:interval,send_time:sendTime,weekday})});
  reminders[debt.id]=data.reminder;render();await loadSmsState();
 }catch(e){alert(e.message);button.disabled=false}
}
function smsStatusLabel(m){
 if(m.delivered_at)return 'وصلت إلى هاتف العميل';
 if(m.status==='pending'&&phoneSilent())return 'بانتظار الهاتف (الهاتف لا يتصل)';
 const labels={pending:'بانتظار الإرسال',processing:'استلمها الهاتف',sent:'خرجت من هاتفك، ولم يتأكد وصولها',failed:'فشل الإرسال',cancelled:'أُلغيت'};
 return labels[m.status]||m.status;
}
function smsLogHtml(list){
 const items=list.flatMap(d=>(smsHistory[d.id]||[]).map(m=>({m,d}))).sort((a,b)=>new Date(b.m.created_at)-new Date(a.m.created_at));
 if(!items.length)return '<div class="card muted">لا توجد رسائل بعد.</div>';
 return '<div class="card">'+items.map(({m,d})=>{const failed=m.status==='failed',ok=!!m.delivered_at||m.status==='sent';return '<div class="entry"><div><span class="pill '+(failed?'sms-failed':ok?'paid':'')+'">'+(failed?'✕ ':ok?'✓ ':'… ')+esc(smsStatusLabel(m))+'</span><div class="muted">'+esc(when(m.delivered_at||m.sent_at||m.created_at))+(list.length>1?' · دين '+money(d.amount):'')+'</div>'+(m.last_error?'<div class="msg error">'+esc(m.last_error)+'</div>':'')+'</div></div>'}).join('')+'</div>';
}
function reminderControls(d){
 const r=reminders[d.id]||{},interval=Number(r.interval_minutes||(r.cadence==='twice_weekly'?4320:10080));
 const choices=[[60,'كل ساعة'],[120,'كل ساعتين'],[1440,'كل يوم'],[2880,'كل يومين'],[4320,'كل 3 أيام'],[10080,'أسبوعياً']];
 const days=['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
 const next=r.enabled&&r.next_send_at?'<div class="muted">التذكير القادم: '+esc(when(r.next_send_at))+'</div>':'';
 return '<div class="card"><div class="row"><b>دين '+money(d.amount)+'</b><span class="pill '+(r.enabled?'paid':'')+'">'+(r.enabled?'التذكير يعمل':'التذكير متوقف')+'</span></div><div class="muted">بتاريخ <bdi>'+esc(d.date)+'</bdi> · المتبقي '+money(left(d))+'</div>'+next+'<label>التكرار<select id="reminderInterval-'+d.id+'">'+choices.map(([v,n])=>'<option value="'+v+'" '+(interval===v?'selected':'')+'>'+n+'</option>').join('')+'</select></label><label>وقت الإرسال<input id="reminderTime-'+d.id+'" type="time" value="'+esc(r.send_time||'09:00')+'"></label><label>يوم الإرسال الأسبوعي<select id="reminderDay-'+d.id+'">'+days.map((n,i)=>'<option value="'+i+'" '+(Number(r.weekday??1)===i?'selected':'')+'>'+n+'</option>').join('')+'</select></label><div class="actions"><button type="button" data-action="reminder" data-enabled="'+(r.enabled?'true':'false')+'" data-id="'+d.id+'">'+(r.enabled?'حفظ إعدادات التذكير':'تشغيل التذكير')+'</button>'+(smsDevice?.enabled?'<button type="button" class="alt" data-action="send-now" data-id="'+d.id+'">إرسال الآن</button>':'')+(r.enabled?'<button type="button" class="alt" data-action="reminder-stop" data-id="'+d.id+'">إيقاف التذكير</button>':'')+'</div></div>';
}

// There is no customer table: a customer is every debt that shares a name and phone number.
const keyOf=d=>d.customer.trim()+'|'+smsNumber(d.phone);
function customers(){
 const map=new Map();
 for(const d of debts){const key=keyOf(d);const c=map.get(key)||{key,customer:d.customer,phone:d.phone,list:[]};c.list.push(d);map.set(key,c)}
 return [...map.values()].sort((a,b)=>a.customer.localeCompare(b.customer,'ar'));
}
const sum=(list,f)=>list.reduce((s,d)=>s+Math.round(f(d)*100),0)/100;

// Pages are kept in the address, so the Android back button returns to the customer list.
let userEmail='';
const route=()=>location.hash==='#settings'?{page:'settings'}:location.hash.startsWith('#customer=')?{page:'customer',id:location.hash.slice(10)}:{page:'home'};
function go(hash){history.pushState({inApp:true},'',hash||location.pathname+location.search);renderRoute();scrollTo(0,0)}
function goHome(){history.replaceState(null,'',location.pathname+location.search);renderRoute()}
function currentCustomer(){
 const all=customers(),id=route().id;
 let c=all.find(x=>x.list.some(d=>d.id===id));
 // The debt in the address was deleted: stay with the same customer if other debts remain.
 if(!c){c=all.find(x=>x.key===currentKey);if(c)history.replaceState(history.state,'','#customer='+c.list[0].id)}
 return c||null;
}
function renderRoute(){
 if($('appView').classList.contains('hidden')){$('backBtn').classList.add('hidden');$('settingsBtn').classList.add('hidden');$('pageTitle').textContent='قضاء الديون';return}
 const page=route().page;
 $('homeView').classList.toggle('hidden',page!=='home');$('customerView').classList.toggle('hidden',page!=='customer');$('settingsView').classList.toggle('hidden',page!=='settings');
 $('backBtn').classList.toggle('hidden',page==='home');$('settingsBtn').classList.toggle('hidden',page!=='home');
 $('pageTitle').textContent=page==='settings'?'الإعدادات':page==='customer'?'صفحة العميل':'قضاء الديون';
 $('accountLabel').textContent=userEmail;
 render();
}

function render(){
 const total=sum(debts,d=>d.amount),collected=sum(debts,paid);
 $('totalDebt').textContent=money(total);$('totalPaid').textContent=money(collected);$('totalDue').textContent=money(total-collected);
 $('customerNames').innerHTML=[...new Set(debts.map(d=>d.customer))].map(n=>'<option value="'+esc(n)+'">').join('');
 const all=customers(),q=latin($('search').value.trim()).toLowerCase();
 const found=all.filter(c=>latin(c.customer+' '+c.phone).toLowerCase().includes(q));
 $('customerCount').textContent=loaded&&all.length?'العملاء ('+found.length.toLocaleString('ar-YE')+')':'';
 $('list').innerHTML=found.map(c=>'<button type="button" class="customer" data-id="'+c.list[0].id+'"><span class="avatar" aria-hidden="true">'+esc(c.customer.trim().charAt(0))+'</span><span class="name">'+esc(c.customer)+'</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>').join('')||(loaded?'<div class="empty">'+(q?'لا يوجد عميل بهذا الاسم.':'لا يوجد عملاء بعد.')+'</div>':'');
 if(route().page==='customer'&&!$('appView').classList.contains('hidden'))renderCustomer();
}

function renderCustomer(){
 const box=$('customerView');
 if(!loaded){box.innerHTML='';return}
 const c=currentCustomer();
 if(!c)return goHome();
 currentKey=c.key;
 const list=c.list,amount=sum(list,d=>d.amount),collected=sum(list,paid),rest=sum(list,left),open=list.filter(d=>left(d)>0);
 const debtCards=list.map(d=>{const r=left(d),id=' data-id="'+d.id+'"';return '<div class="card"><div class="row"><div><div class="amount">'+money(d.amount)+'</div><div class="muted">بتاريخ <bdi>'+esc(d.date)+'</bdi></div></div><span class="pill '+(r<=0?'paid':'')+'">'+(r<=0?'✓ مسدّد':'متبقٍ '+money(r))+'</span></div>'+(d.notes?'<div class="muted">'+esc(d.notes)+'</div>':'')+'<div class="actions">'+(r>0?'<button type="button" data-action="pay"'+id+'>سداد</button>':'')+(r>0&&d.phone?'<a class="btn alt" href="'+esc(smsLink(d))+'">تذكير SMS</a>':'')+'<button type="button" class="alt" data-action="edit"'+id+'>تعديل</button><button type="button" class="danger" data-action="delete"'+id+'>حذف</button></div></div>'}).join('');
 // Account statement: every debt and payment in date order with the running balance.
 let balance=0;
 const statement=list.flatMap(d=>[{date:d.date,cents:Math.round(d.amount*100),label:'دين',note:d.notes,order:0},...d.payments.map(p=>({date:p.date,cents:-Math.round(p.amount*100),label:'دفعة',note:p.note,order:1,payment:p.id}))])
  .sort((a,b)=>a.date.localeCompare(b.date)||a.order-b.order)
  .map(e=>{balance+=e.cents;return '<div class="entry"><div><b>'+e.label+' '+money(Math.abs(e.cents)/100)+'</b><div class="muted"><bdi>'+esc(e.date)+'</bdi>'+(e.note?' · '+esc(e.note):'')+'</div></div><div class="side"><div class="muted">الرصيد</div><b>'+money(balance/100)+'</b></div>'+(e.payment?'<button type="button" class="danger" data-payment="'+e.payment+'">حذف</button>':'')+'</div>'}).join('');
 const reachable=open.filter(d=>d.phone);
 const reminderHtml=(smsDevice?.enabled?'':'<div class="card"><div class="muted">لم يُربط هاتف المحل أو أن الإرسال متوقف.</div><div class="actions"><button type="button" class="alt" data-action="settings">فتح إعدادات الهاتف</button></div></div>')
  +(phoneSilent()?'<div class="msg error">هاتف المحل لا يتصل منذ أكثر من 10 دقائق، ولن تخرج أي رسالة.</div>':'')
  +(reachable.map(reminderControls).join('')||'<div class="card muted">'+(open.length?'أضف رقم هاتف العميل لتفعيل الرسائل التلقائية.':'لا يوجد مبلغ متبقٍ لإرسال تذكير عنه.')+'</div>');
 box.innerHTML='<div class="card profile"><div><h2>'+esc(c.customer)+'</h2><bdi>'+esc(c.phone||'بدون رقم هاتف')+'</bdi></div>'+(c.phone?'<a class="btn alt" href="tel:'+esc(smsNumber(c.phone))+'">اتصال</a>':'')+'</div>'
  +'<div class="stats"><div class="card due"><small>المبلغ المتبقي</small><strong>'+money(rest)+'</strong></div><div class="card"><small>إجمالي الدين</small><strong>'+money(amount)+'</strong></div><div class="card"><small>إجمالي المدفوع</small><strong>'+money(collected)+'</strong></div></div>'
  +'<div class="actions">'+(open.length?'<button type="button" data-action="add-payment">＋ إضافة دفعة</button>':'')+'<button type="button" class="navy" data-action="add-debt">＋ دين جديد</button></div>'
  +'<h3>الديون</h3>'+debtCards
  +'<h3>كشف الحساب وسجل الدفعات</h3><div class="card">'+statement+'</div>'
  +'<h3>الرسائل التلقائية وجدولتها</h3>'+reminderHtml
  +'<h3>سجل الرسائل</h3>'+smsLogHtml(list)
  +'<h3>إدارة العميل</h3><div class="actions"><button type="button" class="alt" data-action="edit-customer">تعديل بيانات العميل</button><button type="button" class="danger" data-action="delete-customer">حذف العميل</button></div>';
}

function showForm(d,forCustomer){
 editing=d?.id||null;requestId=newId();
 $('formTitle').textContent=d?'تعديل الدين':forCustomer?'دين جديد':'عميل جديد';
 $('customer').value=d?.customer||forCustomer?.customer||'';$('phone').value=d?.phone||forCustomer?.phone||'';
 $('customer').readOnly=$('phone').readOnly=!!forCustomer;
 $('amount').value=d?.amount||'';$('date').value=d?.date||today();$('notes').value=d?.notes||'';
 $('debtError').textContent='';$('debtDialog').showModal();
}
function selectPayDebt(id){
 const d=debts.find(x=>x.id===id);paying=id;requestId=newId();
 $('payTitle').textContent='دفعة من '+d.customer;$('payLeft').textContent='المتبقي: '+money(left(d));
}
function showPay(list){
 $('payDebt').innerHTML=list.map(d=>'<option value="'+d.id+'">'+esc('متبقي '+money(left(d))+' من '+money(d.amount))+'</option>').join('');
 $('payDebtField').classList.toggle('hidden',list.length<2);
 selectPayDebt(list[0].id);
 $('payAmount').value='';$('payNote').value='';$('payDate').value=today();$('payError').textContent='';$('payDialog').showModal();
}
$('payDebt').onchange=e=>selectPayDebt(e.target.value);
function showCustomerForm(c){
 $('editName').value=c.customer;$('editPhone').value=c.phone;$('customerError').textContent='';$('customerDialog').showModal();
}

// Disable the button while saving, and keep the form open with the error if saving fails.
async function submit(form,errorBox,work){
 const button=form.querySelector('[type=submit]');if(button.disabled)return;
 button.disabled=true;errorBox.textContent='';
 try{await work()}catch(e){errorBox.textContent=e.message}finally{button.disabled=false}
}

$('debtForm').onsubmit=e=>{e.preventDefault();submit(e.target,$('debtError'),async()=>{
 const b={customer_name:$('customer').value.trim(),customer_phone:latin($('phone').value.trim()),principal:parseAmount($('amount').value),debt_date:$('date').value,notes:$('notes').value.trim()};
 if(!b.customer_name)throw new Error('اكتب اسم العميل');
 if(!(b.principal>0))throw new Error('اكتب قيمة دين صحيحة');
 const added=!editing&&route().page==='home',id=requestId;
 await api('/api/debts',{method:editing?'PATCH':'POST',body:JSON.stringify(editing?{id:editing,...b}:{request_id:requestId,...b})});
 $('debtDialog').close();await load();
 // A new customer opens straight on their own page.
 if(added&&debts.some(d=>d.id===id))go('#customer='+id);
})};

$('payForm').onsubmit=e=>{e.preventDefault();submit(e.target,$('payError'),async()=>{
 const d=debts.find(x=>x.id===paying),amount=parseAmount($('payAmount').value);
 if(!(amount>0))throw new Error('اكتب مبلغاً صحيحاً');
 if(d&&amount>left(d))throw new Error('المبلغ أكبر من المتبقي');
 await api('/api/debts',{method:'POST',body:JSON.stringify({action:'payment',request_id:requestId,debt_id:paying,amount,paid_at:$('payDate').value,note:$('payNote').value.trim()})});
 $('payDialog').close();await load();
})};

// The customer's data is stored on each of their debts, so an edit updates all of them.
$('customerForm').onsubmit=e=>{e.preventDefault();submit(e.target,$('customerError'),async()=>{
 const c=currentCustomer(),name=$('editName').value.trim(),phone=latin($('editPhone').value.trim());
 if(!c)throw new Error('العميل غير موجود');
 if(!name)throw new Error('اكتب اسم العميل');
 try{for(const d of c.list)await api('/api/debts',{method:'PATCH',body:JSON.stringify({id:d.id,customer_name:name,customer_phone:phone,principal:d.amount,debt_date:d.date,notes:d.notes})})}
 catch(err){await load();throw err}
 $('customerDialog').close();await load();
})};

async function deleteCustomer(c,button){
 const payments=c.list.reduce((n,d)=>n+d.payments.length,0);
 if(!confirm('حذف العميل '+c.customer+' نهائياً؟\nسيُحذف معه: الديون ('+c.list.length+') والدفعات ('+payments+') وإعدادات التذكير وسجل رسائله. لا يمكن التراجع.'))return;
 button.disabled=true;currentKey=null;
 try{for(const d of c.list)await api('/api/debts?id='+encodeURIComponent(d.id),{method:'DELETE'});goHome();await load()}
 catch(err){alert(err.message);await load()}
}

$('list').onclick=e=>{const b=e.target.closest('button.customer');if(b)go('#customer='+b.dataset.id)};

$('customerView').onclick=async e=>{
 const b=e.target.closest('button[data-action],button[data-payment]');if(!b)return;
 const c=currentCustomer();if(!c)return;
 if(b.dataset.payment){
  if(!confirm('حذف هذه الدفعة؟'))return;
  b.disabled=true;
  try{await api('/api/debts?payment_id='+encodeURIComponent(b.dataset.payment),{method:'DELETE'});await load()}catch(err){alert(err.message);b.disabled=false}
  return;
 }
 const action=b.dataset.action;
 if(action==='settings')return go('#settings');
 if(action==='add-debt')return showForm(null,c);
 if(action==='add-payment')return showPay(c.list.filter(d=>left(d)>0));
 if(action==='edit-customer')return showCustomerForm(c);
 if(action==='delete-customer')return deleteCustomer(c,b);
 const d=debts.find(x=>x.id===b.dataset.id);if(!d)return;
 if(action==='edit')showForm(d);
 if(action==='pay')showPay([d]);
 if(action==='reminder')await toggleReminder(d,true,b);
 if(action==='send-now')await sendNow(d,b);
 if(action==='reminder-stop')await toggleReminder(d,false,b);
 if(action==='delete'&&confirm('حذف دين '+d.customer+' وجميع دفعاته نهائياً؟')){
  b.disabled=true;
  try{await api('/api/debts?id='+encodeURIComponent(d.id),{method:'DELETE'});await load()}catch(err){alert(err.message);b.disabled=false}
 }
};

function message(text,kind='error'){$('authMessage').className='msg '+kind;$('authMessage').textContent=text}
const AUTH_ERRORS={INVALID_EMAIL_OR_PASSWORD:'البريد أو كلمة المرور غير صحيحة',USER_ALREADY_EXISTS:'هذا البريد مسجل من قبل، سجّل الدخول',USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:'هذا البريد مسجل من قبل، سجّل الدخول',EMAIL_NOT_VERIFIED:'يلزم تأكيد بريدك الإلكتروني أولاً',PASSWORD_TOO_SHORT:'كلمة المرور قصيرة',INVALID_ORIGIN:'عنوان التطبيق غير مضاف إلى النطاقات الموثوقة في Neon Auth'};

$('authSwitch').onclick=()=>{
 signup=!signup;
 $('authTitle').textContent=signup?'إنشاء حساب جديد':'دخول إلى حسابك';
 $('nameField').classList.toggle('hidden',!signup);
 $('authPassword').autocomplete=signup?'new-password':'current-password';
 $('authSubmit').textContent=signup?'إنشاء الحساب':'دخول';
 $('authSwitch').textContent=signup?'لديك حساب؟ سجّل الدخول':'ليس لديك حساب؟ أنشئ حساباً جديداً';
 message('','');
};

$('authForm').onsubmit=async e=>{
 e.preventDefault();$('authSubmit').disabled=true;message('جارٍ تنفيذ الطلب…','ok');
 try{
  const email=$('authEmail').value.trim(),password=$('authPassword').value;
  const body=signup?{name:$('authName').value.trim()||email.split('@')[0],email,password}:{email,password};
  const {r,data}=await request(AUTH+(signup?'/sign-up/email':'/sign-in/email'),{method:'POST',body:JSON.stringify(body)});
  if(!r.ok)throw new Error(AUTH_ERRORS[data?.code]||data?.message||'تعذر إكمال العملية');
  const s=await getSession();
  if(!s)throw new Error(signup?'أُنشئ الحساب. إن وصلتك رسالة تأكيد فافتحها، ثم سجّل الدخول.':'لم تُحفظ الجلسة. تأكد من السماح بملفات تعريف الارتباط.');
  $('authPassword').value='';message('','');showApp(s);
 }catch(err){message(err.message)}
 finally{$('authSubmit').disabled=false}
};

$('logoutBtn').onclick=async()=>{
 $('logoutBtn').disabled=true;
 try{const {r}=await request(AUTH+'/sign-out',{method:'POST',body:'{}'});if(!r.ok&&r.status!==401)throw new Error('تعذر تسجيل الخروج');showAuth()}
 // Stay signed in on screen if the server did not end the session.
 catch(err){alert(err.message)}
 finally{$('logoutBtn').disabled=false}
};

document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('registerSmsBtn').onclick=registerSmsDevice;
$('pauseSmsBtn').onclick=async()=>{if(!confirm('إيقاف إرسال الرسائل من هذا الهاتف؟'))return;try{await api('/api/sms?action=device',{method:'PATCH',body:JSON.stringify({enabled:false})});await loadSmsState();$('smsDeviceMessage').textContent='تم إيقاف الإرسال.'}catch(e){$('smsDeviceMessage').textContent=e.message}};
$('openNativeSmsBtn').onclick=()=>{const value=$('smsDeviceToken').value.trim();if(!value){$('smsDeviceMessage').textContent='أنشئ رمز الربط أولاً.';return;}location.href='intent://pair?token='+encodeURIComponent(value)+'#Intent;scheme=qadaa;package=com.regm2025.qadaa.sender;end';setTimeout(()=>$('smsDeviceMessage').textContent='إذا لم يفتح التطبيق، ثبّت تطبيق مرسل الرسائل أولاً ثم أعد المحاولة.',1800)};
$('copySmsTokenBtn').onclick=async()=>{try{await navigator.clipboard.writeText($('smsDeviceToken').value);$('smsDeviceMessage').textContent='تم نسخ الرمز.'}catch{$('smsDeviceToken').select();$('smsDeviceMessage').textContent='حدد الرمز وانسخه يدوياً.'}};
$('addBtn').onclick=()=>showForm();$('search').oninput=render;$('refreshBtn').onclick=load;
$('settingsBtn').onclick=()=>go('#settings');
$('backBtn').onclick=()=>history.state?.inApp?history.back():goHome();
addEventListener('popstate',()=>{closeAll();renderRoute()});

async function start(){
 view('loading');$('loadingText').textContent='جارٍ فتح حسابك…';$('retryBtn').classList.add('hidden');
 try{const s=await getSession();if(s)showApp(s);else showAuth()}
 // A network failure is not a logout: offer a retry.
 catch(e){$('loadingText').textContent=e.message;$('retryBtn').classList.remove('hidden')}
}
$('retryBtn').onclick=start;
start();
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
