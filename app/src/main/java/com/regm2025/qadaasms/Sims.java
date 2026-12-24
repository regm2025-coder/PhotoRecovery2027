package com.regm2025.qadaasms;
import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.telephony.SmsManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import java.util.ArrayList;
import java.util.List;

/** Which SIM sends the reminders: the owner's choice, else the phone's default, else the first SIM. */
final class Sims {
    static List<SubscriptionInfo> active(Context c) {
        if (c.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) return new ArrayList<>();
        List<SubscriptionInfo> list = c.getSystemService(SubscriptionManager.class).getActiveSubscriptionInfoList();
        return list == null ? new ArrayList<>() : list;
    }
    static SmsManager manager(Context c) {
        int chosen = State.prefs(c).getInt("sim", -1);
        List<SubscriptionInfo> sims = active(c);
        for (SubscriptionInfo s : sims) if (s.getSubscriptionId() == chosen) return SmsManager.getSmsManagerForSubscriptionId(chosen);
        int def = SubscriptionManager.getDefaultSmsSubscriptionId();
        if (def != SubscriptionManager.INVALID_SUBSCRIPTION_ID) return SmsManager.getSmsManagerForSubscriptionId(def);
        if (!sims.isEmpty()) return SmsManager.getSmsManagerForSubscriptionId(sims.get(0).getSubscriptionId());
        return SmsManager.getDefault();
    }
}
