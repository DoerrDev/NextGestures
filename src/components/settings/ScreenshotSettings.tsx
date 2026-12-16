import { useEffect, useRef } from 'react'
import { t } from '../../i18n'
import { formats, numberLabel, paintBadge, type ScreenshotSettings } from '../../ink/numbering'
import { ColorField, Group, Row, Slider } from './controls'

const tabs = ['shotMethod', 'tbNumber', 'tbOcr'] as const
export type ScreenshotTab = typeof tabs[number]
type Props = { value: ScreenshotSettings; tab: ScreenshotTab }

export function ScreenshotControls({ value, onChange, tab, onTab, model, onAi }: Props & {
  onChange: (s: ScreenshotSettings) => void
  onTab: (tab: ScreenshotTab) => void
  model: string
  onAi: () => void
}) {
  const update = (change: Partial<ScreenshotSettings>) => onChange({ ...value, ...change })
  const ai = value.ocr === 'model'
  return <>
    <div className="sp-chips">
      {tabs.map(v => <button type="button" key={v} aria-pressed={tab === v}
        className={tab === v ? 'on' : ''} onClick={() => onTab(v)}>{t(v)}</button>)}
    </div>
    {tab === 'shotMethod' ? <Group title={t('shotTiming')}>
      {[false, true].map(live => <Row key={String(live)} htmlFor={live ? 'shot-live' : 'shot-frozen'}
        label={t(live ? 'shotLive' : 'shotFrozen')} desc={t(live ? 'shotLiveDesc' : 'shotFrozenDesc')}>
        <input type="radio" name="shot-timing" id={live ? 'shot-live' : 'shot-frozen'}
          style={{ accentColor: 'var(--accent)' }} checked={!!value.live_capture === live}
          onChange={() => update({ live_capture: live })} />
      </Row>)}
    </Group> : tab === 'tbOcr' ? <Group title={t('shotEngine')}>
      <Row full>
        <div className="sp-chips">
          {(['system', 'model'] as const).map(engine => <button type="button" key={engine}
            className={value.ocr === engine ? 'on' : ''} aria-pressed={value.ocr === engine}
            onClick={() => update({ ocr: engine })}>{t(engine === 'system' ? 'shotSystem' : 'shotModel')}</button>)}
        </div>
        <p className="sp-note" style={{ marginTop: 12 }}>{t(ai ? 'shotSend' : 'shotLocal')}</p>
      </Row>
      {ai && <Row label={t('aiModel')} desc={model.trim() || t('ocrConfig')}>
        <button className="btn-outline btn-sm" type="button" onClick={onAi}>{t('setTabAi')} →</button>
      </Row>}
    </Group> : <Group title={t('tbNumber')}>
      <Row label={t('shotStart')} htmlFor="shot-start">
        <Slider id="shot-start" min={1} max={99} value={value.start} onChange={start => update({ start: Math.round(Math.min(99, Math.max(1, start))) })} />
      </Row>
      <Row label={t('shotFormat')} htmlFor="shot-format">
        <select id="shot-format" value={value.format}
          onChange={e => update({ format: e.target.value as ScreenshotSettings['format'] })}>
          {formats.map(f => <option key={f} value={f}>{[1, 2, 3].map(n => numberLabel(n, f)).join(', ')}</option>)}
        </select>
      </Row>
      <Row label={t('shotShape')}>
        <div className="sp-chips">
          {(['circle', 'square', 'outline'] as const).map(shape => <button key={shape} type="button"
            onClick={() => update({ shape })} aria-pressed={shape === value.shape}
            className={shape === value.shape ? 'on' : ''}>{t(shape)}</button>)}
        </div>
      </Row>
      <Row label={t('shotSize')} htmlFor="shot-size">
        <Slider id="shot-size" min={16} max={64} unit="px" value={value.size} onChange={size => update({ size: Math.round(Math.min(64, Math.max(16, size))) })} />
      </Row>
      <Row label={t('shotColor')} htmlFor="shot-color" full>
        <ColorField id="shot-color" value={value.color} onChange={color => update({ color })} />
      </Row>
    </Group>}
  </>
}

export function ScreenshotPreview({ value, tab }: Props) {
  const ocr = tab === 'tbOcr'
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, 540, 220)
    for (let i = 0; i < 3; i++) {
      ctx.save()
      ctx.translate(90 + i * 180 - value.size, 110 - value.size)
      paintBadge(ctx, { kind: 'number', x: 0, y: 0, ...value, size: value.size * 2,
        label: numberLabel(value.start + i, value.format) })
      ctx.restore()
    }
  }, [value, tab])
  if (tab === 'shotMethod') {
    const live = value.live_capture
    return <div className="sp-card" style={{ padding: 16 }}>
      <strong>{t(live ? 'shotLive' : 'shotFrozen')}</strong>
      <div style={{ display: 'flex', alignItems: 'center', marginBlock: 16, gap: 8 }}>
        {(['shotTrigger', 'shotRelease'] as const).map((label, index) => {
          const selected = index === (live ? 1 : 0)
          return <div key={label} style={{ flex: 1, textAlign: 'center', padding: '10px 4px', borderRadius: 8,
            background: selected ? 'var(--accent-soft)' : 'var(--surface)',
            color: selected ? 'var(--accent)' : 'var(--text-2)' }}>
            {t(label)}<br /><strong style={{ fontSize: 18 }}>{index ? '00:15' : '00:12'}</strong>
          </div>
        })}
      </div>
      <div className="sp-pv-note">{t(live ? 'shotLiveExample' : 'shotFrozenExample')}</div>
    </div>
  }
  return <div className="sp-card" style={{ padding: 16 }}>
    <strong>{t('shotPreview')}</strong>
    {ocr ? <p>{t(value.ocr === 'system' ? 'shotSystem' : 'shotModel')}<br />NextGestures · 2026<br />HKG → CTS　NG 218</p>
      : <canvas ref={ref} width={540} height={220} style={{ display: 'block', width: '100%', maxWidth: 270 }} />}
    <div className="sp-pv-note">{t(ocr ? 'shotSample' : 'shotUsage')}</div>
  </div>
}
