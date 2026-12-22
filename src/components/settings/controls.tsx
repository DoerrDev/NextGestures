import { useState, type ReactNode } from 'react'
import { Copy, FolderOpen, Pipette } from 'lucide-react'
import { t } from '../../i18n'

/** 一组设置：小标题 + 卡片 */
export function Group({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="sp-group">
      {title && <h3>{title}</h3>}
      <div className="sp-card">{children}</div>
    </section>
  )
}

/** 一行设置：左边图标、名称和说明，右边控件；full 时控件另起一行铺满 */
export function Row({
  icon: Icon,
  label,
  desc,
  full,
  htmlFor,
  children,
}: {
  icon?: React.ComponentType<{ size?: number; strokeWidth?: number }>
  label?: string
  desc?: ReactNode
  full?: boolean
  htmlFor?: string
  children: ReactNode
}) {
  const head = (label || Icon) && (
    <div className="sp-row-head">
      {Icon && (
        <span className="sp-ic">
          <Icon size={16} strokeWidth={1.9} />
        </span>
      )}
      {label && (
        <div className="sp-lbl">
          <label htmlFor={htmlFor}>{label}</label>
          {desc && <small>{desc}</small>}
        </div>
      )}
    </div>
  )
  return (
    <div className={full ? 'sp-row full' : 'sp-row'}>
      {head}
      <div className="sp-ctl">{children}</div>
    </div>
  )
}

export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={on ? 'sp-sw on' : 'sp-sw'}
      onClick={() => onChange(!on)}
    />
  )
}

/** 滑块 + 可直接输入的数值框 */
export function Slider({
  id,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: {
  id: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (v: number) => void
}) {
  return (
    <div className="sp-slider">
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <label className="sp-num">
        <input type="number" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
        {unit && <span>{unit}</span>}
      </label>
    </div>
  )
}

const PALETTE = ['#6fc2ff', '#4d4dff', '#00caf2', '#4fd1a5', '#ffde00', '#ff8a5c', '#ff5d5d', '#b08cff', '#a1a1a1', '#383838', '#ffffff']

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> }

export function ColorField({ id, value, onChange }: { id: string; value: string; onChange: (color: string) => void }) {
  const EyeDropper = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper
  const [draft, setDraft] = useState<string | null>(null)
  const valid = /^#[0-9a-fA-F]{6}$/.test(value)
  const pick = async () => {
    if (!EyeDropper) return
    try {
      onChange((await new EyeDropper().open()).sRGBHex)
    } catch {
      /* 用户取消 */
    }
  }
  return (
    <div className="sp-color" data-keep-window={draft !== null && draft !== value}>
      <span className="sp-color-box">
        <label className="sp-chip" style={{ background: valid ? value : 'transparent' }} title={value}>
          <input type="color" value={valid ? value : '#6fc2ff'} onChange={(e) => onChange(e.target.value)} />
        </label>
        <input id={id} type="text" className="sp-hex" value={draft ?? value} spellCheck={false}
          onBlur={() => setDraft(null)} onChange={e => {
            const next = e.target.value
            setDraft(next)
            if (/^#[0-9a-f]{6}$/i.test(next)) onChange(next)
          }} />
        {EyeDropper && (
          <button type="button" className="btn-icon" title={t('pickColor')} onClick={pick}>
            <Pipette size={14} strokeWidth={2} />
          </button>
        )}
      </span>
      <span className="sp-palette">
        {PALETTE.map((c) => (
          <button
            key={c}
            type="button"
            className={c.toLowerCase() === value.toLowerCase() ? 'on' : ''}
            style={{ background: c }}
            title={c}
            aria-label={c}
            onClick={() => onChange(c)}
          />
        ))}
      </span>
    </div>
  )
}

/** 只读路径 + 复制 / 打开文件夹 */
export function PathField({ path, onOpen, onCopied, extra }: { path: string; onOpen: () => void; onCopied: () => void; extra?: ReactNode }) {
  return (
    <div className="sp-path">
      <span title={path}>{path}</span>
      <button
        type="button"
        className="btn-icon"
        title={t('setCopyPath')}
        onClick={() => void navigator.clipboard.writeText(path).then(onCopied).catch((e) => console.error('复制路径失败', e))}
      >
        <Copy size={14} strokeWidth={2} />
      </button>
      <button type="button" className="btn-icon" title={t('setOpenFolder')} onClick={onOpen}>
        <FolderOpen size={14} strokeWidth={2} />
      </button>
      {extra}
    </div>
  )
}
