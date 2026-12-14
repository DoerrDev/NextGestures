import {
  AppWindow,
  CodeXml,
  Circle,
  CircleSlash,
  ExternalLink,
  Globe,
  Keyboard,
  ListOrdered,
  Pin,
  Scissors,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import type { Action, AiAction } from '../api'
import { actionCat, CAT_COLOR } from '../gestureMeta'
import { aiIcon } from './aiIcons'

const KIND_ICON: Partial<Record<Action['kind'], LucideIcon>> = {
  lua_script: CodeXml,
  hotkey: Keyboard,
  key_sequence: ListOrdered,
  open_url: ExternalLink,
  http_request: Globe,
  launch_app: AppWindow,
  command: AppWindow,
  screenshot: Scissors,
  pin: Pin,
  record_region: Circle,
  none: CircleSlash,
  unsupported: TriangleAlert,
}

export function actionIcon(action: Action, aiActions: AiAction[]): LucideIcon {
  if (action.kind === 'ai_custom') return aiIcon(aiActions.find((a) => a.id === action.id)?.icon)
  return KIND_ICON[action.kind] ?? CircleSlash
}

/** 列表里按动作类别着色的小图标 */
export function ActionBadge({ action, aiActions, size = 14 }: { action: Action; aiActions: AiAction[]; size?: number }) {
  const Icon = actionIcon(action, aiActions)
  const color = CAT_COLOR[actionCat(action)]
  return (
    <span className="act-ico" style={{ color, background: `color-mix(in srgb, ${color} 12%, transparent)` }}>
      <Icon size={size} strokeWidth={2} />
    </span>
  )
}
