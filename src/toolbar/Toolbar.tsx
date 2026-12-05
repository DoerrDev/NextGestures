import { Check, Circle, Copy, Eraser, Grid3x3, Highlighter, Minus, MoveUpRight, Palette, Pencil, Pin, Plus, Save, Slash, Square, Type, Undo2, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { clamp, SWATCHES } from '../ink/types'
import type { InkState, ToolbarCommandId } from '../ink'
import { toHex, toHSV } from './colors'
import type { HSV } from './colors'
import { toolbarRows, toolbarSize } from './layout'
import type { ToolbarItem, ToolbarMode } from './layout'
import './toolbar.css'

export { toolbarSize } from './layout'
export type { ToolbarMode } from './layout'

export type ToolbarState = Pick<InkState, 'tool' | 'alt' | 'color'> & {
  alpha?: number
  feedback?: 'copy' | 'save' | boolean | null
  busy?: boolean
  visible?: boolean
}

type Options = { mode: ToolbarMode; onCommand: (id: ToolbarCommandId) => void }

const icons: Record<string, LucideIcon> = {
  rect: Square, line: MoveUpRight, pen: Pencil, marker: Highlighter, mosaic: Grid3x3,
  text: Type, eraser: Eraser, undo: Undo2, copy: Copy, save: Save, close: X, pin: Pin,
  done: Check, palette: Palette, less: Minus, more: Plus,
}
const shortcuts: Record<string, string> = {
  rect: '1', line: '2', pen: '3', marker: '4', mosaic: '5', text: '6', undo: 'Z',
  copy: 'C', save: 'S', pin: 'T',
}
const labels: Record<string, string> = {
  rect: '矩形 / 椭圆', line: '箭头 / 直线', pen: '画笔', marker: '记号笔', mosaic: '马赛克',
  text: '文字', eraser: '橡皮擦', undo: '撤销', copy: '复制图片', save: '保存图片',
  close: '退出截图', pin: '贴到屏幕', done: '完成', palette: '调色板',
  less: '降低不透明度', more: '提高不透明度',
}
const details: Record<string, string> = {
  rect: '（再按切换，Shift 画正形）', line: '（再按切换，Shift 锁定 45°）',
  text: '（Enter 确定，Shift+Enter 换行）', pin: '（或贴图快捷键）',
}
const names = ['红色', '橙色', '黄色', '绿色', '蓝色', '紫色', '黑色', '白色']
const customColorKey = 'nextgestures-ink-custom-color'
let customColor: string | undefined

function savedColor() {
  try {
    const color = localStorage.getItem(customColorKey)
    if (color && /^#[0-9a-f]{6}$/.test(color)) return color
  } catch {
    // Some WebView contexts disable storage.
  }
  return customColor
}

function saveColor(color: string) {
  customColor = color
  try {
    localStorage.setItem(customColorKey, color)
  } catch {
    // Keep the last custom color in this window.
  }
}

function tooltip(id: ToolbarItem['id'], mode: ToolbarMode) {
  if (id.startsWith('color:')) return names[SWATCHES.indexOf(id.slice(6))]
  const primary = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'
  const shortcut = shortcuts[id] ? primary + shortcuts[id]
    : id === 'eraser' ? 'E' : id === 'close' || id === 'done' ? 'Esc' : ''
  const label = mode === 'stage' && id === 'copy' ? '复制并退出'
    : mode === 'stage' && id === 'save' ? '保存并退出' : labels[id]
  return [label, shortcut + (details[id] ?? '')].filter(Boolean).join('  ')
}

function pickColor(event: PointerEvent<HTMLElement>, hsv: HSV) {
  const rect = event.currentTarget.getBoundingClientRect()
  return {
    h: hsv.h,
    s: clamp((event.clientX - rect.left) / rect.width, 0, 1),
    v: 1 - clamp((event.clientY - rect.top) / rect.height, 0, 1),
  }
}

function PaletteEditor({ color, onColor, onClose }: {
  color: string; onColor: (color: string) => void; onClose: () => void
}) {
  const [hsv, setHsv] = useState(() => toHSV(color))
  const hex = toHex(hsv)
  const [value, setValue] = useState(hex)

  const update = (next: HSV) => {
    const color = toHex(next)
    setHsv(next)
    setValue(color)
    onColor(color)
  }

  return (
    <div className="ng-ink-palette">
      <div
        className="ng-ink-palette-plane"
        style={{ backgroundColor: `hsl(${hsv.h}deg 100% 50%)` }}
        role="group"
        aria-label="饱和度与明度"
        onPointerDown={event => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          update(pickColor(event, hsv))
        }}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) update(pickColor(event, hsv))
        }}
      >
        <span style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
      </div>
      <div className="ng-ink-palette-controls">
        <input
          className="ng-ink-palette-hue"
          type="range"
          min="0"
          max="359"
          value={hsv.h}
          aria-label="色相"
          onChange={event => update({ ...hsv, h: Number(event.currentTarget.value) })}
        />
        <div className="ng-ink-palette-value">
          <span style={{ backgroundColor: hex }} />
          <input
            aria-label="十六进制颜色"
            spellCheck={false}
            maxLength={7}
            value={value}
            onChange={event => {
              const input = event.currentTarget.value
              setValue(input)
              if (/^#[0-9a-f]{6}$/i.test(input)) update(toHSV(input))
            }}
          />
        </div>
      </div>
      <button className="ng-ink-button ng-ink-palette-done" data-id="done" aria-label="完成选色"
        onPointerDown={event => event.preventDefault()} onClick={onClose}>
        <Check size={18} />
      </button>
    </div>
  )
}

