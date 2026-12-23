#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
pkg update -y
pkg install -y python termux-services
mkdir -p "$HOME/qadaa-sms"
read -r -s -p "الصق رمز الربط الذي ظهر في تطبيق قضاء الديون: " QADAA_DEVICE_TOKEN
echo
if [ "$(printf %s "$QADAA_DEVICE_TOKEN" | wc -c)" -lt 32 ]; then echo "رمز الربط غير صحيح"; exit 1; fi
read -r -p "اسم مستخدم Android SMS Gateway: " SMS_GATEWAY_USER
read -r -s -p "كلمة مرور Android SMS Gateway: " SMS_GATEWAY_PASS
echo
export QADAA_DEVICE_TOKEN SMS_GATEWAY_USER SMS_GATEWAY_PASS
python - <<'PY'
import json, os
cfg={
 "base":"https://qadaa-debt-app.vercel.app",
 "token":os.environ["QADAA_DEVICE_TOKEN"],
 "gateway":"http://127.0.0.1:8080/message",
 "gateway_user":os.environ["SMS_GATEWAY_USER"],
 "gateway_pass":os.environ["SMS_GATEWAY_PASS"]
}
p=os.path.expanduser("~/qadaa-sms/config.json")
with open(p,"w") as f: json.dump(cfg,f)
os.chmod(p,0o600)
PY
cat > "$HOME/qadaa-sms/worker.py" <<'PY'
import json, os, time, urllib.request, base64
with open(os.path.expanduser("~/qadaa-sms/config.json")) as f: C=json.load(f)
def api(action,payload=None):
    data=json.dumps(payload or {}).encode()
    req=urllib.request.Request(C["base"]+"/api/sms?action="+action,data=data,method="POST",
      headers={"X-Qadaa-Device":C["token"],"Content-Type":"application/json"})
    with urllib.request.urlopen(req,timeout=25) as r: return json.loads(r.read() or b"{}")
def send_sms(phone,message):
    body=json.dumps({"phoneNumbers":[phone],"message":message}).encode()
    req=urllib.request.Request(C["gateway"],data=body,method="POST",headers={"Content-Type":"application/json"})
    if C["gateway_user"]:
        auth=base64.b64encode((C["gateway_user"]+":"+C["gateway_pass"]).encode()).decode()
        req.add_header("Authorization","Basic "+auth)
    with urllib.request.urlopen(req,timeout=30) as r:
        if not 200 <= r.status < 300: raise RuntimeError("SMS Gateway HTTP "+str(r.status))
def main():
    print("Qadaa SMS worker started")
    while True:
        try:
            result=api("claim")
            item=result.get("message")
            if item:
                try:
                    send_sms(item["phone"],item["message"])
                    api("ack",{"id":item["id"],"status":"sent"})
                    print("Gateway accepted",item["id"])
                except Exception as exc:
                    try: api("ack",{"id":item["id"],"status":"failed","error":str(exc)[:250]})
                    except Exception: pass
                    print("Send failed",str(exc)[:200])
            time.sleep(int(result.get("poll_after",15)))
        except Exception as exc:
            print("Worker error",str(exc)[:200])
            time.sleep(30)
if __name__=="__main__": main()
PY
mkdir -p "$PREFIX/var/service/qadaa-sms"
cat > "$PREFIX/var/service/qadaa-sms/run" <<'RUN'
#!/data/data/com.termux/files/usr/bin/sh
cd "$HOME/qadaa-sms"
exec python -u worker.py
RUN
chmod 700 "$PREFIX/var/service/qadaa-sms/run"
if [ -f "$PREFIX/etc/profile.d/start-services.sh" ]; then . "$PREFIX/etc/profile.d/start-services.sh"; fi
sv up qadaa-sms
echo "تم تشغيل عامل الرسائل."
echo "الحالة: sv status qadaa-sms"
echo "إيقافه: sv down qadaa-sms"
echo "مهم: افتح Android SMS Gateway وأبقِه مفعّلاً، واسمح لـ Termux بالعمل في الخلفية."
