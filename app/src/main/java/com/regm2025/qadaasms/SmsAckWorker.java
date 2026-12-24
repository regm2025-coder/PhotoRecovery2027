package com.regm2025.qadaasms;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONObject;

public class SmsAckWorker extends Worker {
    public SmsAckWorker(@NonNull android.content.Context c, @NonNull WorkerParameters p) { super(c, p); }
    @NonNull @Override public Result doWork() {
        try {
            String token = TokenVault.get(getApplicationContext());
            if (token.isEmpty()) return Result.failure();
            JSONObject b = new JSONObject();
            b.put("id", getInputData().getString("id"));
            b.put("status", getInputData().getString("status"));
            b.put("error", getInputData().getString("error"));
            Api.post(getApplicationContext(), "ack", token, b);
            return Result.success();
        } catch (Api.HttpError e) {
            return e.code >= 500 ? Result.retry() : Result.failure();
        } catch (Exception e) {
            return Result.retry();
        }
    }
}
