import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { api, type PermissionStatus } from '../api'
import { t } from '../i18n'
import { isPageActive, onPageActiveChange } from '../pageActive'

export function PermissionBanner() {
  const [status, setStatus] = useState<PermissionStatus>()

  useEffect(() => {
    let alive = true
    let timer = 0
    let done = false
    const stop = () => {
      done = true
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
    const refresh = () => {
      // 看不见时不必轮询，重新可见或聚焦时会立即刷新
      if (done || !isPageActive()) return
      void api.permissionStatus().then(
        value => {
          if (!alive) return
          setStatus(value)
          // 该平台没有需要授权的权限（Windows），状态不会再变，停止轮询
          if (!value.required) stop()
        },
        () => {},
      )
    }
    refresh()
    timer = window.setInterval(refresh, 2000)
    window.addEventListener('focus', refresh)
    const off = onPageActiveChange(refresh)
    return () => {
      alive = false
      off()
      stop()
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
