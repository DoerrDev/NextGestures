import { useEffect, useRef, useState } from 'react'
import { Check, Copy, FolderOpen, Moon, RefreshCw, ShieldCheck, Sparkles, Trash2, TriangleAlert, Wand2 } from 'lucide-react'
import { api } from '../../api'
import { t } from '../../i18n'
import { buildSkinPrompt } from '../../skins/prompt'
import { thumbColors, type Skin, type SkinError, type ThemeMode } from '../../skins/skins'
import type { SkinsState } from '../../skins/useSkins'
import { Group, Row, Switch } from './controls'

export function skinErrorText(e: SkinError): string {
  switch (e.code) {
    case 'missing_css':
      return t('setSkinErrMissing')
    case 'too_large':
      return t('setSkinErrLarge')
    case 'json':
      return t('setSkinErrJson')
    case 'read':
      return t('setSkinErrRead', { msg: e.detail })
    case 'unclosed':
      return t('setSkinErrUnclosed', { line: e.line })
    case 'extra':
      return t('setSkinErrExtra', { line: e.line })
    case 'comment':
      return t('setSkinErrComment', { line: e.line })
  }
}

function SkinCard({ skin, selected, tone, onPick }: { skin: Skin; selected: boolean; tone: 'light' | 'dark'; onPick: () => void }) {
  const c = thumbColors(skin.css, skin.tones.includes(tone) ? tone : skin.tones[0])
  const sub = skin.error
    ? skinErrorText(skin.error)
    : [skin.source === 'preset' ? '' : skin.id.slice(5), skin.tones.length > 1 ? t('setSkinBoth') : t(skin.tones[0] === 'dark' ? 'setModeDark' : 'setModeLight')]
        .filter(Boolean)
        .join(' · ')
  const hasFx = !!(skin.effects.click || skin.effects.background || skin.effects.transition)
  return (
    <button
      type="button"
      className={['sp-skin', selected && 'on', skin.error && 'broken'].filter(Boolean).join(' ')}
      aria-pressed={selected}
      title={skin.description || skin.name}
      onClick={onPick}
    >
      <span className="sp-thumb" style={{ background: c.bg }} aria-hidden="true">
        <i style={{ background: c.mica }} />
        <span style={{ background: c.surface, borderColor: c.line }}>
          <b style={{ background: c.accent }} />
          <b style={{ background: c.line }} />
          <b style={{ background: c.line }} />
        </span>
        <span>
          <b style={{ background: c.text, width: '50%' }} />
          <span style={{ background: c.surface, borderColor: c.line }}>
            <b style={{ background: c.accent, width: 20 }} />
            <b style={{ background: c['c-ai'], width: 9 }} />
          </span>
        </span>
      </span>
      {selected && (
        <span className="sp-skin-check">
          <Check size={11} strokeWidth={3} />
        </span>
      )}
      <span className="sp-skin-name">
        {skin.name}
        {skin.source === 'file' && <em>{t('setSkinSingle')}</em>}
        {hasFx && !skin.error && (
          <em className="fx">
            <Wand2 size={10} strokeWidth={2.2} />
            {t('setSkinFx')}
          </em>
        )}
      </span>
      <span className={skin.error ? 'sp-skin-sub err' : 'sp-skin-sub'}>
        {skin.error && <TriangleAlert size={11} strokeWidth={2} />}
        {sub}
      </span>
      {skin.warnings.length > 0 && <span className="sp-skin-sub warn" title={skin.warnings.join('\n')}>
        {t('setSkinInvalidFields', { fields: skin.warnings.join(', ') })}
      </span>}
      {!skin.error && skin.removed > 0 && (
        <span className="sp-skin-sub warn" title={t('setSkinRemoved', { n: skin.removed })}>
          <ShieldCheck size={11} strokeWidth={2} />
          {t('setSkinRemoved', { n: skin.removed })}
        </span>
      )}
    </button>
  )
}

const WATCH_KEY = 'skinWatch'

