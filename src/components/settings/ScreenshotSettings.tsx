import { useEffect, useRef } from 'react'
import { t } from '../../i18n'
import { formats, numberLabel, paintBadge, type ScreenshotSettings } from '../../ink/numbering'
import { ColorField, Group, Row, Slider } from './controls'

type Props = { value: ScreenshotSettings; ocr: boolean }

export function ScreenshotControls({ value, onChange, ocr, onTab, model, onAi }: Props & {
  onChange: (s: ScreenshotSettings) => void
  onTab: (ocr: boolean) => void
  model: string
  onAi: () => void
}) {
  const update = (change: Partial<ScreenshotSettings>) => onChange({ ...value, ...change })
  const ai = value.ocr === 'model'
  return <>
    <div className="sp-chips">
      {[false, true].map(v => <button type="button" key={String(v)} aria-pressed={ocr === v}
        className={ocr === v ? 'on' : ''} onClick={() => onTab(v)}>{t(v ? 'tbOcr' : 'tbNumber')}</button>)}
    </div>
    {ocr ? <Group title={t('shotEngine')}>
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

export function ScreenshotPreview({ value, ocr }: Props) {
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
  }, [value, ocr])
  return <div className="sp-card" style={{ padding: 16 }}>
    <strong>{t('shotPreview')}</strong>
    {ocr ? <p>{t(value.ocr === 'system' ? 'shotSystem' : 'shotModel')}<br />NextGestures · 2026<br />HKG → CTS　NG 218</p>
      : <canvas ref={ref} width={540} height={220} style={{ display: 'block', width: '100%', maxWidth: 270 }} />}
    <div className="sp-pv-note">{t(ocr ? 'shotSample' : 'shotUsage')}</div>
  </div>
}
