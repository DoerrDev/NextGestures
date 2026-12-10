"""原创背景音乐：柔和的和弦铺底 + 低音 + 轻拨奏琶音，全部用 numpy 合成，没有版权问题。
用法：python scripts/ambient.py <秒数> <输出.m4a> [--bpm 84] [--key D] [--seed 3]
配音下面用，所以刻意做得安静、没有鼓。
"""
import argparse
import os
import subprocess
import tempfile
import wave

import numpy as np
from scipy import signal

SR = 44100
NOTES = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def lowpass(x, fc):
    sos = signal.butter(2, fc, 'low', fs=SR, output='sos')
    return signal.sosfilt(sos, x)


def pad_voice(f, n, rng):
    """几根轻微失谐的锯齿波 → 低通，听起来像弦乐铺底"""
    t = np.arange(n) / SR
    out = np.zeros(n)
    for d in (-0.06, 0.0, 0.07):
        ph = rng.random()
        out += signal.sawtooth(2 * np.pi * (f * 2 ** (d / 12)) * t + ph * 2 * np.pi)
    return lowpass(out / 3, 1400)


def envelope(n, a, r):
    e = np.ones(n)
    na, nr = min(int(a * SR), n // 2), min(int(r * SR), n // 2)  # 片尾的短和弦也能用
    e[:na] = np.linspace(0, 1, na) ** 2
    e[n - nr:] *= np.linspace(1, 0, nr) ** 2
    return e


def pluck(f, n):
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(4 * np.pi * f * t) + 0.12 * np.sin(6 * np.pi * f * t)
    return tone * np.exp(-t / 0.45) * np.minimum(1, t / 0.004)


def reverb(x, secs=2.6, wet=0.32, rng=None):
    n = int(secs * SR)
    ir = rng.standard_normal(n) * np.exp(-np.arange(n) / SR / (secs / 5))
    ir = lowpass(ir, 5000)
    ir /= np.sqrt(np.sum(ir ** 2))
    y = signal.fftconvolve(x, ir)[: len(x)]
    return x * (1 - wet) + y * wet


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('seconds', type=float)
    ap.add_argument('out')
    ap.add_argument('--bpm', type=float, default=84)
    ap.add_argument('--key', default='D')
    ap.add_argument('--seed', type=int, default=3)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)

    root = 50 + NOTES[a.key]  # D3
    # I – vi – IV – V（大调），再来一轮 I – iii – IV – V 做变化
    prog = [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14], [0, 4, 7], [4, 7, 11], [5, 9, 12], [7, 11, 14]]
    beat = 60 / a.bpm
    chord_s = beat * 8  # 两小节一个和弦
    total = int((a.seconds + 3) * SR)
    L = np.zeros(total)
    R = np.zeros(total)
    i = 0
    t0 = 0.0
    while t0 * SR < total:
        ch = prog[i % len(prog)]
        n0 = int(t0 * SR)
        n = min(int((chord_s + 1.5) * SR), total - n0)
        if n <= 0:
            break
        env = envelope(n, 1.2, 1.6)
        for j, iv in enumerate(ch):
            v = pad_voice(hz(root + iv), n, rng) * env * 0.11
            pan = 0.5 + (j - 1) * 0.25
            L[n0:n0 + n] += v * (1 - pan)
            R[n0:n0 + n] += v * pan
        # 低音：根音，柔和的正弦
        bass_n = min(int(chord_s * SR), total - n0)
        tb = np.arange(bass_n) / SR
        bass = np.sin(2 * np.pi * hz(root - 12 + ch[0] % 12) * tb) * envelope(bass_n, 0.3, 0.8) * 0.16
        L[n0:n0 + bass_n] += bass
        R[n0:n0 + bass_n] += bass
        # 琶音：八分音符，偶尔留空，前 4 个和弦后才进来
        if i >= 2:
            arp = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[1] + 24, ch[2] + 12, ch[1] + 12]
            for s in range(16):
                if rng.random() < 0.28:
                    continue
                ns = n0 + int(s * beat / 2 * SR)
                m = min(int(1.6 * SR), total - ns)
                if m <= 0:
                    continue
                p = pluck(hz(root + arp[s % len(arp)]), m) * 0.05 * (0.7 + 0.3 * rng.random())
                pan = 0.3 + 0.4 * rng.random()
                L[ns:ns + m] += p * (1 - pan)
                R[ns:ns + m] += p * pan
        t0 += chord_s
        i += 1

    L = reverb(L, rng=rng)
    R = reverb(R, rng=rng)
    n = int(a.seconds * SR)
    st = np.stack([L[:n], R[:n]], axis=1)
    fade_in, fade_out = int(1.5 * SR), int(4 * SR)
    st[:fade_in] *= np.linspace(0, 1, fade_in)[:, None]
    st[-fade_out:] *= np.linspace(1, 0, fade_out)[:, None] ** 1.5
    st /= np.max(np.abs(st)) / 0.8

    with tempfile.TemporaryDirectory() as d:
        wav = os.path.join(d, 'm.wav')
        with wave.open(wav, 'wb') as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes((st * 32767).astype('<i2').tobytes())
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-c:a', 'aac', '-b:a', '160k', a.out], check=True)
    print(a.out, f'{a.seconds:.1f}s')


if __name__ == '__main__':
    main()
