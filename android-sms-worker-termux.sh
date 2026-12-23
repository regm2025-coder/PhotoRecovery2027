#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
pkg update -y
pkg install -y python
mkdir -p "$HOME/qadaa-sms"
cat > "$HOME/qadaa-sms/worker.py" <<'PY'
import json, os, time, urllib.request, urllib.error, subprocess
BASE=os.environ.get("QADAA_URL","https://qadaa-debt-app.vercel.app").rstrip("/")
TOKEN=os.environ["QADAA_DEVICE_TOKEN"]
GATEWAY=os.environ.get("SMS_GATEWAY_URL","http://127.0.0.1:8080/message")
GATEWAY_USER=os.environ.get("SMS_GATEWAY_USER","")
GATEWAY_PASS=os.environ.get("SMS_GATEWAY_PASS","")
def api(action,payload=None):
    data=None if payload is None else json.dumps(payload).encode()
    req=urllib.request.Request(BASE+"/api/sms?action="+action,data=data,headers={"X-Qadaa-Device":TOKEN,"Content-Type":"application/json"})
    with urllib.request.urlopen(req,timeout=25) as r:return json.loads(r.read() or b"{}")
def send_sms(phone,message):
    import base64
    body={"phoneNumbers":[phone],"message":message}
    raw=json.dumps(body).encode()
    req=urllib.request.Request(GATEWAY,data=raw,headers={"Content-Type":"application/json"})
    if GATEWAY_USER:
        auth=base64.b64encode((GATEWAY_USER+":"+GATEWAY_PASS).encode()).decode()
        req.add_header("Authorization","Basic "+auth)
    with urllib.request.urlopen(req,timeout=30) as r:
        if r.status<200 or r.status>=300:raise RuntimeError("Gateway HTTP "+str(r.status))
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
                    print("sent",item["id"])
                except Exception as exc:
                    api("ack",{"id":item["id"],"status":"failed","error":str(exc)[:250]})
                    print("send failed",str(exc)[:200])
            time.sleep(int(result.get("poll_after",15)))
        except Exception as exc:
            print("worker error",str(exc)[:200])
            time.sleep(30)
if __name__=="__main__":main()
PY
echo "Worker created at $HOME/qadaa-sms/worker.py"
echo "Set QADAA_DEVICE_TOKEN and run: python $HOME/qadaa-sms/worker.py"
