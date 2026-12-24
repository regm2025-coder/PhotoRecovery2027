package com.regm2025.qadaasms;
import android.content.Context;
import android.content.SharedPreferences;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Small non-secret status shown on the screen and in the notification. */
final class State {
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("qadaa_state", Context.MODE_PRIVATE); }
    static void record(Context c, String what) {
        prefs(c).edit().putString("last", new SimpleDateFormat("HH:mm", Locale.US).format(new Date()) + " — " + what).apply();
    }
    static String last(Context c) { return prefs(c).getString("last", "لم يتم الفحص بعد"); }
    static boolean paired(Context c) {
        try { return TokenVault.get(c).length() >= 32; } catch (Exception e) { return false; }
    }
}
