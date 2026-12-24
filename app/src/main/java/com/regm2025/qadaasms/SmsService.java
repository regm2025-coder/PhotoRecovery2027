package com.regm2025.qadaasms;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** Keeps sending while the app is closed. The permanent notification is what lets Android leave it running. */
public class SmsService extends Service {
    private static final String CHANNEL = "qadaa_sender";
    private ScheduledExecutorService loop;

    static void start(Context c) {
        try { c.startForegroundService(new Intent(c, SmsService.class)); }
        catch (Exception e) { State.record(c, "منع النظام التشغيل في الخلفية، افتح التطبيق"); }
    }
    static void stop(Context c) {
        c.getSystemService(AlarmManager.class).cancel(alarm(c));
        c.stopService(new Intent(c, SmsService.class));
    }
    private static PendingIntent alarm(Context c) {
        return PendingIntent.getBroadcast(c, 1, new Intent(c, WakeReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "إرسال التذكيرات", NotificationManager.IMPORTANCE_LOW));
        startForeground(1, notification());
        loop = Executors.newSingleThreadScheduledExecutor();
        loop.scheduleWithFixedDelay(this::tick, 0, 60, TimeUnit.SECONDS);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(1, notification());
        if (!State.paired(this)) { stopSelf(); return START_NOT_STICKY; }
        if (intent != null && intent.getBooleanExtra("now", false)) loop.execute(this::tick);
        return START_STICKY;
    }

    private void tick() {
        PowerManager.WakeLock lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "qadaa:sms");
        lock.acquire(5 * 60 * 1000L);
        try {
            Sender.run(this);
            getSystemService(NotificationManager.class).notify(1, notification());
            // Wakes the phone from deep sleep if the in-process timer is paused.
            getSystemService(AlarmManager.class).setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 2 * 60 * 1000L, alarm(this));
        } catch (Exception e) {
            // An uncaught exception would silently cancel the schedule.
            State.record(this, "خطأ غير متوقع");
        } finally {
            if (lock.isHeld()) lock.release();
        }
    }

    private Notification notification() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle("مرسل رسائل قضاء الديون يعمل").setContentText(State.last(this))
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).build();
    }

    @Override public void onDestroy() { if (loop != null) loop.shutdown(); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
