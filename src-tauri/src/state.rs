use crate::i18n;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::Relaxed};
use std::sync::{Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime};

use anyhow::{Context, Result, bail};
use gesture_core::Config;
use gesture_core::config::PauseMode;
use gesture_platform::{hook, hotkey};

pub struct AppState {
    pub path: PathBuf,
    pub config: RwLock<Config>,
    /// 手势配置换版时递增，读取方持有 config 的读锁。
    config_revision: AtomicU64,
    /// 上次由本进程写入时的 mtime，用来区分外部编辑
    mtime: RwLock<Option<SystemTime>>,
    pub recording: AtomicBool,
    /// 总开关关闭：鼠标手势停用，只保留总开关快捷键的注册，其他快捷键还给系统
    paused: AtomicBool,
    /// 累计成功触发次数，到 LEARNING_FIRES 就不再增加（也不再写盘）
    fired: AtomicU32,
    fired_path: PathBuf,
    /// 保存手势后的验证期截止时间，期间未识别和命中都给详细提示
    verify_until: Mutex<Option<Instant>>,
    /// 新手教程进度（前端定义的 JSON），全新安装时写入待学状态
    pub onboarding_path: PathBuf,
}

/// 成功触发这么多次之前算"上手期"，未识别时给出文字提示
const LEARNING_FIRES: u32 = 20;
pub const VERIFY_WINDOW: Duration = Duration::from_secs(60);

