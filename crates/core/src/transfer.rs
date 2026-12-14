//! 配置导入 / 导出。
//!
//! 导出文件就是一份精简的配置 TOML（同样的 `version` / `settings` / `profiles` 结构），
//! 外加一个 `[export]` 元信息表，所以旧版配置文件（config.toml）也可以直接导入。

use std::collections::HashSet;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::config::{Action, Config, Gesture, Profile};

/// `[export]` 表；直接导入 config.toml 时没有这一节
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ExportMeta {
    pub app_version: String,
    pub exported_at: String,
    /// 是否包含应用设置（触发键、轨迹外观、AI 服务地址等）
    pub settings: bool,
}

pub struct ExportOptions<'a> {
    pub profile_ids: &'a [String],
    /// 导出全部 AI 动作；为 false 时仍会带上被导出手势引用到的 AI 动作
    pub include_ai: bool,
    pub include_settings: bool,
    pub app_version: &'a str,
    pub exported_at: &'a str,
}

pub fn export(cfg: &Config, opts: &ExportOptions) -> Result<String> {
    let profiles: Vec<&Profile> =
        cfg.profiles.iter().filter(|p| opts.profile_ids.contains(&p.id)).collect();
    anyhow::ensure!(!profiles.is_empty(), "请至少选择一个配置组");
    let referenced: HashSet<&str> = profiles
        .iter()
        .flat_map(|p| &p.gestures)
        .filter_map(|g| match &g.action {
            Action::AiCustom { id } => Some(id.as_str()),
            _ => None,
        })
        .collect();
    let actions: Vec<_> = cfg
        .settings
        .ai
        .actions
        .iter()
        .filter(|a| opts.include_ai || referenced.contains(a.id.as_str()))
        .cloned()
        .collect();

    let settings = if opts.include_settings {
        let mut settings = cfg.settings.clone();
        // 密钥和反馈昵称属于本机，不随配置分享
        settings.lua_enabled = false;
        settings.lua_scripts.clear();
        settings.ai.api_key.clear();
        settings.feedback_nickname.clear();
        settings.ai.actions = actions;
        toml::Table::try_from(&settings)?
    } else {
        let mut ai = toml::Table::new();
        ai.insert("presets_seeded".into(), true.into());
        ai.insert("actions".into(), toml::Value::try_from(&actions)?);
        toml::Table::from_iter([("ai".to_string(), toml::Value::Table(ai))])
    };

    let meta = ExportMeta {
        app_version: opts.app_version.into(),
        exported_at: opts.exported_at.into(),
        settings: opts.include_settings,
    };
    let mut doc = toml::Table::new();
    doc.insert("version".into(), i64::from(cfg.version).into());
    doc.insert("export".into(), toml::Value::try_from(&meta)?);
    doc.insert("settings".into(), settings.into());
    doc.insert("profiles".into(), toml::Value::try_from(&profiles)?);
    Ok(toml::to_string(&doc)?)
}

/// 解析好的导入文件
pub struct Bundle {
    pub config: Config,
    pub meta: Option<ExportMeta>,
    pub has_settings: bool,
}

pub fn parse(text: &str) -> Result<Bundle> {
    let mut table: toml::Table = toml::from_str(text).context("不是有效的 NextGestures 配置文件")?;
    anyhow::ensure!(
        table.contains_key("profiles") || table.contains_key("export"),
        "文件里没有手势配置组"
    );
    let meta: Option<ExportMeta> =
        table.remove("export").map(|v| v.try_into()).transpose().context("导出信息格式错误")?;
    // 防止解析时往导入内容里补默认的 AI 预设
    if let Some(settings) = table
        .entry("settings")
        .or_insert_with(|| toml::Table::new().into())
        .as_table_mut()
    {
        if let Some(ai) = settings.entry("ai").or_insert_with(|| toml::Table::new().into()).as_table_mut() {
            ai.insert("presets_seeded".into(), true.into());
        }
    }
    let has_settings = meta.as_ref().is_none_or(|m| m.settings);
    let text = toml::to_string(&table)?;
    let (config, _, _) = Config::read_document(&text).context("配置内容无法识别")?;
    Ok(Bundle { config, meta, has_settings })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// 合并，同名手势用文件里的版本
    Overwrite,
    /// 合并，同名手势保留本地
    Keep,
    /// 清空本地手势配置后导入
    Replace,
}

