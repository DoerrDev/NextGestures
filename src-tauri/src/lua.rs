use crate::state::AppState;
use anyhow::{Context, Result, ensure};
use gesture_core::config::LuaOutput;
use gesture_platform::card_input::selection;
use mlua::{ChunkMode, HookTriggers, Lua, LuaOptions, StdLib, VmState};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

const MAX: usize = 256 * 1024;

fn execute(code: &str, input: &str) -> mlua::Result<String> {
    if code.len() > 65536 || input.len() > MAX {
        return Err(mlua::Error::runtime("Lua: input too large"));
    }
    let lua = Lua::new_with(
        StdLib::TABLE | StdLib::STRING | StdLib::MATH | StdLib::UTF8,
        LuaOptions::default(),
    )?;
    lua.set_memory_limit(8 * 1024 * 1024)?;
    let start = Instant::now();
    lua.set_hook(
        HookTriggers::new().every_nth_instruction(10000),
        move |_, _| {
            if start.elapsed() > Duration::from_millis(500) {
                return Err(mlua::Error::runtime("Lua: timeout"));
            }
            Ok(VmState::Continue)
        },
    )?;
    // No loaders, OS access, or protected calls that could swallow a timeout.
    let env = lua.create_table()?;
    for name in [
        "string", "table", "math", "utf8", "assert", "error", "ipairs", "pairs", "next", "type",
        "tonumber", "tostring", "select",
    ] {
        env.set(name, lua.globals().get::<mlua::Value>(name)?)?;
    }
    let ng = lua.create_table()?;
    let text = lua.create_string(input)?;
    ng.set(
        "selection",
        lua.create_function(move |_, ()| Ok(text.clone()))?,
    )?;
    ng.set(
        "json_pretty",
        lua.create_function(|_, s: String| {
            if s.len() > MAX {
                return Err(mlua::Error::runtime("JSON too large"));
            }
            let value: serde_json::Value =
                serde_json::from_str(&s).map_err(mlua::Error::external)?;
            serde_json::to_string_pretty(&value).map_err(mlua::Error::external)
        })?,
    )?;
    ng.set(
        "timestamp",
        lua.create_function(|_, seconds: i64| {
            chrono::DateTime::from_timestamp(seconds, 0)
                .map(|d| {
                    d.with_timezone(&chrono::Local)
                        .format("%Y-%m-%d %H:%M:%S")
                        .to_string()
                })
                .ok_or_else(|| mlua::Error::runtime("Invalid timestamp"))
        })?,
    )?;
    env.set("ng", ng)?;
    let result = lua
        .load(code)
        .set_mode(ChunkMode::Text)
        .set_name("script.lua")
        .set_environment(env)
        .call::<String>(())?;
    if result.len() > MAX || result.contains('\0') {
        return Err(mlua::Error::runtime("Invalid or oversized output"));
    }
    Ok(result)
}

#[tauri::command]
pub async fn test_lua(app: AppHandle, code: String, input: String) -> Result<String, String> {
    if !app
        .state::<AppState>()
        .config
        .read()
        .unwrap()
        .settings
        .lua_enabled
    {
        return Err("Lua disabled".into());
    }
    tauri::async_runtime::spawn_blocking(move || execute(&code, &input).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

pub fn run(app: &AppHandle, id: &str, output: &LuaOutput) -> Result<()> {
    static BUSY: Mutex<()> = Mutex::new(());
    let state = app.state::<AppState>();
    let script = {
        let cfg = state.config.read().unwrap();
        if !cfg.settings.lua_enabled {
            return Ok(());
        }
        cfg.settings
            .lua_scripts
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .context("Lua: missing script")?
    };
    let _lock = BUSY.try_lock().map_err(|_| anyhow::anyhow!("Lua: busy"))?;
    let target = selection::Target::current().context(crate::i18n::t("c.ai.noWindow"))?;
    let owner = selection::clipboard_owner()?;
    let source = selection::capture(owner, target)?;
    ensure!(!source.is_empty(), "Lua: no selection");
    let result = execute(&script.code, &source).map_err(|e| anyhow::anyhow!("{e}"))?;
    let active = || {
        let cfg = state.config.read().unwrap();
        cfg.settings.lua_enabled && cfg.settings.lua_scripts.contains(&script)
    };
    if !active() {
        return Ok(());
    }
    match output {
        LuaOutput::Popup => {
            crate::quickformater::show_card(app, script.name.clone(), result, false)
        }
        LuaOutput::Copy => selection::copy_result(owner, &result)?,
        LuaOutput::Replace => {
            ensure!(
                !result.is_empty() && selection::replace(owner, target, &source, &result, active)?,
                "Lua: selection changed or not editable"
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selection_and_limits() {
        assert_eq!(
            execute("return string.upper(ng.selection())", "Lua").unwrap(),
            "LUA"
        );
        assert!(execute("return os.date()", "").is_err());
        assert!(execute("return string.rep('x', 10000000)", "").is_err());
        assert!(
            execute("while true do end", "")
                .unwrap_err()
                .to_string()
                .contains("timeout")
        );
    }
}
