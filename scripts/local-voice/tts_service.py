"""语音合成需要联网，文本将提交给微软 Edge 语音服务。"""
import re
import edge_tts

VOICES = {"alloy": "Xiaoxiao", "nova": "Xiaoyi", "echo": "Yunxi",
          "onyx": "Yunjian", "fable": "Yunyang", "shimmer": "Xiaoxiao"}


async def synthesize(body):
    text = body.get("input")
    if not isinstance(text, str) or not 0 < len(text.strip()) <= 4096:
        raise ValueError()
    voice = body.get("voice", "")
    if not re.fullmatch(r"[a-z]{2}-[A-Z]{2}-[A-Za-z]+Neural", voice):
        voice = "zh-CN-" + VOICES.get(voice, "Xiaoxiao") + "Neural"
    speed = min(2, max(.5, float(body.get("speed", 1))))
    audio = bytearray()
    async for item in edge_tts.Communicate(text, voice, rate=f"{round(speed*100)-100:+d}%").stream():
        if item["type"] == "audio":
            audio.extend(item["data"])
            if len(audio) > 16 * 1024 * 1024:
                raise ValueError()
    return bytes(audio)
