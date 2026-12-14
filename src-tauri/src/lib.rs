pub mod bot_studio;
pub mod network;
pub mod tdlib;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Manager, State};

use bot_studio::ai_router::{
    analyze_incoming_with_ai, assistant_chat_with_ai, choose_script_with_ai, match_script_locally_scored,
    AiAnalysisResult, AiChatTurn,
};
use bot_studio::bot_worker::{build_http_client, BotConfig, BotWorker};
use bot_studio::scripts::{ManualScript, ScriptStore};
use network::proxy_core::{ProxyConfig, ProxyManager};
use tdlib::manager::{AccountInfo, TdLibManager};

pub struct AppState {
    pub tdlib: Arc<TdLibManager>,
    pub proxy: Arc<ProxyManager>,
    pub scripts: Arc<ScriptStore>,
    pub bot_worker: Arc<BotWorker>,
}

#[derive(serde::Serialize)]
pub struct ProxyIpGeo {
    pub ip: String,
    pub country: String,
    pub country_code: String,
}

#[tauri::command]
async fn check_account_ip_geo(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<ProxyIpGeo, String> {
    let proxy_port = state
        .tdlib
        .sessions
        .get(&account_id)
        .map(|s| s.proxy_port)
        .unwrap_or(0);

    let proxy_url = if proxy_port > 0 {
        format!("socks5h://127.0.0.1:{proxy_port}")
    } else {
        String::new()
    };

    let mut builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(6));
    if !proxy_url.is_empty() {
        let p = reqwest::Proxy::all(&proxy_url).map_err(|e| e.to_string())?;
        builder = builder.proxy(p);
    }
    let client = builder.build().map_err(|e| e.to_string())?;

    if let Ok(resp) = client
        .get("http://ip-api.com/json/?fields=status,country,countryCode,query&lang=ru")
        .send()
        .await
    {
        if let Ok(val) = resp.json::<serde_json::Value>().await {
            if val.get("status").and_then(|v| v.as_str()) == Some("success") {
                return Ok(ProxyIpGeo {
                    ip: val.get("query").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    country: val.get("country").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    country_code: val.get("countryCode").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                });
            }
        }
    }

    let resp = client
        .get("https://ipwho.is/")
        .send()
        .await
        .map_err(|e| format!("Не удалось проверить IP: {e}"))?;
    let val = resp
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Ошибка ответа GeoIP: {e}"))?;
    Ok(ProxyIpGeo {
        ip: val.get("ip").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        country: val.get("country").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        country_code: val.get("country_code").and_then(|v| v.as_str()).unwrap_or("").to_string(),
    })
}

#[tauri::command]
async fn start_account(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    api_id: i32,
    api_hash: String,
    proxy: ProxyConfig,
) -> Result<(), String> {
    state.tdlib.ensure_listener_started(app_handle);

    let local_port = proxy.local_port;
    state
        .proxy
        .start_proxy(&account_id, proxy)
        .await
        .map_err(|e| format!("Ошибка запуска прокси: {e}"))?;

    state
        .tdlib
        .start_account(account_id, api_id, api_hash, local_port)
        .await
        .map_err(|e| format!("Ошибка инициализации TDLib: {e}"))
}

#[tauri::command]
async fn update_account_proxy(
    state: State<'_, AppState>,
    account_id: String,
    proxy: ProxyConfig,
) -> Result<(), String> {
    let local_port = proxy.local_port;
    state
        .proxy
        .start_proxy(&account_id, proxy)
        .await
        .map_err(|e| format!("Ошибка перезапуска прокси: {e}"))?;

    state
        .tdlib
        .update_proxy(&account_id, local_port)
        .map_err(|e| format!("Ошибка обновления прокси в TDLib: {e}"))
}

#[tauri::command]
async fn stop_account(state: State<'_, AppState>, account_id: String) -> Result<(), String> {
    state
        .tdlib
        .close_account(&account_id)
        .map_err(|e| e.to_string())?;
    state.proxy.stop_proxy(&account_id);
    Ok(())
}

#[tauri::command]
async fn list_accounts(state: State<'_, AppState>) -> Result<Vec<AccountInfo>, String> {
    Ok(state.tdlib.list_accounts())
}

