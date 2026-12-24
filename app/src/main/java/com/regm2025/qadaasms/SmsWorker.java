package com.regm2025.qadaasms;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/** Watchdog every 15 minutes: restarts the service if the system stopped it, and polls once. */
public class SmsWorker extends Worker {
    static final String WORK_NAME = "qadaa-sms-periodic";
    public SmsWorker(@NonNull android.content.Context c, @NonNull WorkerParameters p) { super(c, p); }
    @NonNull @Override public Result doWork() {
        if (State.paired(getApplicationContext())) {
            SmsService.start(getApplicationContext());
            Sender.run(getApplicationContext());
        }
        // Never retry(): exponential back-off would delay the schedule by hours.
        return Result.success();
    }
}
