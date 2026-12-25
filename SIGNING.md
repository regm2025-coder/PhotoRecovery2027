# توقيع تطبيق مرسل الرسائل

- كل إصدار يجب أن يُوقَّع بالمفتاح نفسه (alias: `qadaa`)، وبصمته في `app/signing-cert-sha256.txt`.
- ملف المفتاح وكلمة مروره **لا يُرفعان إلى المستودع أبداً**.
- للتوقيع التلقائي: أضف في GitHub ضمن Settings ← Secrets and variables ← Actions السرّين
  `SIGNING_KEYSTORE_B64` (ملف المفتاح بترميز base64) و`SIGNING_PASSWORD`.
- ارفع `versionCode` و`versionName` في `app/build.gradle` مع كل إصدار.
