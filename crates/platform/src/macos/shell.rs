//! 已安装应用与打开链接。TODO(macos-phase2): 扫描 /Applications，NSWorkspace 打开。

use anyhow::{Result, anyhow};

pub use crate::types::InstalledApp;

pub fn installed_apps() -> Result<Vec<InstalledApp>> {
    Ok(Vec::new())
}

pub fn open_installed_app(_id: &str) -> Result<()> {
    Err(anyhow!("macOS 暂未实现"))
}

pub fn open_url(url: &str) -> Result<()> {
    // TODO(macos-phase2): 改用 NSWorkspace
    let status = std::process::Command::new("open").arg(url).status()?;
    if status.success() { Ok(()) } else { Err(anyhow!("打开链接失败: {url}")) }
}
