import { useEffect, useRef, useState } from 'react'
import { GraduationCap } from 'lucide-react'
import type { Settings } from '../api'
import { HelpPane } from './HelpPane'
import { t } from '../i18n'

interface Props {
  settings: Settings
  onSaveSettings: (settings: Settings) => void
  unread: number
  /** 变化时打开与作者的对话 */
  feedback: number
  onAiService: () => void
  onDocs: () => void
  onTutorial: () => void
}

/** 侧栏「帮助」页：AI 帮助、给作者留言和文档入口；留言昵称输入后防抖保存 */
export function HelpPage({ settings, onSaveSettings, unread, feedback, onAiService, onDocs, onTutorial }: Props) {
  const [nickname, setNickname] = useState(settings.feedback_nickname)
  const pending = useRef<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  // 保存时以最新配置为底，只改昵称
  const latest = useRef({ settings, onSaveSettings })
  latest.current = { settings, onSaveSettings }

  const flush = () => {
    window.clearTimeout(timer.current)
    const value = pending.current
    if (value === null) return
    pending.current = null
    if (value === latest.current.settings.feedback_nickname) return
    latest.current.onSaveSettings({ ...latest.current.settings, feedback_nickname: value })
  }

  // 离开帮助页时补存
  useEffect(() => () => flush(), [])

  const change = (value: string) => {
    setNickname(value)
    pending.current = value
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 400)
  }

  return (
    <div className="help-page" data-keep-window={nickname !== settings.feedback_nickname}>
      <div className="help-tutorial">
        <GraduationCap size={20} strokeWidth={1.8} />
        <div>
          <b>{t('tourHelpTitle')}</b>
          <span>{t('tourHelpDesc')}</span>
        </div>
        <button type="button" className="btn-outline btn-sm" onClick={onTutorial}>{t('tourHelpOpen')}</button>
      </div>
      <HelpPane ai={settings.ai} unread={unread} feedback={feedback} nickname={nickname} onNickname={change} onAiService={onAiService} onDocs={onDocs} />
    </div>
  )
}
