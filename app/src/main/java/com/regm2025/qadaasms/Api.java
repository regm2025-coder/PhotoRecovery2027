package com.regm2025.qadaasms;
import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import org.json.JSONObject;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

final class Api {
    static final class HttpError extends IOException {
        final int code;
        HttpError(int code) { super("API HTTP " + code); this.code = code; }
    }

    static JSONObject post(Context c, String action, String token, JSONObject body) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(BuildConfig.BASE_URL + "/api/sms?action=" + action).openConnection();
        try {
            h.setRequestMethod("POST");
            h.setConnectTimeout(20000);
            h.setReadTimeout(25000);
            h.setDoOutput(true);
            h.setRequestProperty("Content-Type", "application/json");
            h.setRequestProperty("X-Qadaa-Device", token);
            h.setRequestProperty("X-Qadaa-App", info(c));
            try (OutputStream out = h.getOutputStream()) { out.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            int code = h.getResponseCode();
            if (code < 200 || code >= 300) throw new HttpError(code);
            StringBuilder s = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(h.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = r.readLine()) != null) s.append(line);
            }
            return new JSONObject(s.toString());
        } finally {
            h.disconnect();
        }
    }

    // Shown to the shop owner in the web app; ASCII only because it travels in a header.
    private static String info(Context c) {
        boolean sms = c.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
        boolean battery = c.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(c.getPackageName());
        return "app=" + BuildConfig.VERSION_NAME + "; android=" + Build.VERSION.RELEASE + "; sms=" + sms + "; battery-exempt=" + battery;
    }
}
