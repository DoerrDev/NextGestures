"""成片响度标准化（两遍 loudnorm，-14 LUFS / -1.5 dBTP），视频流直接复制。
用法：python scripts/finalize.py out/raw/x.mp4 out/final/x.mp4"""
import json, re, subprocess, sys, os

src, dst = sys.argv[1], sys.argv[2]
target = 'I=-14:TP=-1.5:LRA=11'
r = subprocess.run(['ffmpeg', '-hide_banner', '-i', src, '-af', f'loudnorm={target}:print_format=json', '-f', 'null', '-'], capture_output=True, text=True, encoding='utf-8', errors='replace')
m = json.loads(re.findall(r'\{[^{}]+\}', r.stderr)[-1])
af = f"loudnorm={target}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true"
os.makedirs(os.path.dirname(dst), exist_ok=True)
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', src, '-c:v', 'copy', '-af', af, '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', dst], check=True)
print(dst, 'input', m['input_i'], 'LUFS')
