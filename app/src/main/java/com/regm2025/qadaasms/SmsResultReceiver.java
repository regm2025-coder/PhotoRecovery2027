package com.regm2025.qadaasms;
import android.content.BroadcastReceiver; import android.content.Context; import android.content.Intent; import android.content.SharedPreferences; import android.telephony.SmsManager;
import androidx.work.Data; import androidx.work.OneTimeWorkRequest; import androidx.work.WorkManager;
public class SmsResultReceiver extends BroadcastReceiver {
 static final String ACTION="com.regm2025.qadaasms.SMS_RESULT"; private static final Object LOCK=new Object();
 @Override public void onReceive(Context context,Intent intent){
  if(!ACTION.equals(intent.getAction()))return;String id=intent.getStringExtra("id"),token=intent.getStringExtra("token"),key=intent.getStringExtra("key");int total=intent.getIntExtra("total",1);if(id==null||token==null||key==null)return;
  int code=getResultCode();String error=code==android.app.Activity.RESULT_OK?"":describe(code);
  synchronized(LOCK){SharedPreferences p=context.getSharedPreferences("sms_results",Context.MODE_PRIVATE);int done=p.getInt(key+"_done",0)+1,failed=p.getInt(key+"_failed",0)+(error.isEmpty()?0:1);String first=p.getString(key+"_error","");if(first.isEmpty()&&!error.isEmpty())first=error;
   p.edit().putInt(key+"_done",done).putInt(key+"_failed",failed).putString(key+"_error",first).apply();
   if(done>=total){Data d=new Data.Builder().putString("id",id).putString("token",token).putString("status",failed==0?"sent":"failed").putString("error",failed==0?"":first).build();WorkManager.getInstance(context).enqueue(new OneTimeWorkRequest.Builder(SmsAckWorker.class).setInputData(d).build());p.edit().remove(key+"_done").remove(key+"_failed").remove(key+"_error").apply();}
  }
 }
 private String describe(int c){switch(c){case SmsManager.RESULT_ERROR_NO_SERVICE:return "لا توجد خدمة شبكة لإرسال SMS";case SmsManager.RESULT_ERROR_RADIO_OFF:return "شبكة الهاتف مغلقة";case SmsManager.RESULT_ERROR_NULL_PDU:return "تعذر تجهيز رسالة SMS";case SmsManager.RESULT_ERROR_LIMIT_EXCEEDED:return "تم تجاوز حد إرسال الرسائل";case SmsManager.RESULT_ERROR_GENERIC_FAILURE:return "رفض أندرويد إرسال الرسالة؛ تحقق من الشريحة والرصيد";default:return "فشل إرسال SMS (رمز "+c+")";}}
}