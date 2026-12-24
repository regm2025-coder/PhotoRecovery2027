package com.regm2025.qadaasms;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.telephony.SubscriptionInfo;
import android.widget.ScrollView;
import java.util.List;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {
    private EditText token;
    private TextView status;
    private TextView diagnostics;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable refresh = new Runnable() {
        @Override public void run() { showDiagnostics(); ui.postDelayed(this, 3000); }
    };
    private static final int SMS_PERMISSION = 41;
    private static final int SIM_PERMISSION = 42;
    private final int ink = Color.rgb(31, 41, 55);
    private final int blue = Color.rgb(37, 99, 235);

    private int dp(float value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private TextView text(String value, int size, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(ink);
        if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        view.setGravity(Gravity.RIGHT);
        view.setTextDirection(View.TEXT_DIRECTION_RTL);
        return view;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.WHITE);
        getWindow().setNavigationBarColor(Color.WHITE);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        );

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.TOP);
        root.setPadding(dp(20), dp(24), dp(20), dp(24));
        root.setBackgroundColor(Color.rgb(246, 248, 252));

        TextView title = text("قضاء الديون", 26, true);
        title.setTextColor(blue);
        title.setGravity(Gravity.CENTER);
        root.addView(title, new LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView subtitle = text("مرسل الرسائل النصية", 18, true);
        subtitle.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subtitleParams = new LinearLayout.LayoutParams(-1, -2);
        subtitleParams.bottomMargin = dp(20);
        root.addView(subtitle, subtitleParams);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(18), dp(20), dp(18), dp(20));
        card.setBackground(rounded(Color.WHITE, 18));
        card.setElevation(dp(3));
        root.addView(card, new LinearLayout.LayoutParams(-1, -2));

        TextView info = text("اربط الهاتف مرة واحدة. ستخرج رسائل التذكير من شريحة هذا الهاتف. اجعل شريحة المحل هي شريحة SMS الافتراضية من إعدادات الهاتف.", 17, false);
        info.setLineSpacing(dp(4), 1f);
        LinearLayout.LayoutParams infoParams = new LinearLayout.LayoutParams(-1, -2);
        infoParams.bottomMargin = dp(18);
        card.addView(info, infoParams);

        token = new EditText(this);
        token.setHint("ألصق رمز الربط هنا");
        token.setSingleLine(true);
        token.setTextSize(17);
        token.setTextColor(ink);
        token.setHintTextColor(Color.GRAY);
        token.setPadding(dp(14), dp(12), dp(14), dp(12));
        token.setBackground(rounded(Color.rgb(245, 247, 250), 12));
        card.addView(token, new LinearLayout.LayoutParams(-1, -2));

        status = text("حالة التطبيق: لم يتم التحقق بعد", 16, false);
        status.setLineSpacing(dp(4), 1f);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(-1, -2);
        statusParams.topMargin = dp(16);
        statusParams.bottomMargin = dp(8);
        card.addView(status, statusParams);

        Button start = new Button(this);
        start.setText("حفظ الربط وتشغيل الرسائل");
        styleButton(start, blue, Color.WHITE);
        LinearLayout.LayoutParams startParams = new LinearLayout.LayoutParams(-1, dp(56));
        startParams.topMargin = dp(18);
        card.addView(start, startParams);

        Button stop = new Button(this);
        stop.setText("إيقاف الرسائل على هذا الهاتف");
        styleButton(stop, Color.rgb(239, 242, 247), ink);
        LinearLayout.LayoutParams stopParams = new LinearLayout.LayoutParams(-1, dp(54));
        stopParams.topMargin = dp(10);
        card.addView(stop, stopParams);

        diagnostics = text("", 14, false);
        LinearLayout.LayoutParams diagnosticsParams = new LinearLayout.LayoutParams(-1, -2);
        diagnosticsParams.topMargin = dp(14);
        card.addView(diagnostics, diagnosticsParams);

        Button sim = new Button(this);
        sim.setText("اختيار شريحة الإرسال");
        styleButton(sim, Color.rgb(239, 242, 247), ink);
        card.addView(sim, new LinearLayout.LayoutParams(-1, dp(54)));
        sim.setOnClickListener(v -> chooseSim());

        Button battery = new Button(this);
        battery.setText("السماح بالعمل في الخلفية دائماً");
        styleButton(battery, Color.rgb(239, 242, 247), ink);
        LinearLayout.LayoutParams batteryParams = new LinearLayout.LayoutParams(-1, dp(54));
        batteryParams.topMargin = dp(10);
        card.addView(battery, batteryParams);
        battery.setOnClickListener(v -> askBattery());

        TextView note = text("ملاحظة: يحتاج الإرسال إلى اتصال بالإنترنت ورصيد رسائل SMS.", 14, false);
        note.setTextColor(Color.rgb(100, 116, 139));
        note.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams noteParams = new LinearLayout.LayoutParams(-1, -2);
        noteParams.topMargin = dp(18);
        root.addView(note, noteParams);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.rgb(246, 248, 252));
        scroll.addView(root);
        setContentView(scroll);

        String incoming = getIntent().getData()==null ? null : getIntent().getData().getQueryParameter("token");
        if (incoming != null) token.setText(incoming);
        start.setOnClickListener(v -> saveAndStart());
        stop.setOnClickListener(v -> {
            WorkManager.getInstance(this).cancelUniqueWork(SmsWorker.WORK_NAME);
            TokenVault.clear(this);
            SmsService.stop(this);
            status.setText("تم إيقاف الإرسال على هذا الهاتف.");
        });
        if (incoming == null && State.paired(this)) {
            status.setText("هذا الهاتف مربوط ويعمل في الخلفية.");
            startSending();
        }
    }

    @Override protected void onResume() { super.onResume(); ui.post(refresh); }
    @Override protected void onPause() { super.onPause(); ui.removeCallbacks(refresh); }

    private void startSending() {
        PeriodicWorkRequest work = new PeriodicWorkRequest.Builder(SmsWorker.class, 15, TimeUnit.MINUTES).build();
        WorkManager.getInstance(this).enqueueUniquePeriodicWork(SmsWorker.WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, work);
        startForegroundService(new Intent(this, SmsService.class).putExtra("now", true));
    }

    private void showDiagnostics() {
        boolean sms = checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
        boolean battery = getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName());
        diagnostics.setText("آخر نشاط: " + State.last(this)
            + "\nصلاحية SMS: " + (sms ? "ممنوحة" : "غير ممنوحة")
            + "\nالعمل في الخلفية: " + (battery ? "مسموح" : "قد يوقفه توفير البطارية")
            + "\nالإصدار: " + BuildConfig.VERSION_NAME);
    }

    private void askBattery() {
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        }
    }

    private void chooseSim() {
        if (checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.READ_PHONE_STATE}, SIM_PERMISSION);
            return;
        }
        List<SubscriptionInfo> sims = Sims.active(this);
        if (sims.isEmpty()) { status.setText("لم يُعثر على شريحة."); return; }
        CharSequence[] names = new CharSequence[sims.size()];
        for (int i = 0; i < sims.size(); i++) names[i] = "الشريحة " + (sims.get(i).getSimSlotIndex() + 1) + " — " + sims.get(i).getCarrierName();
        new AlertDialog.Builder(this).setTitle("أرسل الرسائل من").setItems(names, (d, i) -> {
            State.prefs(this).edit().putInt("sim", sims.get(i).getSubscriptionId()).apply();
            status.setText("سترسل الرسائل من " + names[i]);
        }).show();
    }

    private void styleButton(Button button, int background, int foreground) {
        button.setAllCaps(false);
        button.setTextSize(17);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setTextColor(foreground);
        button.setBackground(rounded(background, 14));
        button.setPadding(dp(12), dp(8), dp(12), dp(8));
    }

    private void saveAndStart() {
        String value=token.getText().toString().trim();
        if(value.length()<32){status.setText("رمز الربط غير صحيح. افتح قضاء الديون وأنشئ رمزاً جديداً.");return;}
        if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.SEND_SMS},SMS_PERMISSION);return;}
        try { TokenVault.save(this,value); } catch(Exception e) { status.setText("تعذر حفظ رمز الربط بشكل آمن."); return; }
        startSending();
        status.setText("تم الربط. يفحص الهاتف الرسائل المستحقة كل دقيقة حتى والتطبيق مغلق.");
        if(!getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName())) askBattery();
    }

    @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(requestCode,permissions,results);
        if(requestCode==SIM_PERMISSION){if(results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)chooseSim();return;}
        if(requestCode==SMS_PERMISSION&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED) saveAndStart();
        else status.setText("يلزم السماح بصلاحية إرسال SMS حتى يعمل التطبيق.");
    }
}
