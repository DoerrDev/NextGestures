import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { api } from '../api'
import { t } from '../i18n'

/** macOS 缺少辅助功能权限时的提示条；其他平台不显示 */
export function PermissionBanner() {
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    let alive = true
    const refresh = () =>
      api.permissionStatus().then(
        (s) => alive && setMissing(s.required && !s.accessibility),
        () => {},
      )
    void refresh()
    // 用户在系统设置里授权后切回来即刷新
    const timer = setInterval(refresh, 2000)
    window.addEventListener('focus', refresh)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  if (!missing) return null
  return (
    <div className="alert" role="alert">
      <TriangleAlert size={16} strokeWidth={2} />
      <span>{t('permAccessibilityMissing')}</span>
      <button type="button" className="btn-outline subtle" onClick={() => void api.openPrivacySettings('accessibility')}>
        {t('permOpenSettings')}
      </button>
    </div>
  )
}