function ToolbarView({ mode, onCommand, state }: Options & { state: ToolbarState }) {
  const [palette, setPalette] = useState(false)
  const [tip, setTip] = useState<{ label: string; left: number; top: number }>()
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (state.visible === false || state.busy) {
      setPalette(false)
      setTip(undefined)
      return
    }
    if (!palette) return
    const closeOnClick = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setPalette(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setPalette(false)
    }
    document.addEventListener('pointerdown', closeOnClick, true)
    document.addEventListener('keydown', closeOnEscape, true)
    return () => {
      document.removeEventListener('pointerdown', closeOnClick, true)
      document.removeEventListener('keydown', closeOnEscape, true)
    }
  }, [palette, state.visible, state.busy])

  const size = toolbarSize(mode)
  const alpha = Math.floor(((state.alpha ?? 255) * 100 + 127) / 255)
  return (
    <div
      ref={root}
      role="toolbar"
      aria-label="标注工具"
      hidden={state.visible === false}
      className="ng-ink-toolbar"
      style={{ width: size.width, height: size.height }}
      onPointerDown={event => event.stopPropagation()}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
      onDoubleClick={event => event.stopPropagation()}
      onPointerLeave={() => setTip(undefined)}
    >
      {palette ? (
        <PaletteEditor color={savedColor() ?? state.color} onClose={() => setPalette(false)} onColor={color => {
          saveColor(color)
          onCommand(`color:${color}`)
        }} />
      ) : (
        <>
          <div className="ng-ink-divider" />
          {toolbarRows(mode).flat().map(({ id, left, top, width }) => {
            const location = { left, top, width }
            if (id === 'space') return null
            if (id === 'alpha') {
              return <output className="ng-ink-alpha" style={location} key={id} aria-label="不透明度">{alpha}%</output>
            }
            const swatch = id.startsWith('color:') ? id.slice(6) : undefined
            const current = swatch ? state.color === swatch : state.tool === id
            const feedback = state.feedback === id || (id === 'copy' && state.feedback === true)
            const Icon = feedback ? Check : id === 'rect' && current && state.alt ? Circle
              : id === 'line' && current && state.alt ? Slash : icons[id]
            const label = tooltip(id, mode)
            const showTip = () => {
              setTip({ label, left: clamp(left + width / 2, 0, size.width), top: top < 20 ? 39 : 7 })
            }
            return (
              <button
                type="button"
                key={id}
                className={swatch ? 'ng-ink-button ng-ink-swatch' : 'ng-ink-button'}
                data-selected={current}
                data-feedback={feedback}
                data-id={id}
                aria-label={label}
                aria-pressed={swatch || ['rect', 'line', 'pen', 'marker', 'mosaic', 'text', 'eraser'].includes(id)
                  ? current : undefined}
                style={{ ...location, '--ng-ink-color': swatch ?? state.color } as CSSProperties}
                disabled={state.busy}
                onPointerEnter={showTip}
                onPointerLeave={() => setTip(undefined)}
                onFocus={showTip}
                onBlur={() => setTip(undefined)}
                onPointerDown={event => event.preventDefault()}
                onClick={() => {
                  setTip(undefined)
                  if (id === 'palette') setPalette(true)
                  else onCommand(id)
                }}
              >
                {swatch ? <span /> : <Icon size={17} strokeWidth={1.75} />}
                {id === 'palette' && <span className="ng-ink-color-dot" />}
              </button>
            )
          })}
          {tip?.label && (
            <span className="ng-ink-tip" style={{
              top: tip.top, left: clamp(tip.left - Math.min(tip.label.length * 3.5, 95), 5, size.width - 200),
            }} role="tooltip">{tip.label}</span>
          )}
        </>
      )}
    </div>
  )
}

export class Toolbar {
  private readonly root: Root
  constructor(host: HTMLElement, private readonly options: Options) {
    this.root = createRoot(host)
    this.update({ tool: null, alt: false, color: SWATCHES[0] })
  }

  update(state: ToolbarState) {
    this.root.render(<ToolbarView {...this.options} state={state} />)
  }

  dispose() {
    this.root.unmount()
  }
}
