import { useEffect, useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { t } from '../i18n'
import type { SkinsState } from './useSkins'

export function ScriptWarning({ warning, respond }: Pick<SkinsState, 'warning' | 'respond'>) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [remember, setRemember] = useState(false)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const skin = warning === 'enable' ? null : warning
  return (
    <dialog ref={dialog} className="script-warning" aria-labelledby="script-title"
      onCancel={e => { e.preventDefault(); respond(false) }}>
      <h3 id="script-title"><TriangleAlert size={20} />{t(skin ? 'skinScriptTitle' : 'skinAdvanced')}</h3>
      {skin && <bdi>{skin.id.slice(5)} / skin.js · {skin.script?.digest.slice(0, 12)}</bdi>}
      <p>{t(skin ? 'skinScriptRisk' : 'skinEnableRisk')}</p>
      {skin && <label><input type="checkbox" checked={remember}
        onChange={e => setRemember(e.target.checked)} /> {t('skinRemember')}</label>}
      <footer>
        <button type="button" className="btn-outline" autoFocus onClick={() => respond(false)}>{t('cancel')}</button>
        <button type="button" className="btn-primary" onClick={() => respond(true, remember)}>
          {t(skin ? 'skinRun' : 'skinEnable')}
        </button>
      </footer>
    </dialog>
  )
}
