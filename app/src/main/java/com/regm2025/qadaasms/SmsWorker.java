package com.regm2025.qadaasms;
import android.Manifest; import android.app.PendingIntent; import android.content.Intent; import android.content.pm.PackageManager; import android.telephony.SmsManager;
import androidx.annotation.NonNull; import androidx.work.Worker; import androidx.work.WorkerParameters;
import org.json.JSONObject; import java.io.*; import java.net.HttpURLConnection; import java.net.URL; import java.nio.charset.StandardCharsets; import java.util.ArrayList;
public class SmsWorker extends Worker {
 static final String WORK_NAME="qadaa-sms-periodic"; private static final String BASE="https://qadaa-debt-app.vercel.app/api/sms?action=";
 public SmsWorker(@NonNull android.content.Context c,@NonNull WorkerParameters p){super(c,p);}
 private JSONObject post(String action,String token,JSONObject body)throws Exception{
  HttpURLConnection c=(HttpURLConnection)new URL(BASE+action).openConnection(); c.setRequestMethod("POST"); c.setConnectTimeout(20000); c.setReadTimeout(25000); c.setDoOutput(true); c.setRequestProperty("Content-Type","application/json"); c.setRequestProperty("X-Qadaa-Device",token);
  try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}
  int code=c.getResponseCode(); InputStream in=code<400?c.getInputStream():c.getErrorStream(); StringBuilder s=new StringBuilder(); try(BufferedReader r=new BufferedReader(new InputStreamReader(in,StandardCharsets.UTF_8))){String line;while((line=r.readLine())!=null)s.append(line);} c.disconnect();
  if(code<200||code>=300)throw new Exception("API HTTP "+code); return new JSONObject(s.toString());
 }
 private void ack(String token,String id,String error)throws Exception{JSONObject b=new JSONObject();b.put("id",id);b.put("status",error==null||error.isEmpty()?"sent":"failed");b.put("error",error==null?"":error);post("ack",token,b);}
 @NonNull @Override public Result doWork(){
  String token;try{token=TokenVault.get(getApplicationContext());}catch(Exception e){return Result.failure();} if(token.length()<32)return Result.failure();
  if(getApplicationContext().checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED)return Result.retry();
  try{for(int i=0;i<10;i++){JSONObject claimed=post("claim",token,new JSONObject());JSONObject msg=claimed.optJSONObject("message");if(msg==null)break;
   String id=msg.optString("id"),phone=msg.optString("phone"),body=msg.optString("message");
   try{SmsManager manager=SmsManager.getDefault();ArrayList<String> parts=manager.divideMessage(body);String key=id+"_"+System.currentTimeMillis();ArrayList<PendingIntent> sent=new ArrayList<>();
    for(int part=0;part<parts.size();part++){Intent result=new Intent(getApplicationContext(),SmsResultReceiver.class);result.setAction(SmsResultReceiver.ACTION);result.putExtra("id",id);result.putExtra("token",token);result.putExtra("key",key);result.putExtra("total",parts.size());int rc=(id+":"+part+":"+System.nanoTime()).hashCode();sent.add(PendingIntent.getBroadcast(getApplicationContext(),rc,result,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));}
    if(parts.size()==1)manager.sendTextMessage(phone,null,body,sent.get(0),null);else manager.sendMultipartTextMessage(phone,null,parts,sent,null);
   }catch(Exception e){ack(token,id,e.getMessage()==null?"تعذر بدء إرسال الرسالة":e.getMessage());}
  }return Result.success();}catch(Exception e){return Result.retry();}
 }
}