#[derive(Debug, Default, Serialize)]
pub struct Report {
    pub added_profiles: usize,
    pub added_gestures: usize,
    pub replaced_gestures: usize,
    pub skipped_gestures: usize,
    pub added_ai: usize,
    pub replaced_ai: usize,
    pub settings: bool,
    /// 与本地同名的手势，形如「chrome / 复制」
    pub conflicts: Vec<String>,
    /// 快捷键与现有手势或总开关重复而被清除的手势
    pub cleared_hotkeys: Vec<String>,
    /// 当前版本不支持的动作，已跳过
    pub unsupported: usize,
}

pub fn apply(cfg: &mut Config, bundle: Bundle, mode: Mode) -> Report {
    let mut report = Report::default();
    let Bundle { config: incoming, has_settings, .. } = bundle;
    let mut touched: HashSet<(String, String)> = HashSet::new();

    if mode == Mode::Replace {
        cfg.profiles.clear();
    }
    for src in incoming.profiles {
        let label = profile_label(&src);
        let gestures: Vec<Gesture> = src
            .gestures
            .iter()
            .filter(|g| {
                // Script code and activation are local to this installation.
                let ok = !matches!(g.action, Action::Unsupported | Action::LuaScript { .. });
                if !ok {
                    report.unsupported += 1;
                }
                ok
            })
            .cloned()
            .collect();
        let slot = cfg.profiles.iter().position(|p| {
            if src.is_global() { p.is_global() } else { p.matches_exe(&src.exe) }
        });
        let index = match slot {
            Some(index) => {
                if mode == Mode::Overwrite && !src.is_global() {
                    cfg.profiles[index].passthrough = src.passthrough;
                }
                index
            }
            None => {
                let id = unique(&src.id, |id| cfg.profiles.iter().any(|p| p.id == id));
                cfg.profiles.push(Profile { id, gestures: vec![], ..src.clone() });
                report.added_profiles += 1;
                cfg.profiles.len() - 1
            }
        };
        let profile = &mut cfg.profiles[index];
        for mut g in gestures {
            let name = g.name.trim();
            let found = profile
                .gestures
                .iter()
                .position(|l| l.id == g.id || (!name.is_empty() && l.name.trim() == name));
            match found {
                Some(i) => {
                    report.conflicts.push(format!("{label} / {}", profile.gestures[i].name));
                    if mode == Mode::Keep {
                        report.skipped_gestures += 1;
                        continue;
                    }
                    g.id = profile.gestures[i].id.clone();
                    touched.insert((profile.id.clone(), g.id.clone()));
                    profile.gestures[i] = g;
                    report.replaced_gestures += 1;
                }
                None => {
                    g.id = unique(&g.id, |id| profile.gestures.iter().any(|l| l.id == id));
                    touched.insert((profile.id.clone(), g.id.clone()));
                    profile.gestures.push(g);
                    report.added_gestures += 1;
                }
            }
        }
    }
    if !cfg.profiles.iter().any(Profile::is_global) {
        cfg.profiles.insert(0, Profile::global());
    }

    for action in incoming.settings.ai.actions.iter() {
        let actions = &mut cfg.settings.ai.actions;
        match actions.iter_mut().find(|a| a.id == action.id) {
            Some(_) if mode == Mode::Keep => {}
            Some(slot) => {
                if slot != action {
                    *slot = action.clone();
                    report.replaced_ai += 1;
                }
            }
            None => {
                actions.push(action.clone());
                report.added_ai += 1;
            }
        }
    }

    if has_settings {
        let mut settings = incoming.settings;
        settings.lua_enabled = cfg.settings.lua_enabled;
        settings.lua_scripts = std::mem::take(&mut cfg.settings.lua_scripts);
        settings.ai.actions = std::mem::take(&mut cfg.settings.ai.actions);
        settings.ai.presets_seeded = true;
        if settings.ai.api_key.is_empty() {
            settings.ai.api_key = std::mem::take(&mut cfg.settings.ai.api_key);
        }
        if settings.feedback_nickname.is_empty() {
            settings.feedback_nickname = std::mem::take(&mut cfg.settings.feedback_nickname);
        }
        cfg.settings = settings;
        report.settings = true;
    }

    // 引用了不存在的 AI 动作的手势停用
    let ai_ids: HashSet<String> = cfg.settings.ai.actions.iter().map(|a| a.id.clone()).collect();
    for g in cfg.profiles.iter_mut().flat_map(|p| &mut p.gestures) {
        if matches!(&g.action, Action::AiCustom { id } if !ai_ids.contains(id)) {
            g.enabled = false;
            g.action = Action::None;
        }
    }

    report.cleared_hotkeys = dedupe_hotkeys(cfg, &touched);
    report
}