impl AppState {
    pub fn load(path: PathBuf) -> Result<Self> {
        // 配置文件已存在说明不是新装，老用户升级上来直接算熟练
        let fresh = !path.exists();
        let config = Config::load(&path)?;
        let fired_path = path.with_file_name("fired_count");
        let fired = std::fs::read_to_string(&fired_path)
            .ok()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or_else(|| {
                let n = if fresh { 0 } else { LEARNING_FIRES };
                let _ = std::fs::write(&fired_path, n.to_string());
                n
            });
        let onboarding_path = path.with_file_name("onboarding.json");
        if fresh && !onboarding_path.exists() {
            let _ = std::fs::write(&onboarding_path, r#"{"pending":true,"done":[]}"#);
        }
        let state = Self {
            mtime: RwLock::new(mtime_of(&path)),
            path,
            config: RwLock::new(config),
            config_revision: AtomicU64::new(0),
            recording: AtomicBool::new(false),
            paused: AtomicBool::new(false),
            fired: AtomicU32::new(fired),
            fired_path,
            verify_until: Mutex::new(None),
            onboarding_path,
        };
        state.push_to_hook();
        Ok(state)
    }

    /// 上手期或验证期内，未识别时显示文字
    pub fn learning(&self) -> bool {
        self.fired.load(Relaxed) < LEARNING_FIRES || self.verifying()
    }

    pub fn count_fire(&self) {
        let n = self.fired.load(Relaxed);
        if n < LEARNING_FIRES {
            self.fired.store(n + 1, Relaxed);
            let _ = std::fs::write(&self.fired_path, (n + 1).to_string());
        }
    }

    pub fn verifying(&self) -> bool {
        self.verify_until
            .lock()
            .unwrap()
            .is_some_and(|until| Instant::now() < until)
    }

    pub fn set_verify(&self, on: bool) {
        *self.verify_until.lock().unwrap() = on.then(|| Instant::now() + VERIFY_WINDOW);
    }

    pub fn config_revision(&self) -> u64 {
        self.config_revision.load(Relaxed)
    }

    /// 外部编辑了 toml 就重新加载
    pub fn reload_if_changed(&self) -> Result<bool> {
        let current = mtime_of(&self.path);
        if current == *self.mtime.read().unwrap() {
            return Ok(false);
        }
        let mut config = self.config.write().unwrap();
        if current != mtime_of(&self.path) || current == *self.mtime.read().unwrap() {
            return Ok(false);
        }
        // 旧版配置会在加载时迁移并写回，记录写回后的 mtime，免得下一轮又当成外部修改
        let fresh = Config::load(&self.path)?;
        self.sync_shortcuts(&fresh, false)?;
        *config = fresh;
        self.config_revision.fetch_add(1, Relaxed);
        *self.mtime.write().unwrap() = mtime_of(&self.path);
        drop(config);
        self.push_to_hook();
        Ok(true)
    }

    /// 把触发键掩码和距离阈值同步给钩子线程
    pub fn push_to_hook(&self) {
        let cfg = self.config.read().unwrap();
        hook::set_blacklist(cfg.passthrough_exes());
        if !self.recording.load(Relaxed) {
            hook::set_trigger_mask(cfg.trigger_mask());
            hook::set_region_mask(cfg.region_mask());
            hook::set_click_mask(cfg.edge_click_mask());
        }
        hook::set_hover(cfg.has_dwell());
        hook::set_move_threshold(cfg.settings.move_threshold);
        // Only publish the new hold key after a successful save/reload.
        let hold = match cfg.settings.pause_mode {
            PauseMode::Hold => hotkey::Chord::parse_pause(&cfg.settings.toggle_hotkey).ok(),
            PauseMode::Toggle => None,
        };
        gesture_platform::pause::set_hold(hold);
    }

    pub fn init_shortcuts(&self) -> Result<()> {
        let config = self.config.read().unwrap();
        self.sync_shortcuts(&config, false)
    }

    pub fn paused(&self) -> bool {
        self.paused.load(Relaxed)
    }

    /// 总开关：同时停用 / 恢复鼠标手势和快捷键。暂停期间总开关快捷键保持注册，便于再按一次恢复。
    pub fn set_paused(&self, paused: bool) -> Result<()> {
        // 和配置写入串行化，确保恢复时注册的是最新配置。
        let config = self.config.write().unwrap();
        self.paused.store(paused, Relaxed);
        hook::set_enabled(!paused);
        hotkey::set(shortcut_bindings(&config, false, paused)?, false)
    }

    fn sync_shortcuts(&self, config: &Config, strict: bool) -> Result<()> {
        // 暂停期间仍校验全部组合键和重复项，其他快捷键的系统占用情况留待恢复时检查。
        hotkey::set(shortcut_bindings(config, strict, self.paused())?, strict)
    }

    /// 修改配置并落盘。先校验快捷键，运行时则一并重新注册；落盘失败时恢复原来的注册。
    pub fn update(&self, update: impl FnOnce(&mut Config) -> Result<()>) -> Result<()> {
        self.update_with(true, update)
    }

    /// 与 `update` 相同，但 `strict = false` 时被占用或无效的快捷键只记日志、不阻止保存（用于批量导入）
    pub fn update_with(
        &self,
        strict: bool,
        update: impl FnOnce(&mut Config) -> Result<()>,
    ) -> Result<()> {
        let mut config = self.config.write().unwrap();
        let mut next = config.clone();
        update(&mut next)?;
        let changed = hotkey_spec(&next) != hotkey_spec(&config);
        if changed {
            self.sync_shortcuts(&next, strict)?;
        }
        if let Err(error) = next.save(&self.path) {
            if changed {
                if let Err(restore_error) = self.sync_shortcuts(&config, false) {
                    log::warn!("恢复快捷键失败: {restore_error:#}");
                }
            }
            return Err(error);
        }
        *self.mtime.write().unwrap() = mtime_of(&self.path);
        *config = next;
        self.config_revision.fetch_add(1, Relaxed);
        drop(config);
        self.push_to_hook();
        Ok(())
    }
}

/// 决定快捷键注册结果的全部配置：总开关 + 各非直通配置组里启用手势的快捷键
fn hotkey_spec(config: &Config) -> (PauseMode, &[String], Vec<(&str, &[String])>) {
    let gestures = config
        .profiles
        .iter()
        .filter(|p| !p.passthrough)
        .flat_map(|p| {
            p.gestures
                .iter()
                .filter(|g| g.is_active() && g.has_hotkey())
                .map(|g| (p.id.as_str(), g.hotkey.as_slice()))
        })
        .collect();
    (config.settings.pause_mode, &config.settings.toggle_hotkey, gestures)
}

/// 总开关 + 所有手势快捷键去重后的注册表。同一组合键可以出现在不同配置组里（按前台程序分派），
/// 但同一配置组内不能重复，也不能与总开关相同。`paused` 时照常校验，但只返回总开关。
fn shortcut_bindings(config: &Config, strict: bool, paused: bool) -> Result<Vec<hotkey::Binding>> {
    let mut bindings: Vec<hotkey::Binding> = Vec::new();
    let mut toggle_chord = None;
    let toggle = &config.settings.toggle_hotkey;
    if !toggle.is_empty() {
        let label = toggle.join(" + ");
        match hotkey::Chord::parse_pause(toggle)
            .with_context(|| i18n::t_with("a.hotkey.toggleCtx", &[("label", &label)]))
        {
            Ok(chord) => {
                toggle_chord = Some(chord);
                // Hold is a mouse passthrough condition, not a global registration.
                if config.settings.pause_mode == PauseMode::Toggle {
                    bindings.push((chord, label));
                }
            }
            Err(error) if strict => bail!("{error:#}"),
            Err(error) => log::warn!("{error:#}"),
        }
    }
    let keep_when_paused = bindings.len();
    for profile in config.profiles.iter().filter(|p| !p.passthrough) {
        let mut seen = Vec::new();
        for gesture in profile
            .gestures
            .iter()
            .filter(|g| g.is_active() && g.has_hotkey())
        {
            let label = gesture.hotkey.join(" + ");
            let parsed = (|| {
                let chord = hotkey::Chord::parse(&gesture.hotkey)
                    .with_context(|| i18n::t_with("a.hotkey.ctx", &[("label", &label)]))?;
                if Some(chord) == toggle_chord {
                    bail!(i18n::t_with("a.hotkey.sameAsToggle", &[("label", &label)]));
                }
                if seen.contains(&chord) {
                    bail!(i18n::t_with("a.hotkey.dupInProfile", &[("label", &label)]));
                }
                Ok(chord)
            })();
            match parsed {
                Ok(chord) => {
                    seen.push(chord);
                    if !bindings.iter().any(|(other, _)| *other == chord) {
                        bindings.push((chord, label));
                    }
                }
                Err(error) if strict => bail!("{error:#}"),
                Err(error) => log::warn!("[{}] {}: {error:#}", profile.name, gesture.name),
            }
        }
    }
    if paused {
        bindings.truncate(keep_when_paused);
    }
    Ok(bindings)
}

fn mtime_of(path: &std::path::Path) -> Option<SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        MOD_ALT, MOD_CONTROL, MOD_SHIFT, RegisterHotKey, UnregisterHotKey, VIRTUAL_KEY, VK_F21,
        VK_F22, VK_F23,
    };

    /// 在第一个非直通配置组里加一个只有快捷键的手势
    fn add_hotkey_gesture(cfg: &mut Config) -> &mut gesture_core::Gesture {
        let profile = cfg
            .profiles
            .iter_mut()
            .find(|p| !p.passthrough)
            .expect("default config has a profile");
        profile.gestures.push(gesture_core::Gesture {
            id: "pause-test".into(),
            name: "pause-test".into(),
            enabled: true,
            deletable: true,
            trigger: None,
            region: None,
            wheel: vec![],
            left_click: false,
            dwell_ms: 0,
            fire_mode: gesture_core::FireMode::OnRelease,
            points: vec![],
            times: vec![],
            action: gesture_core::Action::Screenshot,
            hotkey: vec![],
        });
        profile.gestures.last_mut().unwrap()
    }

    #[test]
    fn paused_bindings_keep_only_the_toggle_but_still_validate() {
        let keys = |key: &str| ["ctrl", "alt", "shift", key].map(String::from).to_vec();
        let mut cfg = Config::default();
        cfg.settings.toggle_hotkey = keys("f21");
        add_hotkey_gesture(&mut cfg).hotkey = keys("f22");
        let labels = |paused| -> Vec<String> {
            shortcut_bindings(&cfg, true, paused)
                .unwrap()
                .into_iter()
                .map(|(_, label)| label)
                .collect()
        };
        assert!(labels(false).contains(&keys("f22").join(" + ")));
        assert_eq!(labels(true), vec![keys("f21").join(" + ")]);

        cfg.settings.toggle_hotkey.clear();
        assert!(shortcut_bindings(&cfg, true, true).unwrap().is_empty());

        // 暂停时也拒绝与总开关重复的手势快捷键
        cfg.settings.toggle_hotkey = keys("f22");
        assert!(shortcut_bindings(&cfg, true, true).is_err());
    }

    #[test]
    fn pause_modes_share_one_key_but_only_toggle_is_registered() {
        let mut cfg = Config::default();
        cfg.settings.toggle_hotkey = vec!["win".into()];
        add_hotkey_gesture(&mut cfg).hotkey = vec!["f22".into()];
        let mut hold = cfg.clone();
        hold.settings.pause_mode = PauseMode::Hold;
        assert_ne!(hotkey_spec(&cfg), hotkey_spec(&hold));
        assert_eq!(shortcut_bindings(&cfg, true, true).unwrap().len(), 1);
        assert!(shortcut_bindings(&hold, true, true).unwrap().is_empty());
        let active = shortcut_bindings(&hold, true, false).unwrap();
        assert!(active.iter().any(|(_, name)| name == "f22"));
        assert!(!active.iter().any(|(_, name)| name == "win"));
        hold.settings.toggle_hotkey = vec!["f22".into()];
        assert!(shortcut_bindings(&hold, true, false).is_err());
        hold.settings.toggle_hotkey = vec!["ctrl".into(), "alt".into()];
        assert!(shortcut_bindings(&hold, true, false).is_err());
    }

    #[test]
    #[ignore = "checks temporary global hotkey registrations on the Windows desktop"]
    fn pause_releases_gesture_hotkeys_keeps_toggle_and_resumes_with_latest_config() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::load(dir.path().join("config.toml")).unwrap();
        let keys = |key: &str| ["ctrl", "alt", "shift", key].map(String::from).to_vec();
        let available = |key: VIRTUAL_KEY| unsafe {
            let result = RegisterHotKey(None, 1, MOD_CONTROL | MOD_ALT | MOD_SHIFT, key.0.into());
            if result.is_ok() {
                UnregisterHotKey(None, 1).unwrap();
            }
            result.is_ok()
        };
        assert!(available(VK_F21) && available(VK_F22) && available(VK_F23));
        hotkey::start(|_| {});
        state.init_shortcuts().unwrap();
        state
            .update(|cfg| {
                cfg.settings.toggle_hotkey = keys("f21");
                add_hotkey_gesture(cfg).hotkey = keys("f22");
                Ok(())
            })
            .unwrap();
        assert!(!available(VK_F21) && !available(VK_F22));

        state.set_paused(true).unwrap();
        assert!(state.paused() && !hook::is_enabled());
        // 总开关仍占着，手势快捷键还给系统
        assert!(!available(VK_F21) && available(VK_F22));
        assert!(
            state
                .update(|cfg| {
                    cfg.settings.toggle_hotkey = vec!["ctrl".into(), "alt".into()];
                    Ok(())
                })
                .is_err()
        );
        state
            .update(|cfg| {
                cfg.settings.toggle_hotkey = keys("f23");
                Ok(())
            })
            .unwrap();
        assert!(available(VK_F21) && available(VK_F22) && !available(VK_F23));

        state.set_paused(false).unwrap();
        assert!(!state.paused() && hook::is_enabled());
        assert!(!available(VK_F22) && !available(VK_F23));
        state.set_paused(true).unwrap();
        state.set_paused(false).unwrap();
    }
}
