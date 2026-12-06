import { useEffect, useState } from 'react'
import { AppWindow, Download, FileText, Globe, TriangleAlert, Upload, X } from 'lucide-react'
import { api, type Config, type ImportMode, type ImportPreview, type ImportReport } from '../api'
import { t, type Key } from '../i18n'

export type IoTab = 'export' | 'import'

interface Props {
  config: Config
  initialTab: IoTab
  onExported: (path: string) => void
  onImported: (report: ImportReport) => void
  onClose: () => void
}

const MODES: [ImportMode, Key, Key][] = [
  ['overwrite', 'importOverwrite', 'importOverwriteSub'],
  ['keep', 'importKeep', 'importKeepSub'],
  ['replace', 'importReplace', 'importReplaceSub'],
]

/** 一句话概括导入结果，如「新增 2 个配置组、12 个手势，覆盖 3 个」 */
export function summarizeImport(r: ImportReport): string {
  const parts: string[] = []
  if (r.added_profiles) parts.push(t('miscImpAddedProfiles', { n: r.added_profiles }))
  if (r.added_gestures) parts.push(t('miscImpAddedGestures', { n: r.added_gestures }))
  if (r.replaced_gestures) parts.push(t('miscImpReplacedGestures', { n: r.replaced_gestures }))
  if (r.skipped_gestures) parts.push(t('miscImpSkippedGestures', { n: r.skipped_gestures }))
  if (r.added_ai || r.replaced_ai) parts.push(t('miscImpAi', { added: r.added_ai, replaced: r.replaced_ai }))
  if (r.settings) parts.push(t('miscImpSettings'))
  return parts.join(t('miscListSep')) || t('miscImpNothing')
}

