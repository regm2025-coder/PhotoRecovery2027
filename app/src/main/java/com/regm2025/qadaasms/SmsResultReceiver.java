package com.regm2025.qadaasms;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.telephony.SmsManager;
import android.telephony.SmsMessage;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

/** Receives Android's two separate answers: "left the phone" (SENT) and the carrier's delivery report (DELIVERED). */
public class SmsResultReceiver extends BroadcastReceiver {
    static final String SENT = "com.regm2025.qadaasms.SMS_RESULT";
    static final String DELIVERED = "com.regm2025.qadaasms.SMS_DELIVERED";

    @Override public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("id"), key = intent.getStringExtra("key");
        if (id == null || key == null) return;
        int total = intent.getIntExtra("total", 1);
        if (SENT.equals(intent.getAction())) {
            int code = getResultCode();
            collect(context, key + "_s", total, code == Activity.RESULT_OK ? "" : describe(code), id, "sent", "failed");
        } else if (DELIVERED.equals(intent.getAction())) {
            byte[] pdu = intent.getByteArrayExtra("pdu");
            if (pdu == null) return;
            SmsMessage report = SmsMessage.createFromPdu(pdu, intent.getStringExtra("format"));
            if (report == null) return;
            int status = report.getStatus();
            // 0x00-0x1F delivered, 0x20-0x3F the network is still trying, 0x40+ permanent failure.
            if (status >= 0x20 && status < 0x40) return;
            collect(context, key + "_d", total, status < 0x20 ? "" : "أبلغت الشبكة بعدم وصول الرسالة (رمز " + status + ")", id, "delivered", "undelivered");
        }
    }

    // A long Arabic message is several parts; report once when all parts answered.
    private static synchronized void collect(Context c, String key, int total, String error, String id, String ok, String bad) {
        SharedPreferences p = c.getSharedPreferences("sms_results", Context.MODE_PRIVATE);
        int done = p.getInt(key + "_done", 0) + 1;
        String first = p.getString(key + "_error", "");
        if (first.isEmpty()) first = error;
        if (done < total) {
            p.edit().putInt(key + "_done", done).putString(key + "_error", first).apply();
            return;
        }
        p.edit().remove(key + "_done").remove(key + "_error").apply();
        report(c, id, first.isEmpty() ? ok : bad, first);
    }

    static void report(Context c, String id, String status, String error) {
        State.record(c, status.equals("delivered") ? "وصلت رسالة إلى العميل" : status.equals("sent") ? "خرجت رسالة من الهاتف" : error);
        Data d = new Data.Builder().putString("id", id).putString("status", status).putString("error", error).build();
        WorkManager.getInstance(c).enqueue(new OneTimeWorkRequest.Builder(SmsAckWorker.class).setInputData(d)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS).build());
    }

    private static String describe(int c) {
        switch (c) {
            case SmsManager.RESULT_ERROR_NO_SERVICE: return "لا توجد خدمة شبكة لإرسال SMS";
            case SmsManager.RESULT_ERROR_RADIO_OFF: return "وضع الطيران مفعّل أو الشبكة مغلقة";
            case SmsManager.RESULT_ERROR_NULL_PDU: return "تعذر تجهيز رسالة SMS";
            case SmsManager.RESULT_ERROR_LIMIT_EXCEEDED: return "تم تجاوز حد إرسال الرسائل";
            case SmsManager.RESULT_ERROR_GENERIC_FAILURE: return "رفض أندرويد إرسال الرسالة؛ تحقق من الشريحة والرصيد";
            default: return "فشل إرسال SMS (رمز " + c + ")";
        }
    }
}
