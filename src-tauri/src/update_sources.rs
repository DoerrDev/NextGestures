use std::time::{Duration, Instant};
use tauri_plugin_updater::{Update, UpdaterExt};

const MIRROR: &str = "https://ng.sayhey.top/download/";
const GITHUB: &str = "https://github.com/DoerrDev/NextGestures/releases/";

fn package_url(root: &str, version: &str, windows: bool) -> String {
    let file = if windows {
        format!("NextGestures_{version}_x64-setup.exe")
    } else {
        "NextGestures.app.tar.gz".to_owned()
    };
    if root == MIRROR {
        format!("{root}{version}/{file}")
    } else {
        format!("{root}download/v{version}/{file}")
    }
}

async fn probe(
    app: tauri::AppHandle,
    root: &'static str,
) -> Result<(Duration, Option<Update>), String> {
    let endpoint = if root == MIRROR {
        "latest.json"
    } else {
        "latest/download/latest.json"
    };
    let started = Instant::now();
    let updater = app
        .updater_builder()
        .endpoints(vec![format!("{root}{endpoint}").parse().unwrap()])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|e| e.to_string())?;
    let mut update = updater.check().await.map_err(|e| e.to_string())?;
    if let Some(item) = &mut update {
        let expected = package_url(root, &item.version, cfg!(windows));
        if item.download_url.as_str() != expected {
            return Err("Unexpected update asset".into());
        }
        item.timeout = Some(Duration::from_secs(120));
    }
    Ok((started.elapsed(), update))
}

async fn candidates(window: &tauri::Window) -> Result<Vec<Update>, String> {
    use tauri::Manager;
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    let app = window.app_handle();
    let mirror = tauri::async_runtime::spawn(probe(app.clone(), MIRROR));
    let github = probe(app.clone(), GITHUB).await;
    let local = mirror.await.map_err(|e| e.to_string())?;
    if let (Err(a), Err(b)) = (&local, &github) {
        return Err(format!("{a}, {b}"));
    }
    let mut choices = Vec::new();
    for (elapsed, update) in [local, github].into_iter().flatten() {
        if let Some(update) = update {
            let version = update
                .version
                .parse::<semver::Version>()
                .map_err(|e| e.to_string())?;
            choices.push((std::cmp::Reverse(version), elapsed, update));
        }
    }
    choices.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    Ok(choices.into_iter().map(|(_, _, update)| update).collect())
}

#[tauri::command]
pub async fn check_release(window: tauri::Window) -> Result<Option<serde_json::Value>, String> {
    Ok(candidates(&window).await?.first().map(|u| {
        serde_json::json!({
            "version": u.version, "body": u.body
        })
    }))
}

#[tauri::command]
pub async fn install_release(window: tauri::Window, version: String) -> Result<(), String> {
    let mut error = "Release changed, check for updates again".to_owned();
    for update in candidates(&window)
        .await?
        .into_iter()
        .filter(|u| u.version == version)
    {
        // Tauri verifies the signature before returning bytes. Never retry installation itself.
        match update.download(|_, _| {}, || {}).await {
            Ok(bytes) => return update.install(bytes).map_err(|e| e.to_string()),
            Err(e) => error = e.to_string(),
        }
    }
    Err(error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_release_workflow_and_mirror_paths() {
        assert_eq!(
            package_url(MIRROR, "1.9.3", true),
            "https://ng.sayhey.top/download/1.9.3/NextGestures_1.9.3_x64-setup.exe"
        );
        assert_eq!(
            package_url(MIRROR, "1.9.3", false),
            "https://ng.sayhey.top/download/1.9.3/NextGestures.app.tar.gz"
        );
        assert_eq!(package_url(GITHUB, "1.9.3", true), "https://github.com/DoerrDev/NextGestures/releases/download/v1.9.3/NextGestures_1.9.3_x64-setup.exe");
        assert_eq!(package_url(GITHUB, "1.9.3", false), "https://github.com/DoerrDev/NextGestures/releases/download/v1.9.3/NextGestures.app.tar.gz");
    }
}