export function ConfigIoDialog({ config, initialTab, onExported, onImported, onClose }: Props) {
  const [tab, setTab] = useState<IoTab>(initialTab)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // 导出
  const [picked, setPicked] = useState(() => new Set(config.profiles.map((p) => p.id)))
  const [includeAi, setIncludeAi] = useState(true)
  const [includeSettings, setIncludeSettings] = useState(false)

  // 导入
  const [path, setPath] = useState('')
  const [mode, setMode] = useState<ImportMode>('overwrite')
  const [preview, setPreview] = useState<ImportPreview | null>(null)

  useEffect(() => {
    if (!path) return
    let stale = false
    api
      .previewImport(path, mode)
      .then((p) => !stale && (setPreview(p), setError('')))
      .catch((e) => !stale && (setPreview(null), setError(String(e))))
    return () => {
      stale = true
    }
  }, [path, mode])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const doExport = () =>
    run(async () => {
      if (picked.size === 0) throw t('exportNone')
      const ids = config.profiles.filter((p) => picked.has(p.id)).map((p) => p.id)
      const out = await api.exportConfig(ids, includeAi, includeSettings)
      if (out) onExported(out)
    })

  const pickFile = () =>
    run(async () => {
      const file = await api.pickImportFile()
      if (file) setPath(file)
    })

  const doImport = () =>
    run(async () => {
      onImported(await api.importConfig(path, mode))
    })

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const allOn = picked.size === config.profiles.length
  const report = preview?.report

  return (
    <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog narrow io-dialog">
        <div className="dialog-head">
          <h2>{t('ioTitle')}</h2>
          <button type="button" className="btn-icon" onClick={onClose} title={t('cancel')}>
            <X size={16} strokeWidth={2} />
          </button>
        </div>
        <div className="io-tabs" role="tablist">
          {(
            [
              ['export', Upload, 'exportConfig'],
              ['import', Download, 'importConfig'],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'on' : ''}
              onClick={() => {
                setTab(id)
                setError('')
              }}
            >
              <Icon size={14} strokeWidth={2} />
              {t(label)}
            </button>
          ))}
        </div>

        {tab === 'export' ? (
          <div className="dialog-body io-body">
            <div className="io-label">
              {t('exportPick')}
              <button
                type="button"
                className="io-link"
                onClick={() => setPicked(allOn ? new Set() : new Set(config.profiles.map((p) => p.id)))}
              >
                {allOn ? t('miscSelectNone') : t('miscSelectAll')}
              </button>
            </div>
            <div className="io-list">
              {config.profiles.map((p) => (
                <label key={p.id} className="check">
                  <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
                  {p.exe ? <AppWindow size={14} strokeWidth={2} /> : <Globe size={14} strokeWidth={2} />}
                  <span className="io-name">{p.exe ? p.name : t('global')}</span>
                  <small>{t('miscNGestures', { n: p.gestures.length })}</small>
                </label>
              ))}
            </div>
            <div className="io-label">{t('exportExtras')}</div>
            <div className="io-list">
              <label className="check">
                <input type="checkbox" checked={includeAi} onChange={(e) => setIncludeAi(e.target.checked)} />
                <span className="io-name">
                  {t('exportAi')}
                  <em>{t('exportAiSub')}</em>
                </span>
                <small>{t('miscNItems', { n: config.settings.ai.actions?.length ?? 0 })}</small>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={includeSettings}
                  onChange={(e) => setIncludeSettings(e.target.checked)}
                />
                <span className="io-name">
                  {t('exportSettings')}
                  <em>{t('exportSettingsSub')}</em>
                </span>
              </label>
            </div>
            <p className="io-note">{t('exportSecretNote')}</p>
          </div>
        ) : (
          <div className="dialog-body io-body">
            {!path ? (
              <button type="button" className="io-drop" onClick={pickFile} disabled={busy}>
                <FileText size={22} strokeWidth={1.8} />
                <span>{t('importPickFile')}</span>
                <small>{t('importPickHint')}</small>
              </button>
            ) : (
              <>
                <div className="io-file">
                  <FileText size={20} strokeWidth={1.8} />
                  <div>
                    <div className="io-name">{preview?.file_name ?? path}</div>
                    <small>
                      {preview?.meta
                        ? `${t('importFrom')} v${preview.meta.app_version} · ${t('importExportedAt')} ${preview.meta.exported_at}`
                        : preview
                          ? t('importPlainConfig')
                          : ''}
                    </small>
                  </div>
                  <button type="button" className="btn-outline btn-sm subtle" onClick={pickFile} disabled={busy}>
                    {t('importRepick')}
                  </button>
                </div>
                {preview && (
                  <>
                    <div className="io-stats">
                      <div><b>{preview.profiles}</b>{t('importStatProfiles')}</div>
                      <div><b>{preview.gestures}</b>{t('importStatGestures')}</div>
                      <div><b>{preview.ai_actions}</b>{t('importStatAi')}</div>
                    </div>
                    {preview.has_settings && <p className="io-note">{t('importIncludesSettings')}</p>}
                    <div className="io-label">{t('importMode')}</div>
                    <div className="opts" role="radiogroup">
                      {MODES.map(([value, title, sub]) => (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={mode === value}
                          className={mode === value ? 'opt on' : 'opt'}
                          onClick={() => setMode(value)}
                        >
                          <i aria-hidden="true" />
                          <span>
                            {t(title)}
                            <small>{t(sub)}</small>
                          </span>
                        </button>
                      ))}
                    </div>
                    {report && (
                      <div className={mode === 'replace' || report.cleared_hotkeys.length > 0 ? 'io-warn' : 'io-info'}>
                        <div>
                          {t('importResult')}：{summarizeImport(report)}
                        </div>
                        {report.conflicts.length > 0 && mode !== 'replace' && (
                          <div>
                            {report.conflicts.length} {t('importConflicts')}：
                            {report.conflicts.slice(0, 4).join('、')}
                            {report.conflicts.length > 4 && ' …'}
                          </div>
                        )}
                        {report.unsupported > 0 && (
                          <div>
                            {report.unsupported} {t('importUnsupported')}
                          </div>
                        )}
                        {report.cleared_hotkeys.length > 0 && (
                          <div>
                            {t('importClearedHotkeys')}
                            {report.cleared_hotkeys.join('、')}
                          </div>
                        )}
                      </div>
                    )}
                    <p className="io-note">{t('importBackupNote')}</p>
                  </>
                )}
              </>
            )}
          </div>
        )}

        <div className="dialog-foot">
          {error && (
            <span className="error io-error">
              <TriangleAlert size={14} strokeWidth={2} />
              {error}
            </span>
          )}
          <button type="button" className="btn-outline subtle" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </button>
          {tab === 'export' ? (
            <button type="button" className="btn-primary" onClick={() => void doExport()} disabled={busy || picked.size === 0}>
              <Upload size={16} strokeWidth={2} />
              {t('exportButton')}
            </button>
          ) : (
            <button
              type="button"
              className={mode === 'replace' ? 'btn-primary danger' : 'btn-primary'}
              onClick={() => void doImport()}
              disabled={busy || !preview}
            >
              <Download size={16} strokeWidth={2} />
              {t('importButton')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
