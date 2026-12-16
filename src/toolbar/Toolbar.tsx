import { ListOrdered, ScanText, Check, Circle, Copy, Eraser, Grid3x3, Highlighter, Minus, MoveUpRight, Palette, Pencil, Pin, Plus, Save, Slash, Square, Type, Undo2, X } from 'lucide-react'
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
import { t, type Key } from '../i18n'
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
  number: ListOrdered, ocr: ScanText, rect: Square, line: MoveUpRight, pen: Pencil, marker: Highlighter, mosaic: Grid3x3,
  text: Type, eraser: Eraser, undo: Undo2, copy: Copy, save: Save, close: X, pin: Pin,
  done: Check, palette: Palette, less: Minus, more: Plus,
}
const shortcuts: Record<string, string> = {
  number: '7', rect: '1', line: '2', pen: '3', marker: '4', mosaic: '5', text: '6', undo: 'Z',
  copy: 'C', save: 'S', pin: 'T',
}
const labelKeys: Record<string, Key> = {
  number: 'tbNumber', ocr: 'tbOcr', rect: 'tbRect', line: 'tbLine', pen: 'tbPen', marker: 'tbMarker', mosaic: 'tbMosaic',
  text: 'tbText', eraser: 'tbEraser', undo: 'tbUndo', copy: 'tbCopy', save: 'tbSave',
  close: 'tbClose', pin: 'tbPin', done: 'tbDone', palette: 'tbPalette',
  less: 'tbLess', more: 'tbMore',
}
const detailKeys: Record<string, Key> = {
  rect: 'tbRectDetail', line: 'tbLineDetail', text: 'tbTextDetail', pin: 'tbPinDetail',
}
const nameKeys: Key[] = ['tbRed', 'tbOrange', 'tbYellow', 'tbGreen', 'tbBlue', 'tbPurple', 'tbBlack', 'tbWhite']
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
  if (id.startsWith('color:')) return t(nameKeys[SWATCHES.indexOf(id.slice(6))])
  const primary = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'
  const shortcut = shortcuts[id] ? primary + shortcuts[id]
    : id === 'eraser' ? 'E' : id === 'close' || id === 'done' ? 'Esc' : ''
  const label = mode === 'stage' && id === 'copy' ? t('tbCopyExit')
    : mode === 'stage' && id === 'save' ? t('tbSaveExit') : labelKeys[id] ? t(labelKeys[id]) : undefined
  return [label, shortcut + (detailKeys[id] ? t(detailKeys[id]) : '')].filter(Boolean).join('  ')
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
        aria-label={t('tbSatVal')}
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
          aria-label={t('tbHue')}
          onChange={event => update({ ...hsv, h: Number(event.currentTarget.value) })}
        />
        <div className="ng-ink-palette-value">
          <span style={{ backgroundColor: hex }} />
          <input
            aria-label={t('tbHex')}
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
      <button className="ng-ink-button ng-ink-palette-done" data-id="done" aria-label={t('tbPaletteDone')}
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
      aria-label={t('tbToolbar')}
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
              return <output className="ng-ink-alpha" style={location} key={id} aria-label={t('tbOpacity')}>{alpha}%</output>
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
                aria-pressed={swatch || ['rect', 'line', 'pen', 'marker', 'mosaic', 'text', 'number', 'eraser'].includes(id)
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
                {id === 'number' ? <strong style={{fontSize: 17}}>①</strong> : swatch ? <span /> : <Icon size={17} strokeWidth={1.75} />}
                {mode === 'stage' && (id === 'ocr' || id === 'number') && t(id === 'ocr' ? 'tbOcrShort' : 'tbNumberShort')}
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
