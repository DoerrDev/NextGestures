# 共振笔刷与装饰槽

内置示例：[潜空间 · 共振](../src/skins/presets/latent-resonance/skin.json) · [样式](../src/skins/presets/latent-resonance/skin.css)。皮肤仍由 skin.json、skin.css 和可选的 assets/ 组成。不需要 JavaScript。

## 可调笔刷

```json
{
  "name": "双声",
  "base": "dark",
  "appearance": {
    "trailBrush": "resonance",
    "trailWidth": 3.5,
    "trailColor": "#8056F2",
    "trailAccent": "#53F4F2",
    "waveAmplitude": 14,
    "waveLength": 108,
    "waveSpeed": 0.54,
    "trailLifetime": 780,
    "navArtHeight": 162,
    "toolbarArtHeight": 3,
    "paneArtHeight": 3,
    "settingsArtHeight": 3
  }
}
```

主线保留手势原路径，两侧的波束在起点与笔尖收束。松手后，光点用留痕时长的 62% 沿原路径返回。未匹配时跟随 missColor。开启「减少动态效果」时，波形静止，光点不折返，留痕上限 250 ms。

| 字段 | 范围 | 省略时 | 作用 |
| --- | --- | --- | --- |
| waveAmplitude | 0–32 px | 12 | 单侧最大偏移，短笔画还会自动收窄。0 只保留中线和光点效果 |
| waveLength | 36–240 px | 96 | 每个完整波形沿笔迹占据的长度 |
| waveSpeed | 0–2 Hz | 0.62 | 每秒经过的周期数，0 让波形静止但仍有松手回光 |
| trailLifetime | 0–3000 ms | 720 | 0 松手即清除 |

选用共振皮肤后，在「设置 → 外观 → 共振 · 当前皮肤」调节。偏好按皮肤 ID 保存在本机，优先于清单；恢复原始波形可重新使用清单值。仅悬停预览不会改写当前桌面轨迹。以上参数不改变手势识别。

## 装饰槽

使用 CSS 背景，不改变槽的布局或鼠标事件。槽不参与键盘导航和无障碍朗读。前四个槽省略高度时不占空间；画布槽始终随画布伸缩。

| data-skin-slot | 位置 | appearance 高度 | 可用上下文 |
| --- | --- | --- | --- |
| nav | 侧栏列表与底部控制区之间 | navArtHeight 0–240 px，实际不超过空闲空间 | data-page、data-enabled |
| toolbar | 手势工具栏下方 | toolbarArtHeight 0–16 px | data-view |
| pane | 详情标题下方 | paneArtHeight 0–16 px | data-category、分类色 var(--k) |
| settings | 设置页标题下方 | settingsArtHeight 0–16 px | data-tab |
| canvas | 画布背景与笔迹之间 | 随画布 | data-mode、父级 .hero.rec |

```css
[data-skin-slot="nav"] { background-image: url("assets/art.webp"); }
[data-skin-slot="nav"][data-enabled="false"] { filter: grayscale(1); }
@container nav-art (height < 52px) {
  [data-skin-slot="nav"] { background-image: none; }
}
[data-skin-slot="toolbar"], [data-skin-slot="settings"] {
  background: linear-gradient(90deg, transparent, var(--accent), transparent);
}
[data-skin-slot="pane"] { background: var(--k); }
[data-skin-slot="canvas"] { background: radial-gradient(ellipse at left, var(--accent-soft), transparent 45%); }
.hero.rec [data-skin-slot="canvas"] { opacity: .3; }
```

建议检查深浅主题、折叠导航、长列表和录制状态。不要将操作说明或功能按钮放进装饰槽。上例的 art.webp 需自行放进皮肤目录，单个文件不超过 2 MiB。