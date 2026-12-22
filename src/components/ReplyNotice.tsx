import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { MessageCircle } from 'lucide-react'
import { t } from '../i18n'

/** 正在用设置窗口时收到回复：右下角提示，不打断当前操作，也不算已读 */
export function ReplyNotice({ unread, onOpen }: { unread: number; onOpen: () => void }) {
  const [reply, setReply] = useState<{ count: number; content: string }>()
  useEffect(() => {
    const off = listen<[number, string]>('feedback:reply', ({ payload: [count, content] }) => {
      // 对话已经打开，新回复会直接出现在里面
      if (!document.querySelector('.fb')) setReply({ count, content })
    })
    return () => void off.then(f => f())
  }, [])
  useEffect(() => { if (!unread) setReply(undefined) }, [unread])
  if (!reply) return null
  return (
    <aside className="fb-notice" role="status">
      <div className="fb-line"><MessageCircle size={16} />
        <strong>{reply.count > 1 ? t('fbReplies').replace('{n}', String(reply.count)) : t('fbReply')}</strong></div>
      <p>{reply.content}</p>
      <div className="fb-actions">
        <button type="button" className="btn-outline btn-sm" onClick={() => setReply(undefined)}>{t('fbLater')}</button>
        <button type="button" className="btn-primary btn-sm" onClick={() => { setReply(undefined); onOpen() }}>{t('fbOpenReply')}</button>
      </div>
    </aside>
  )
}