/// 导入的手势快捷键与同组已有手势或总开关重复时清除它，返回被清除的手势
fn dedupe_hotkeys(cfg: &mut Config, touched: &HashSet<(String, String)>) -> Vec<String> {
    let toggle = chord_key(&cfg.settings.toggle_hotkey);
    let mut cleared = Vec::new();
    for profile in &mut cfg.profiles {
        let label = profile_label(profile);
        let is_new = |g: &Gesture| touched.contains(&(profile.id.clone(), g.id.clone()));
        let mut seen: Vec<String> = profile
            .gestures
            .iter()
            .filter(|g| !is_new(g) && g.is_active() && g.has_hotkey())
            .map(|g| chord_key(&g.hotkey))
            .collect();
        let new_ids: Vec<String> =
            profile.gestures.iter().filter(|g| is_new(g)).map(|g| g.id.clone()).collect();
        for g in profile.gestures.iter_mut().filter(|g| new_ids.contains(&g.id)) {
            if !g.is_active() || !g.has_hotkey() {
                continue;
            }
            let key = chord_key(&g.hotkey);
            if key == toggle || seen.contains(&key) {
                cleared.push(format!("{label} / {}（{}）", g.name, g.hotkey.join(" + ")));
                g.hotkey.clear();
                if !g.has_mouse_trigger() {
                    g.enabled = false;
                }
            } else {
                seen.push(key);
            }
        }
    }
    cleared
}

fn chord_key(keys: &[String]) -> String {
    let mut keys: Vec<String> = keys.iter().map(|k| k.trim().to_ascii_lowercase()).collect();
    keys.sort();
    keys.join("+")
}

fn profile_label(p: &Profile) -> String {
    if p.is_global() { "Global".into() } else { p.name.clone() }
}

