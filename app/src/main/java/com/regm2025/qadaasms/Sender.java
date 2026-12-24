package com.regm2025.qadaasms;
import android.Manifest;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.telephony.SmsManager;
import org.json.JSONObject;
import java.util.ArrayList;

/** Claims due messages from the server and hands them to Android. Shared by the service and the watchdog. */
final class Sender {
    static synchronized void run(Context c) {
        try {
            String token = TokenVault.get(c);
            if (token.length() < 32) return;
            if (c.checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                State.record(c, "صلاحية إرسال SMS غير ممنوحة");
                return;
            }
            int count = 0;
            for (int i = 0; i < 10; i++) {
                JSONObject msg = Api.post(c, "claim", token, new JSONObject()).optJSONObject("message");
                if (msg == null) break;
                send(c, msg.getString("id"), msg.getString("phone"), msg.getString("message"));
                count++;
            }
            State.record(c, count == 0 ? "تم الاتصال، لا رسائل مستحقة" : "تم تسليم " + count + " رسالة إلى أندرويد");
        } catch (Api.HttpError e) {
            State.record(c, e.code == 401 ? "رمز الربط غير صالح، أنشئ رمزاً جديداً من التطبيق الرئيسي" : "خطأ من الخادم " + e.code);
        } catch (Exception e) {
            State.record(c, "تعذر الاتصال بالخادم");
        }
    }

    private static void send(Context c, String id, String phone, String body) {
        try {
            SmsManager manager = Sims.manager(c);
            ArrayList<String> parts = manager.divideMessage(body);
            String key = id + "_" + System.currentTimeMillis();
            ArrayList<PendingIntent> sent = new ArrayList<>(), delivered = new ArrayList<>();
            for (int part = 0; part < parts.size(); part++) {
                sent.add(result(c, SmsResultReceiver.SENT, id, key, part, parts.size(), PendingIntent.FLAG_IMMUTABLE));
                // Not immutable: Android adds the carrier's delivery report to this intent.
                delivered.add(result(c, SmsResultReceiver.DELIVERED, id, key, part, parts.size(), 0));
            }
            manager.sendMultipartTextMessage(phone, null, parts, sent, delivered);
        } catch (SecurityException e) {
            SmsResultReceiver.report(c, id, "failed", "رفض أندرويد الإرسال؛ تحقق من تغطية الشبكة والشريحة وصلاحية SMS");
        } catch (Exception e) {
            SmsResultReceiver.report(c, id, "failed", e.getMessage() == null ? "تعذر بدء إرسال الرسالة" : e.getMessage());
        }
    }

    private static PendingIntent result(Context c, String action, String id, String key, int part, int total, int extraFlag) {
        Intent i = new Intent(c, SmsResultReceiver.class).setAction(action)
            .setData(Uri.parse("qadaa-result://" + key + "/" + part))
            .putExtra("id", id).putExtra("key", key).putExtra("total", total);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | extraFlag);
    }
}
