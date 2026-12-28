"""Loopback OpenAI-compatible speech endpoints. CPU only."""
import asyncio
import hmac
import io
import os
import re

import av
import numpy as np
import sherpa_onnx
from aiohttp import web
from tts_service import synthesize

KEY = os.getenv("VOICE_API_KEY", "")
ASR = sherpa_onnx.OfflineRecognizer.from_sense_voice(
    model="model.int8.onnx", tokens="tokens.txt", num_threads=2,
    use_itn=True, provider="cpu", language="auto",
)
LIMIT = 16 * 1024 * 1024
slots = asyncio.Semaphore(2)
asr_lock = asyncio.Lock()


@web.middleware
async def authorize(request, handler):
    token = request.headers.get("Authorization", "").encode()
    if KEY and not hmac.compare_digest(token, ("Bearer " + KEY).encode()):
        raise web.HTTPUnauthorized()
    if request.headers.get("Origin"):
        raise web.HTTPForbidden()
    if request.method == "GET":
        return await handler(request)
    if slots.locked():
        raise web.HTTPTooManyRequests()
    async with slots:
        return await asyncio.wait_for(handler(request), 90)


async def health(request):
    return web.json_response(dict(ok=True, asrReady=True, ttsReady=True,
                                  asrModel="sensevoice-small", ttsEngine="edge-tts"))


async def models(request):
    names = ["sensevoice-small", "tts-1", "edge-tts"]
    return web.json_response({"object": "list", "data": [
        {"id": name, "object": "model", "owned_by": "local"} for name in names]})


def recognize(data):
    # 仅解码内存中的音频，禁止播放列表加载外部文件。
    frames, count = [], 0
    resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
    with av.open(io.BytesIO(data), options={"protocol_whitelist": "pipe",
                 "format_whitelist": "wav,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg,mp3,flac,aac"}) as stream:
        for frame in stream.decode(audio=0):
            for mono in resampler.resample(frame):
                count += mono.samples
                if count > 16000 * 180:
                    raise ValueError()
                frames.append(mono.to_ndarray().reshape(-1))
    samples = np.concatenate(frames)
    if not np.any(samples):
        return ""
    audio = ASR.create_stream()
    audio.accept_waveform(16000, samples)
    ASR.decode_stream(audio)
    return re.sub(r"<\|.*?\|>", "", audio.result.text).strip()


async def transcribe(request):
    if not request.content_length or request.content_length > LIMIT:
        raise web.HTTPRequestEntityTooLarge(max_size=LIMIT, actual_size=request.content_length or 0)
    upload = (await request.post()).get("file")
    if not isinstance(upload, web.FileField):
        raise web.HTTPBadRequest()
    async with asr_lock:
        try:
            text = await asyncio.to_thread(recognize, upload.file.read(LIMIT))
        except (ValueError, IndexError, av.error.FFmpegError):
            raise web.HTTPBadRequest() from None
    return web.json_response({"text": text})


async def speech(request):
    if not request.content_length or request.content_length > 65536:
        raise web.HTTPBadRequest()
    try:
        audio = await synthesize(await request.json())
    except (ValueError, TypeError, AttributeError):
        raise web.HTTPBadRequest() from None
    return web.Response(body=audio, content_type="audio/mpeg")


app = web.Application(middlewares=[authorize], client_max_size=LIMIT)
app.add_routes([web.get("/health", health), web.get("/v1/models", models),
                web.post("/v1/audio/transcriptions", transcribe), web.post("/v1/audio/speech", speech)])
web.run_app(app, host="127.0.0.1", port=int(os.getenv("ASR_PORT", "8789")), access_log=None)