fn unique(base: &str, taken: impl Fn(&str) -> bool) -> String {
    if !base.is_empty() && !taken(base) {
        return base.to_string();
    }
    (1..).map(|n| format!("{base}-import{n}")).find(|id| !taken(id)).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{FireMode, TriggerButton};

    fn gesture(id: &str, name: &str, hotkey: &[&str]) -> Gesture {
        Gesture {
            id: id.into(),
            name: name.into(),
            enabled: true,
            deletable: true,
            trigger: Some(TriggerButton::Right),
            region: None,
            wheel: vec![],
            left_click: false,
            dwell_ms: 0,
            fire_mode: FireMode::OnRelease,
            points: vec![[0.0, 0.0], [0.0, 1.0]],
            times: vec![],
            hotkey: hotkey.iter().map(|s| s.to_string()).collect(),
            action: Action::Hotkey { keys: vec!["ctrl".into(), "c".into()] },
        }
    }

    fn base() -> Config {
        let mut cfg = Config::default();
        cfg.profiles[0].gestures = vec![gesture("a", "复制", &["ctrl", "alt", "c"])];
        cfg.profiles.push(Profile {
            id: "p1".into(),
            name: "chrome".into(),
            exe: "chrome.exe".into(),
            gestures: vec![gesture("b", "关闭标签", &[])],
            passthrough: false,
        });
        cfg
    }

    fn roundtrip(cfg: &Config, ids: &[&str], include_ai: bool, include_settings: bool) -> Bundle {
        let ids: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
        let text = export(cfg, &ExportOptions {
            profile_ids: &ids,
            include_ai,
            include_settings,
            app_version: "1.2.7",
            exported_at: "2026-12-02 10:00",
        })
        .unwrap();
        parse(&text).unwrap()
    }

    #[test]
    fn export_roundtrip_keeps_profiles_and_strips_secrets() {
        let mut cfg = base();
        cfg.settings.ai.api_key = "sk-secret".into();
        let bundle = roundtrip(&cfg, &["global", "p1"], true, true);
        assert_eq!(bundle.config.profiles.len(), 2);
        assert_eq!(bundle.config.settings.ai.actions, cfg.settings.ai.actions);
        assert!(bundle.config.settings.ai.api_key.is_empty());
        assert!(bundle.has_settings);
        assert_eq!(bundle.meta.unwrap().app_version, "1.2.7");
    }

    #[test]
    fn export_without_ai_has_no_presets() {
        let cfg = base();
        let bundle = roundtrip(&cfg, &["p1"], false, false);
        assert!(bundle.config.settings.ai.actions.is_empty());
        assert!(!bundle.has_settings);
    }

    #[test]
    fn merge_matches_by_exe_and_name() {
        let mut source = base();
        source.profiles[1].id = "other-id".into();
        source.profiles[1].exe = "CHROME.EXE".into();
        source.profiles[1].gestures[0].id = "zzz".into();
        source.profiles[1].gestures.push(gesture("c", "新标签", &[]));
        let bundle = roundtrip(&source, &["other-id"], false, false);

        let mut cfg = base();
        let report = apply(&mut cfg, bundle, Mode::Keep);
        assert_eq!((report.added_profiles, report.added_gestures, report.skipped_gestures), (0, 1, 1));
        assert_eq!(cfg.profiles[1].gestures.len(), 2);
        assert_eq!(cfg.profiles[1].gestures[0].id, "b");
    }

    #[test]
    fn overwrite_keeps_local_id_and_clears_duplicate_hotkey() {
        let mut source = base();
        source.profiles[0].gestures[0].id = "x".into();
        source.profiles[0].gestures[0].action = Action::Hotkey { keys: vec!["ctrl".into(), "v".into()] };
        source.profiles[0].gestures.push(gesture("y", "粘贴", &["Alt", "Ctrl", "C"]));
        let bundle = roundtrip(&source, &["global"], false, false);

        let mut cfg = base();
        cfg.profiles[0].gestures[0].hotkey.clear();
        cfg.profiles[0].gestures.push(gesture("d", "别的", &["ctrl", "alt", "c"]));
        let report = apply(&mut cfg, bundle, Mode::Overwrite);
        assert_eq!(report.replaced_gestures, 1);
        let global = &cfg.profiles[0];
        assert_eq!(global.gestures[0].id, "a");
        assert_eq!(global.gestures[0].action, Action::Hotkey { keys: vec!["ctrl".into(), "v".into()] });
        // 覆盖进来的「复制」和新增的「粘贴」都与本地「别的」撞了 Ctrl+Alt+C
        assert_eq!(report.cleared_hotkeys.len(), 2);
        assert!(global.gestures.iter().find(|g| g.id == "d").unwrap().has_hotkey());
    }

    #[test]
    fn replace_drops_local_profiles_and_keeps_global() {
        let bundle = roundtrip(&base(), &["p1"], false, false);
        let mut cfg = base();
        cfg.profiles.push(Profile {
            id: "p2".into(),
            name: "code".into(),
            exe: "code.exe".into(),
            gestures: vec![],
            passthrough: false,
        });
        apply(&mut cfg, bundle, Mode::Replace);
        assert_eq!(cfg.profiles.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["global", "p1"]);
        assert!(cfg.profiles[0].gestures.is_empty());
    }

    #[test]
    fn plain_config_file_imports_with_settings() {
        let text = toml::to_string(&base()).unwrap();
        let bundle = parse(&text).unwrap();
        assert!(bundle.meta.is_none() && bundle.has_settings);
        assert_eq!(bundle.config.profiles.len(), 2);
    }

    #[test]
    fn rejects_unrelated_toml() {
        assert!(parse("name = 'x'").is_err());
        assert!(parse("not toml [").is_err());
    }
}
