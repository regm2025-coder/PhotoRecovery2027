package com.regm2025.qadaasms;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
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
    private static final int SMS_PERMISSION = 41;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL); box.setPadding(28,36,28,28);
        TextView title = new TextView(this); title.setText("قضاء الديون - مرسل الرسائل"); title.setTextSize(22); box.addView(title);
        TextView info = new TextView(this); info.setText("اربط الهاتف مرة واحدة. ستخرج رسائل التذكير من شريحة هذا الهاتف. اجعل شريحة المحل هي شريحة SMS الافتراضية من إعدادات Android."); info.setTextSize(16); box.addView(info);
        token = new EditText(this); token.setHint("رمز الربط"); token.setSingleLine(true); token.setTextIsSelectable(true); box.addView(token, new LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT));
        status = new TextView(this); status.setTextSize(14); box.addView(status);
        Button start = new Button(this); start.setText("حفظ الربط وتشغيل الرسائل"); box.addView(start);
        Button stop = new Button(this); stop.setText("إيقاف الرسائل على هذا الهاتف"); box.addView(stop);
        setContentView(box);
        String incoming = getIntent().getData()==null ? null : getIntent().getData().getQueryParameter("token");
        if (incoming != null) token.setText(incoming);
        start.setOnClickListener(v -> saveAndStart());
        stop.setOnClickListener(v -> { WorkManager.getInstance(this).cancelUniqueWork(SmsWorker.WORK_NAME); TokenVault.clear(this); status.setText("تم إيقاف الإرسال على هذا الهاتف."); });
        try { if (TokenVault.get(this).length() > 32) status.setText("هذا الهاتف مربوط بالفعل. اضغط تشغيل لتأكيد الصلاحية."); } catch(Exception ignored) {}
    }
    private void saveAndStart() {
        String value=token.getText().toString().trim();
        if(value.length()<32){status.setText("رمز الربط غير صحيح. افتح قضاء الديون وأنشئ رمزاً جديداً.");return;}
        if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.SEND_SMS},SMS_PERMISSION);return;}
        try { TokenVault.save(this,value); } catch(Exception e) { status.setText("تعذر حفظ رمز الربط بشكل آمن."); return; }
        PeriodicWorkRequest work=new PeriodicWorkRequest.Builder(SmsWorker.class,15,TimeUnit.MINUTES).build();
        WorkManager.getInstance(this).enqueueUniquePeriodicWork(SmsWorker.WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, work);
        status.setText("تم الربط. سيبحث الهاتف عن رسائل مستحقة كل 15 دقيقة. أبقِ الإنترنت متاحاً وتأكد من وجود رصيد SMS.");
    }
    @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] results){super.onRequestPermissionsResult(requestCode,permissions,results);if(requestCode==SMS_PERMISSION&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)saveAndStart();else status.setText("يلزم السماح بصلاحية إرسال SMS حتى يعمل التطبيق.");}
}
