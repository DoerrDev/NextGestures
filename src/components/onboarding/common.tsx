/** 存到 onboarding.json 的进度 */
export interface ObProgress {
  /** 还没学完也没关掉：启动时自动打开 */
  pending: boolean
  aiRemind?: boolean
  done: string[]
}

export function parseProgress(text: string | null): ObProgress | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as Partial<ObProgress>
    return { aiRemind: v.aiRemind === true, pending: !!v.pending, done: Array.isArray(v.done) ? v.done.filter((x) => typeof x === 'string') : [] }
  } catch {
    return null
  }
}
