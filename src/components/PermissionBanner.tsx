import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { api, type PermissionStatus } from '../api'
import { t } from '../i18n'

export function PermissionBanner() {
  const [status, setStatus] = useState<PermissionStatus>()

  useEffect(() => {
    let alive = true
    const refresh = () => void api.permissionStatus().then(
      value => { if (alive) setStatus(value) },
      () => {},
    )
    refresh()
    const timer = setInterval(refresh, 2000)
    window.addEventListener('focus', refresh)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  if (!status?.required) return null
  const missing = [
    { kind: 'accessibility', allowed: status.accessibility, message: 'permAccessibilityMissing' },
    { kind: 'input', allowed: status.input_monitoring, message: 'permInputMissing' },
    { kind: 'screen', allowed: status.screen_capture, message: 'permScreenMissing' },
  ] as const
  return missing.filter(item => !item.allowed).map(({ kind, message }) => (
    <div className="alert" role="alert" key={kind}>
      <TriangleAlert size={16} strokeWidth={2} />
      <span>{t(message)}</span>
      <button type="button" className="btn-outline subtle" onClick={() => void api.openPrivacySettings(kind)}>
        {t('permOpenSettings')}
      </button>
    </div>
  ))
}
