package com.regm2025.qadaasms;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.telephony.SmsManager;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class SmsWorker extends Worker {
    static final String WORK_NAME="qadaa-sms-periodic";
    private static final String BASE="https://qadaa-debt-app.vercel.app/api/sms?action=";
    public SmsWorker(@NonNull Context c,@NonNull WorkerParameters p){super(c,p);}
    private JSONObject post(String action,String token,JSONObject body)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(BASE+action).openConnection(); c.setRequestMethod("POST"); c.setConnectTimeout(20000); c.setReadTimeout(25000); c.setDoOutput(true); c.setRequestProperty("Content-Type","application/json"); c.setRequestProperty("X-Qadaa-Device",token);
        try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}
        InputStream in=(c.getResponseCode()<400)?c.getInputStream():c.getErrorStream(); StringBuilder s=new StringBuilder(); try(BufferedReader r=new BufferedReader(new InputStreamReader(in,StandardCharsets.UTF_8))){String line;while((line=r.readLine())!=null)s.append(line);}
        int code=c.getResponseCode(); c.disconnect(); if(code<200||code>=300)throw new Exception("API HTTP "+code); return new JSONObject(s.toString());
    }
    @NonNull @Override public Result doWork(){
        String token; try { token=TokenVault.get(getApplicationContext()); } catch(Exception e) { return Result.failure(); } if(token.length()<32)return Result.failure();
        if(getApplicationContext().checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED)return Result.retry();
        try{
            for(int i=0;i<10;i++){
                JSONObject claimed=post("claim",token,new JSONObject()); JSONObject msg=claimed.optJSONObject("message"); if(msg==null)break;
                String id=msg.optString("id"),phone=msg.optString("phone"),body=msg.optString("message");
                try{
                    SmsManager manager=SmsManager.getDefault();
                    if(body.length()>150)manager.sendMultipartTextMessage(phone,null,manager.divideMessage(body),null,null); else manager.sendTextMessage(phone,null,body,null,null);
                    JSONObject ack=new JSONObject(); ack.put("id",id); ack.put("status","sent"); post("ack",token,ack);
                }catch(Exception sendError){JSONObject ack=new JSONObject();ack.put("id",id);ack.put("status","failed");ack.put("error",sendError.getMessage()==null?"تعذر الإرسال":sendError.getMessage());post("ack",token,ack);}
            }
            return Result.success();
        }catch(Exception e){return Result.retry();}
    }
}
