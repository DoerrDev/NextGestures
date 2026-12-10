"""
配音生成：content/<video>.<lang>.json → public/vo/<video>/<lang>/<scene>-<n>.mp3 + src/generated/<video>.<lang>.json

content 格式：
{
  "voice": "zh-CN-YunxiNeural", "rate": "+4%", "pitch": "+0Hz",
  "scenes": [ { "id": "hook", "lines": ["第一句……", "第二句……"] }, ... ]
}
一行是一次合成，行与行之间由视频时间轴留出停顿。生成结果写入 src/generated，供 Root.tsx 直接 import：
每行的时长（秒）以及字幕分句的起止时间（按 edge-tts 的 WordBoundary 对齐）。
文本没变的行不会重新合成（按 voice/rate/pitch/text 的哈希缓存）。

用法：python scripts/tts.py promo-a.zh-CN [promo-c.en ...]
"""
import asyncio
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
# 字幕分句：中文按标点断，英文按句号/逗号断，太长的再按长度折
BREAK = re.compile(r'(?<=[，。！？；、,.!?;:：])\s*')
MAX_ZH = 18
MAX_EN = 46


def probe(path: Path) -> float:
    out = subprocess.run(
        ['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    return float(out)


def clauses(text: str, zh: bool) -> list[str]:
    limit = MAX_ZH if zh else MAX_EN
    parts = [p for p in BREAK.split(text) if p.strip()]
    out: list[str] = []
    for p in parts:
        # 太短的从句并到前一个，避免字幕一闪而过
        if out and len(out[-1]) + len(p) <= limit and len(p) <= (6 if zh else 14):
            out[-1] += p if zh else ' ' + p  # 英文：分句时吃掉了空格，合并时补回
        else:
            out.append(p)
    return [c.strip() for c in out]


async def synth(text: str, voice: str, rate: str, pitch: str, mp3: Path) -> list[dict]:
    comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, boundary='WordBoundary')
    words = []
    with open(mp3, 'wb') as f:
        async for chunk in comm.stream():
            if chunk['type'] == 'audio':
                f.write(chunk['data'])
            elif chunk['type'] == 'WordBoundary':
                words.append({'t': chunk['offset'] / 1e7, 'd': chunk['duration'] / 1e7, 'w': chunk['text']})
    return words


def align(text: str, words: list[dict], dur: float, zh: bool) -> list[dict]:
    """把每个字幕分句对到 WordBoundary 时间上；对不上时按字数比例估算"""
    parts = clauses(text, zh)
    norm = lambda s: re.sub(r'[\s，。！？；、,.!?;:：「」“”"\'（）()…—·]', '', s).lower()
    # 每个词在去标点文本里的起始字符位置
    flat = norm(text)
    pos, starts = 0, []
    for w in words:
        k = flat.find(norm(w['w']), pos)
        if k < 0:
            starts.append(None)
            continue
        starts.append((k, w['t'], w['t'] + w['d']))
        pos = k + len(norm(w['w']))
    starts = [s for s in starts if s]
    out, at = [], 0
    total = max(1, len(flat))
    for i, p in enumerate(parts):
        n = len(norm(p))
        a, b = at, at + n
        at = b
        if starts:
            begin = next((t0 for (k, t0, _) in starts if k >= a), None)
            end = max((t1 for (k, _, t1) in starts if a <= k < b), default=None)
        else:
            begin = end = None
        if begin is None:
            begin = dur * a / total
        if end is None or end <= begin:
            end = dur * b / total
        out.append({'text': p, 'start': round(begin, 3), 'end': round(end, 3)})
    # 字幕连续：每句一直显示到下一句开始
    for i in range(len(out) - 1):
        out[i]['end'] = max(out[i]['end'], out[i + 1]['start'])
    if out:
        out[-1]['end'] = round(max(out[-1]['end'], dur), 3)
    return out


async def run(name: str):
    video, lang = name.rsplit('.', 1)
    spec = json.loads((ROOT / 'content' / f'{name}.json').read_text(encoding='utf-8'))
    voice, rate, pitch = spec['voice'], spec.get('rate', '+0%'), spec.get('pitch', '+0Hz')
    zh = lang.startswith('zh')
    outdir = ROOT / 'public' / 'vo' / video / lang
    outdir.mkdir(parents=True, exist_ok=True)
    cache_file = outdir / 'cache.json'
    cache = json.loads(cache_file.read_text(encoding='utf-8')) if cache_file.exists() else {}
    result = {'video': video, 'lang': lang, 'voice': voice, 'scenes': []}
    for scene in spec['scenes']:
        lines = []
        for n, text in enumerate(scene['lines']):
            file = f"{scene['id']}-{n + 1}.mp3"
            mp3 = outdir / file
            key = hashlib.sha1(f'{voice}|{rate}|{pitch}|{text}'.encode()).hexdigest()
            hit = cache.get(file)
            if not (hit and hit['key'] == key and mp3.exists()):
                for attempt in range(4):
                    try:
                        words = await synth(text, voice, rate, pitch, mp3)
                        break
                    except Exception as e:  # 网络抖动时重试
                        if attempt == 3:
                            raise
                        print('  retry', file, e)
                        await asyncio.sleep(2 + attempt * 2)
                dur = probe(mp3)
                hit = {'key': key, 'dur': dur, 'words': words}
                cache[file] = hit
                print(f'  {file}  {dur:5.2f}s  {text[:30]}')
            lines.append({
                'src': f'vo/{video}/{lang}/{file}',
                'text': text,
                'dur': round(hit['dur'], 3),
                'subs': align(text, hit['words'], hit['dur'], zh),
            })
        result['scenes'].append({'id': scene['id'], 'lines': lines})
        cache_file.write_text(json.dumps(cache, ensure_ascii=False), encoding='utf-8')
    gen = ROOT / 'src' / 'generated'
    gen.mkdir(parents=True, exist_ok=True)
    (gen / f'{name}.json').write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding='utf-8')
    total = sum(l['dur'] for s in result['scenes'] for l in s['lines'])
    print(f'{name}: {sum(len(s["lines"]) for s in result["scenes"])} lines, speech {total:.1f}s')


if __name__ == '__main__':
    for arg in sys.argv[1:]:
        asyncio.run(run(arg))
