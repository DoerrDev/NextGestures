"""打印时间轴（与 src/kit/timeline.ts 的 buildTimeline 相同算法）。用法：python scripts/frames.py promo-a.zh-CN"""
import json, sys
fps = 30
f = lambda s: int(s * fps + 0.5)
gen = json.load(open(f'src/generated/{sys.argv[1]}.json', encoding='utf-8'))
# 节奏：promo-a.zh-CN → src/promo/pace-a.json
import os
pf = f"src/promo/pace-{sys.argv[1].split('.')[0].split('-')[1]}.json"
pace = json.load(open(pf if os.path.exists(pf) else 'src/promo/pace-a.json', encoding='utf-8'))  # C 沿用 A 的节奏
base, per = pace['base'], pace['scenes']
cur = 0
for s in gen['scenes']:
    p = {**base, **per.get(s['id'], {})}
    after = {**base.get('after', {}), **per.get(s['id'], {}).get('after', {})}
    t = f(p.get('lead', 0.5)); starts = []
    for i, l in enumerate(s['lines']):
        starts.append(t)
        t += f(l['dur']) + f(p.get('gap', 0.4)) + f(after.get(str(i), 0))
    dur = t - f(p.get('gap', 0.4)) + f(p.get('tail', 0.8))
    print(f"{s['id']:12s} {cur:6d} → {cur+dur:6d}  ({dur/fps:5.1f}s)  lines@ {[cur+x for x in starts]}")
    cur += dur
print('total', cur, f'{cur/fps:.1f}s')
