# 게임/영상 속 말소리 받아쓰기 (내 PC에서만 동작, 인터넷으로 소리를 보내지 않음)
# server.mjs가 자동으로 실행합니다. 직접 실행할 필요 없어요.
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from faster_whisper import WhisperModel

PORT = int(os.environ.get("WHISPER_PORT", "3940"))
MODEL = os.environ.get("WHISPER_MODEL", "small")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")
THREADS = int(os.environ.get("WHISPER_THREADS", "4"))

# 소리가 거의 없거나 음악일 때 Whisper가 지어내는 흔한 문장들 (무시)
HALLUCINATIONS = [
    "시청해 주셔서 감사합니다",
    "시청해주셔서 감사합니다",
    "구독과 좋아요",
    "구독 좋아요",
    "좋아요와 구독",
    "MBC 뉴스",
    "자막 제공",
    "자막 by",
    "다음 영상에서 만나요",
    "감사합니다.",
]

print(f"[whisper] 모델 불러오는 중: {MODEL} ({DEVICE})", flush=True)
model = WhisperModel(MODEL, device=DEVICE, compute_type="int8", cpu_threads=THREADS)
print("[whisper] 준비 완료", flush=True)
lock = threading.Lock()


def transcribe(pcm16: bytes) -> str:
    audio = np.frombuffer(pcm16, dtype=np.int16).astype(np.float32) / 32768.0
    if audio.size < 16000 * 0.5:
        return ""
    with lock:
        segments, _ = model.transcribe(
            audio,
            language="ko",
            beam_size=1,
            vad_filter=True,
            condition_on_previous_text=False,
        )
        parts = []
        for s in segments:
            if s.no_speech_prob > 0.6 or s.avg_logprob < -1.0:
                continue
            t = s.text.strip()
            if not t or any(h in t for h in HALLUCINATIONS):
                continue
            parts.append(t)
    return " ".join(parts).strip()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True, "model": MODEL, "device": DEVICE})
        self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/transcribe":
            return self._json(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length", "0"))
        data = self.rfile.read(n) if n else b""
        try:
            self._json(200, {"text": transcribe(data)})
        except Exception as e:  # noqa: BLE001
            self._json(500, {"error": str(e)})


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"[whisper] http://127.0.0.1:{PORT}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)