#[tauri::command]
async fn send_tdlib_request(
    state: State<'_, AppState>,
    account_id: String,
    request_json: String,
) -> Result<(), String> {
    state
        .tdlib
        .send_to_account(&account_id, &request_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_temp_upload(file_name: String, base64_data: String) -> Result<String, String> {
    let clean_name = PathBuf::from(&file_name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("upload.bin")
        .to_string();
    let dir = PathBuf::from("../data/uploads");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| e.to_string())?;
    let path = dir.join(clean_name);
    let bytes = BASE64
        .decode(base64_data.trim())
        .map_err(|e| format!("Ошибка декодирования файла: {e}"))?;
    tokio::fs::write(&path, bytes)
        .await
        .map_err(|e| e.to_string())?;
    let abs = std::fs::canonicalize(&path).unwrap_or(path);
    Ok(abs.to_string_lossy().trim_start_matches("\\\\?\\").to_string())
}

#[tauri::command]
async fn read_local_file_base64(path: String) -> Result<String, String> {
    let meta = tokio::fs::metadata(&path)
        .await
        .map_err(|e| e.to_string())?;
    if meta.len() > 25 * 1024 * 1024 {
        return Err("Файл больше 25 МБ для предпросмотра".to_string());
    }
    let bytes = tokio::fs::read(&path).await.map_err(|e| e.to_string())?;
    Ok(BASE64.encode(bytes))
}

#[tauri::command]
async fn get_scripts(state: State<'_, AppState>) -> Result<Vec<ManualScript>, String> {
    Ok(state.scripts.list().await)
}

#[tauri::command]
async fn save_scripts(
    state: State<'_, AppState>,
    scripts: Vec<ManualScript>,
) -> Result<(), String> {
    state
        .scripts
        .replace_all(scripts)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn configure_bot(
    state: State<'_, AppState>,
    config: BotConfig,
) -> Result<(), String> {
    state.tdlib.set_service_bot_username(config.bot_username.clone());
    state.bot_worker.update_config(config).await;
    Ok(())
}

#[tauri::command]
async fn get_bot_config(state: State<'_, AppState>) -> Result<BotConfig, String> {
    Ok(state.bot_worker.get_config().await)
}

#[tauri::command]
async fn ai_route_text(
    state: State<'_, AppState>,
    user_message: String,
) -> Result<Option<String>, String> {
    let cfg = state.bot_worker.get_config().await;
    let scripts = state.scripts.list().await;
    if cfg.llm_api_key.trim().is_empty() {
        return Ok(match_script_locally_scored(&user_message, &scripts).map(|(s, _)| s.response_text));
    }
    let client = build_http_client(&cfg.proxy_url).map_err(|e| e.to_string())?;
    match choose_script_with_ai(&client, &cfg.llm_api_key, &user_message, &scripts).await {
        Ok(Some(m)) => Ok(Some(m.response_text)),
        Ok(None) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
async fn ai_analyze_incoming(
    state: State<'_, AppState>,
    user_message: String,
    peer_name: Option<String>,
    history: Option<Vec<AiChatTurn>>,
    mode_override: Option<String>,
) -> Result<AiAnalysisResult, String> {
    let cfg = state.bot_worker.get_config().await;
    let scripts = state.scripts.list().await;
    let client = build_http_client(&cfg.proxy_url).map_err(|e| e.to_string())?;
    let mode = mode_override.unwrap_or_else(|| cfg.reply_mode.clone());
    analyze_incoming_with_ai(
        &client,
        &cfg.llm_api_key,
        &user_message,
        peer_name.as_deref().unwrap_or("Собеседник"),
        history.as_deref().unwrap_or(&[]),
        &scripts,
        &mode,
        &cfg.ai_system_prompt,
        &cfg.fallback_text,
        cfg.anti_jailbreak_enabled,
        &cfg.security_reply_text,
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn ai_assistant_chat(
    state: State<'_, AppState>,
    user_message: String,
    history: Option<Vec<AiChatTurn>>,
) -> Result<String, String> {
    let cfg = state.bot_worker.get_config().await;
    let scripts = state.scripts.list().await;
    let client = build_http_client(&cfg.proxy_url).map_err(|e| e.to_string())?;
    assistant_chat_with_ai(
        &client,
        &cfg.llm_api_key,
        &user_message,
        history.as_deref().unwrap_or(&[]),
        &scripts,
        &cfg.ai_system_prompt,
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn start_bot_worker(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .bot_worker
        .start(app_handle, state.scripts.clone())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn stop_bot_worker(state: State<'_, AppState>) -> Result<(), String> {
    state.bot_worker.stop();
    Ok(())
}

#[tauri::command]
async fn get_bot_status(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.bot_worker.is_running())
}


fn resolve_local_desktop() -> PathBuf {
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return PathBuf::from(&profile).join("Desktop");
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join("Desktop")
}

fn expand_env_path(raw: &str) -> PathBuf {
    let mut s = raw.trim().to_string();
    let desktop_str = resolve_local_desktop().to_string_lossy().to_string();
    s = s.replace("%DESKTOP%", &desktop_str);
    if let Ok(profile) = std::env::var("USERPROFILE") {
        s = s.replace("%USERPROFILE%", &profile);
    }
    if let Ok(home) = std::env::var("HOME") {
        s = s.replace("$HOME", &home);
        if s.starts_with("~/") || s.starts_with("~\\") {
            s = format!("{}{}", home, &s[1..]);
        }
    }
    PathBuf::from(s)
}

#[tauri::command]
async fn capture_window_screenshot(
    window: tauri::WebviewWindow,
    folder_path: String,
    file_name: String,
) -> Result<String, String> {
    let dir = if folder_path.trim().is_empty() {
        resolve_local_desktop().join("tg-screenshots")
    } else {
        expand_env_path(&folder_path)
    };

    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Не удалось создать папку {}: {e}", dir.display()))?;

    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let safe_name: String = file_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let final_name = if safe_name.to_lowercase().ends_with(".png") {
        safe_name
    } else if safe_name.is_empty() {
        format!("chat_{ts}.png")
    } else {
        format!("{safe_name}.png")
    };

    let out_path = dir.join(&final_name);
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let out_str = out_path.to_string_lossy().replace('\'', "''");
        let ps_script = format!(
            "Add-Type -AssemblyName System.Windows.Forms;              Add-Type -AssemblyName System.Drawing;              $bmp = New-Object System.Drawing.Bitmap({}, {});              $g = [System.Drawing.Graphics]::FromImage($bmp);              $g.CopyFromScreen({}, {}, 0, 0, $bmp.Size);              $bmp.Save('{}', [System.Drawing.Imaging.ImageFormat]::Png);              $g.Dispose(); $bmp.Dispose();",
            size.width.max(100),
            size.height.max(100),
            pos.x,
            pos.y,
            out_str
        );

        let status = std::process::Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps_script])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("Ошибка запуска PowerShell: {e}"))?;

        if !status.success() {
            return Err("Не удалось сохранить скриншот через PowerShell".to_string());
        }
        return Ok(out_path.to_string_lossy().to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (pos, size);
        Err("Скриншот окна поддерживается в Windows-сборке".to_string())
    }
}


#[tauri::command]
async fn open_path_in_explorer(path: String) -> Result<(), String> {
    let target = expand_env_path(&path);
    #[cfg(target_os = "windows")]
    {
        if target.is_file() {
            std::process::Command::new("explorer")
                .arg(format!("/select,{}", target.to_string_lossy()))
                .spawn()
                .map_err(|e| format!("Не удалось открыть Проводник: {e}"))?;
        } else {
            std::process::Command::new("explorer")
                .arg(target.to_string_lossy().to_string())
                .spawn()
                .map_err(|e| format!("Не удалось открыть папку: {e}"))?;
        }
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = target;
        Err("Открытие в Проводнике поддерживается только на Windows".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let scripts = Arc::new(ScriptStore::new("../data/bot_studio/scripts.json"));
    let app_state = AppState {
        tdlib: Arc::new(TdLibManager::new()),
        proxy: Arc::new(ProxyManager::new()),
        scripts,
        bot_worker: Arc::new(BotWorker::new()),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(app_state)
        .setup(|app| {
            let state = app.state::<AppState>();
            let scripts = state.scripts.clone();
            tauri::async_runtime::spawn(async move {
                let _ = scripts.load().await;
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_account_ip_geo,
            start_account,
            update_account_proxy,
            stop_account,
            list_accounts,
            send_tdlib_request,
            save_temp_upload,
            read_local_file_base64,
            get_scripts,
            save_scripts,
            configure_bot,
            get_bot_config,
            ai_route_text,
            ai_analyze_incoming,
            ai_assistant_chat,
            start_bot_worker,
            stop_bot_worker,
            get_bot_status,
            capture_window_screenshot,
            open_path_in_explorer
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