export function AppearancePane({ skins, onToast }: { skins: SkinsState; onToast: (msg: string) => void }) {
  const [style, setStyle] = useState('')
  const [watch, setWatch] = useState(() => {
    try {
      return localStorage.getItem(WATCH_KEY) === '1'
    } catch {
      return false
    }
  })
  const [spinning, setSpinning] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const styleRef = useRef<HTMLTextAreaElement>(null)
  const { mode, setMode, skinId, setSkin, presets, userSkins, active, tone, dir, reload, enabled, setEnabled } = skins

  const pick = (s: Skin) => {
    if (s.error) return onToast(t('setSkinBroken', { msg: skinErrorText(s.error) }))
    setSkin(s.id)
  }

  const remove = async (s: Skin) => {
    if (confirmId !== s.id) return setConfirmId(s.id)
    setConfirmId(null)
    try {
      await api.deleteSkin(s.id.slice(5))
      if (s.id === skinId) setSkin(presets[0].id)
      await reload()
      onToast(t('setSkinDeleted', { name: s.name }))
    } catch (e) {
      onToast(String(e))
    }
  }

  const doReload = async (quiet = false) => {
    setSpinning(true)
    try {
      const list = await reload()
      const bad = list.filter((s) => s.error).length
      if (!quiet) onToast(t('setSkinReloaded', { ok: list.length - bad, bad }))
    } catch (e) {
      onToast(String(e))
    } finally {
      setSpinning(false)
    }
  }

  // 自动重新加载：只在这一页打开时轮询目录指纹
  useEffect(() => {
    if (!watch) return
    let last: number | null = null
    let alive = true
    const tick = async () => {
      const stamp = await api.skinsStamp().catch(() => null)
      if (!alive || stamp == null) return
      if (last != null && stamp !== last) await reload().catch((e) => console.error('自动重新加载皮肤失败', e))
      last = stamp
    }
    void tick()
    const id = window.setInterval(() => void tick(), 1500)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [watch, reload])

  const toggleWatch = (on: boolean) => {
    setWatch(on)
    try {
      localStorage.setItem(WATCH_KEY, on ? '1' : '0')
    } catch {
      // 忽略
    }
  }

  const prompt = buildSkinPrompt(dir, style)
  const copyPrompt = () =>
    void navigator.clipboard
      .writeText(prompt)
      .then(() => onToast(t('setAiCopied')))
      .catch((e) => onToast(String(e)))

  const chosen = [...presets, ...userSkins].find((s) => s.id === skinId)
  const locked = active.tones.length === 1
  const modes: [ThemeMode, string][] = [
    ['system', t('setModeSystem')],
    ['light', t('setModeLight')],
    ['dark', t('setModeDark')],
  ]

  return (
    <>
      {chosen?.error && (
        <div className="banner" role="status">
          <TriangleAlert size={16} strokeWidth={2} className="banner-icon" />
          <span>{t('setSkinFallback', { msg: `${chosen.name} · ${skinErrorText(chosen.error)}` })}</span>
        </div>
      )}

      <Group>
        <Row icon={Moon} label={t('setModeTitle')} desc={locked ? t(active.tones[0] === 'dark' ? 'setModeOnlyDark' : 'setModeOnlyLight') : undefined}>
          <div className="seg" role="radiogroup" aria-label={t('setModeTitle')}>
            {modes.map(([m, label]) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} disabled={locked}
                onClick={() => setMode(m)}>
                {label}
              </button>
            ))}
          </div>
        </Row>
        <Row icon={Wand2} label={t('setSkinEnable')} desc={t('setSkinEnableDesc')}>
          <Switch on={enabled} onChange={setEnabled} label={t('setSkinEnable')} />
        </Row>
      </Group>

      <Group title={t('setSkinsPreset')}>
        <Row full>
          <div className="sp-skins">
            {presets.map((s) => (
              <SkinCard key={s.id} skin={s} tone={tone} selected={s.id === skinId} onPick={() => pick(s)} />
            ))}
          </div>
        </Row>
      </Group>

      <Group title={`${t('setSkinsMine')} · ${t('setSkinsMineCount', { n: userSkins.length })}`}>
        <Row full>
          {userSkins.length === 0 && <p className="sp-empty">{t('setSkinsEmpty')}</p>}
          <div className="sp-skins">
            {userSkins.map((s) => (
              <div key={s.id} className="sp-skin-wrap">
                <SkinCard skin={s} tone={tone} selected={s.id === skinId} onPick={() => pick(s)} />
                <button
                  type="button"
                  className={confirmId === s.id ? 'sp-skin-del confirm' : 'sp-skin-del'}
                  title={confirmId === s.id ? t('setSkinDeleteConfirm') : t('setSkinDelete')}
                  aria-label={t('setSkinDelete')}
                  onBlur={() => setConfirmId((c) => (c === s.id ? null : c))}
                  onClick={() => void remove(s)}
                >
                  <Trash2 size={12} strokeWidth={2} />
                  {confirmId === s.id && t('setSkinDeleteConfirm')}
                </button>
              </div>
            ))}
            <button type="button" className="sp-skin-add" onClick={() => styleRef.current?.focus()}>
              <Sparkles size={18} strokeWidth={1.8} />
              {t('setSkinAi')}
            </button>
          </div>
        </Row>
        <Row icon={FolderOpen} label={t('setSkinDir')} full>
          <div className="sp-path">
            <span title={dir}>{dir}</span>
            <button type="button" className="btn-outline btn-xs" onClick={() => void api.openSkinsFolder().catch((e) => onToast(String(e)))}>
              <FolderOpen size={13} strokeWidth={2} />
              {t('setOpenFolder')}
            </button>
            <button type="button" className="btn-outline btn-xs" disabled={spinning} onClick={() => void doReload()}>
              <RefreshCw size={13} strokeWidth={2} className={spinning ? 'spin' : ''} />
              {t('setSkinReload')}
            </button>
          </div>
        </Row>
        <Row icon={RefreshCw} label={t('setSkinWatch')} desc={t('setSkinWatchDesc')}>
          <Switch on={watch} onChange={toggleWatch} label={t('setSkinWatch')} />
        </Row>
      </Group>

      <section className="sp-ai">
        <div className="sp-ai-head">
          <Sparkles size={16} strokeWidth={2} />
          <b>{t('setAiTitle')}</b>
          <button type="button" className="btn-primary btn-sm" onClick={copyPrompt}>
            <Copy size={14} strokeWidth={2} />
            {t('setAiCopy')}
          </button>
        </div>
        <ol className="sp-steps">
          <li>{t('setAiStep1')}</li>
          <li>{t('setAiStep2')}</li>
          <li>{t('setAiStep3')}</li>
        </ol>
        <textarea ref={styleRef} rows={2} value={style} placeholder={t('setAiPlaceholder')} onChange={(e) => setStyle(e.target.value)} />
        <div className="sp-chips">
          {t('setAiChips').split('|').map((c) => (
            <button key={c} type="button" className={style === c ? 'on' : ''} onClick={() => setStyle(c)}>
              {c}
            </button>
          ))}
        </div>
        <details>
          <summary>{t('setAiShowPrompt')}</summary>
          <pre>{prompt}</pre>
        </details>
      </section>
    </>
  )
}
