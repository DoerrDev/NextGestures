import type { AiAction } from '../api'

// Match serde defaults and ignore property order after a config reload.
export function actionKey(actions: AiAction[]) {
  return JSON.stringify(actions.map(({ id, name, prompt, input, mode, icon, notes }) =>
    [id, name, prompt, input ?? 'selection', mode, icon ?? '', notes ?? false]))
}
