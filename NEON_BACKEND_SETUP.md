# قضاء الديون — تجهيز الحسابات السحابية

## نموذج الحسابات
- أي شخص يستطيع إنشاء حسابه بالبريد الإلكتروني وكلمة المرور.
- لا يوجد مدير عام أو حساب مشترك.
- كل دين ودفعة مرتبطان بمعرّف مستخدم Neon Auth الذي تم التحقق من جلسته.
- لا يقبل الخادم معرّف صاحب الحساب من المتصفح؛ يستخرجه من JWT موثّق.
- طبقة RLS مفعّلة مع FORCE ROW LEVEL SECURITY وسياسات تربط السجلات بسياق المستخدم داخل المعاملة.\n- طلبات API تنفّذ SQL تحت دور قاعدة بيانات محدود `qadaa_api` بصلاحية `NOBYPASSRLS`؛ تم التحقق من أن الدور ليس superuser ولا يتجاوز RLS.

## Neon
المشروع المخصص: `wild-sea-17565871`، الفرع `production`، قاعدة البيانات `neondb`.
تم تفعيل Neon Auth Managed Better Auth، كما تم إنشاء الجداول التالية في مخطط public:
- debts
- payments
- reminder_settings
- sms_outbox

ملف المخطط المرجعي: `neon/migrations/20261222170000_qadaa_neon_schema.sql`.

## إعداد Vercel المطلوب قبل التشغيل
يجب إنشاء/ربط مشروع Vercel بهذا المستودع ثم إضافة المتغيرات التالية في إعدادات المشروع (Production وPreview حسب بيئة الاختبار):
- `NEON_DATABASE_URL`: سلسلة اتصال Neon pooled، سرية على الخادم فقط.
- `NEON_AUTH_BASE_URL`: عنوان Neon Auth لهذا الفرع.
- `NEON_AUTH_JWKS_URL`: عنوان JWKS لهذا الفرع.

لا تضع `NEON_DATABASE_URL` في متغير يبدأ بـ `VITE_` أو `NEXT_PUBLIC_`، ولا تضعه في ملفات الواجهة.

بعد معرفة عنوان Vercel النهائي، أضف أصل الموقع (origin) إلى قائمة Neon Auth Trusted Origins. لا يمكن إتمام هذه الخطوة قبل تحديد النطاق الفعلي.

## حالة التنفيذ
- مشروع Vercel `qadaa-debt-app` مرتبط بالمستودع، وينشر الفرع `main` تلقائياً.
- يجب أن يبقى `https://qadaa-debt-app.vercel.app` ضمن Trusted Domains في Neon Auth.
- رابط المصادقة مكرر في `vercel.json`؛ إذا تغيّر الفرع أو `NEON_AUTH_BASE_URL` فعدّله هناك أيضاً.
- JWT الصادر من Neon Auth يحمل `iss` و`aud` بقيمة أصل الرابط (origin) فقط.
