package com.regm2025.qadaasms;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Alarm, reboot and app update all land here. */
public class WakeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent intent) {
        if (!State.paired(c)) return;
        try { c.startForegroundService(new Intent(c, SmsService.class).putExtra("now", true)); }
        catch (Exception e) { State.record(c, "منع النظام التشغيل في الخلفية، افتح التطبيق"); }
    }
}
