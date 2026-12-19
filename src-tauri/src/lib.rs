pub mod bot_studio;
pub mod network;
pub mod panel_automation;
pub mod tdlib;
pub mod visit_artifacts;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Manager, State};

use bot_studio::ai_router::{
    analyze_incoming_with_ai, assistant_chat_with_ai, choose_script_with_ai, match_script_locally_scored,
    AiAnalysisResult, AiChatTurn, LlmCredentials,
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
    let creds = LlmCredentials {
        provider: &cfg.llm_provider,
        gemini_key: &cfg.llm_api_key,
        claude_key: &cfg.claude_api_key,
        claude_model: &cfg.claude_model,
    };
    if !creds.has_key() {
        return Ok(match_script_locally_scored(&user_message, &scripts).map(|(s, _)| s.response_text));
    }
    let client = build_http_client(&cfg.proxy_url).map_err(|e| e.to_string())?;
    match choose_script_with_ai(&client, &creds, &user_message, &scripts).await {
        Ok(Some(m)) => Ok(Some(m.response_text)),
        Ok(None) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn is_transient_ai_error(err: &str) -> bool {
    let low = err.to_lowercase();
    low.contains("429")
        || low.contains("503")
        || low.contains("502")
        || low.contains("504")
        || low.contains("rate limit")
        || low.contains("overloaded")
        || low.contains("temporarily unavailable")
        || low.contains("timeout")
        || low.contains("timed out")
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
    let creds = LlmCredentials {
        provider: &cfg.llm_provider,
        gemini_key: &cfg.llm_api_key,
        claude_key: &cfg.claude_api_key,
        claude_model: &cfg.claude_model,
    };
    analyze_incoming_with_ai(
        &client,
        &creds,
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
    include_scripts: Option<bool>,
) -> Result<String, String> {
    let cfg = state.bot_worker.get_config().await;
    let scripts = state.scripts.list().await;
    let client = build_http_client(&cfg.proxy_url).map_err(|e| e.to_string())?;
    let creds = LlmCredentials {
        provider: &cfg.llm_provider,
        gemini_key: &cfg.llm_api_key,
        claude_key: &cfg.claude_api_key,
        claude_model: &cfg.claude_model,
    };
    assistant_chat_with_ai(
        &client,
        &creds,
        &user_message,
        history.as_deref().unwrap_or(&[]),
        &scripts,
        &cfg.ai_system_prompt,
        include_scripts.unwrap_or(true),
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


fn normalize_web_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "https://www.google.com".to_string();
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    }
}

fn strip_html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len().min(16384));
    let mut in_tag = false;
    let mut skip_depth = 0usize;
    let lower = html.to_lowercase();
    let bytes = html.as_bytes();
    let lower_bytes = lower.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        if lower_bytes[i..].starts_with(b"<script") || lower_bytes[i..].starts_with(b"<style") {
            skip_depth += 1;
            in_tag = true;
            i += 1;
            continue;
        }
        if lower_bytes[i..].starts_with(b"</script>") || lower_bytes[i..].starts_with(b"</style>") {
            if skip_depth > 0 {
                skip_depth -= 1;
            }
        }
        let ch = html[i..].chars().next().unwrap_or(' ');
        let step = ch.len_utf8();
        if ch == '<' {
            in_tag = true;
        } else if ch == '>' {
            in_tag = false;
            if skip_depth == 0 {
                out.push(' ');
            }
        } else if !in_tag && skip_depth == 0 {
            out.push(ch);
        }
        i += step;
    }

    out.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(8000)
        .collect()
}

#[tauri::command]
async fn open_site_window(app_handle: tauri::AppHandle, url: String) -> Result<(), String> {
    let normalized = normalize_web_url(&url);
    let parsed = tauri::Url::parse(&normalized)
        .map_err(|e| format!("Некорректная ссылка {normalized}: {e}"))?;
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let label = format!("site_browser_{ts}");
    tauri::WebviewWindowBuilder::new(&app_handle, label, tauri::WebviewUrl::External(parsed))
        .title("Браузер клиента")
        .inner_size(1100.0, 760.0)
        .build()
        .map_err(|e| format!("Не удалось открыть окно сайта: {e}"))?;
    Ok(())
}

#[tauri::command]
async fn fetch_site_text(state: State<'_, AppState>, url: String) -> Result<String, String> {
    let normalized = normalize_web_url(&url);
    let cfg = state.bot_worker.get_config().await;
    let client = build_http_client(&cfg.proxy_url).map_err(|e| e.to_string())?;
    let resp = client
        .get(&normalized)
        .header(
            reqwest::header::USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .send()
        .await
        .map_err(|e| format!("Ошибка загрузки {normalized}: {e}"))?;
    let status = resp.status();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("Ошибка чтения ответа: {e}"))?;
    let text = strip_html_to_text(&body);
    if text.is_empty() {
        return Ok(format!("HTTP {status}: страница загружена, но текстового содержимого не найдено."));
    }
    Ok(text)
}

#[tauri::command]
async fn import_usernames_from_txt() -> Result<Option<String>, String> {
    let selected_path = tokio::task::spawn_blocking(|| -> Result<String, String> {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let ps_script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'Выберите TXT, CSV или XLSX файл с базой @username'; $d.Filter = 'База (@username) (*.txt;*.csv;*.xlsx)|*.txt;*.csv;*.xlsx|Excel (*.xlsx)|*.xlsx|Text (*.txt;*.csv)|*.txt;*.csv|All files (*.*)|*.*'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output $d.FileName }";
            let out = std::process::Command::new("powershell")
                .args(["-NoProfile", "-STA", "-Command", ps_script])
                .creation_flags(0x08000000)
                .output()
                .map_err(|e| format!("Не удалось открыть диалог выбора файла: {}", e))?;
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
        }
        #[cfg(not(target_os = "windows"))]
        {
            Err("Диалог импорта поддерживается только на Windows".to_string())
        }
    })
    .await
    .map_err(|e| format!("Ошибка задачи диалога: {}", e))??;

    if selected_path.is_empty() {
        return Ok(None);
    }

    if selected_path.to_lowercase().ends_with(".xlsx") {
        let path_clone = selected_path.clone();
        let extracted = tokio::task::spawn_blocking(move || -> Result<String, String> {
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                let ps_xlsx = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.IO.Compression.FileSystem
$p = $env:BIZGRAM_XLSX_PATH
$zip = [System.IO.Compression.ZipFile]::OpenRead($p)
try {
    $shared = @()
    $ssEntry = $zip.GetEntry('xl/sharedStrings.xml')
    if ($ssEntry) {
        $sr = New-Object System.IO.StreamReader($ssEntry.Open(), [System.Text.Encoding]::UTF8)
        [xml]$ssXml = $sr.ReadToEnd()
        $sr.Close()
        foreach ($si in $ssXml.SelectNodes("//*[local-name()='si']")) {
            $tNodes = $si.SelectNodes(".//*[local-name()='t']")
            $sb = New-Object System.Text.StringBuilder
            foreach ($tn in $tNodes) { [void]$sb.Append($tn.InnerText) }
            $shared += $sb.ToString()
        }
    }
    $results = New-Object System.Collections.Generic.List[string]
    $sheets = $zip.Entries | Where-Object { $_.FullName -like 'xl/worksheets/sheet*.xml' } | Sort-Object FullName
    foreach ($sh in $sheets) {
        $sr = New-Object System.IO.StreamReader($sh.Open(), [System.Text.Encoding]::UTF8)
        [xml]$shXml = $sr.ReadToEnd()
        $sr.Close()
        foreach ($c in $shXml.SelectNodes("//*[local-name()='c']")) {
            $tAttr = $c.GetAttribute('t')
            if ($tAttr -eq 's') {
                $v = $c.SelectSingleNode("*[local-name()='v']")
                if ($v) {
                    $idx = 0
                    if ([int]::TryParse($v.InnerText, [ref]$idx) -and $idx -ge 0 -and $idx -lt $shared.Count) {
                        $val = $shared[$idx].Trim()
                        if ($val) { $results.Add($val) }
                    }
                }
            } elseif ($tAttr -eq 'inlineStr') {
                $is = $c.SelectSingleNode("*[local-name()='is']")
                if ($is) {
                    $val = $is.InnerText.Trim()
                    if ($val) { $results.Add($val) }
                }
            } else {
                $v = $c.SelectSingleNode("*[local-name()='v']")
                if ($v) {
                    $val = $v.InnerText.Trim()
                    if ($val) { $results.Add($val) }
                }
            }
        }
    }
    Write-Output ($results -join "`n")
} finally {
    $zip.Dispose()
}
"#;
                let out = std::process::Command::new("powershell")
                    .env("BIZGRAM_XLSX_PATH", &path_clone)
                    .args(["-NoProfile", "-Command", ps_xlsx])
                    .creation_flags(0x08000000)
                    .output()
                    .map_err(|e| format!("Не удалось прочитать XLSX-файл: {}", e))?;
                if !out.status.success() {
                    let err_txt = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    return Err(format!("Ошибка чтения Excel (.xlsx): {}", err_txt));
                }
                Ok(String::from_utf8_lossy(&out.stdout).to_string())
            }
            #[cfg(not(target_os = "windows"))]
            {
                Err("Импорт XLSX поддерживается только на Windows".to_string())
            }
        })
        .await
        .map_err(|e| format!("Ошибка задачи чтения XLSX: {}", e))??;

        return Ok(Some(extracted.trim_start_matches('\u{feff}').to_string()));
    }

    let raw = tokio::fs::read_to_string(&selected_path)
        .await
        .map_err(|e| format!("Не удалось прочитать файл: {}", e))?;
    Ok(Some(raw.trim_start_matches('\u{feff}').to_string()))
}

#[tauri::command]
async fn import_scripts_from_file(state: State<'_, AppState>) -> Result<Option<Vec<ManualScript>>, String> {
    let selected_path = tokio::task::spawn_blocking(|| -> Result<String, String> {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let ps_script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'Выберите файл скриптов (.json)'; $d.Filter = 'JSON files (*.json)|*.json|All files (*.*)|*.*'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output $d.FileName }";
            let out = std::process::Command::new("powershell")
                .args(["-NoProfile", "-STA", "-Command", ps_script])
                .creation_flags(0x08000000)
                .output()
                .map_err(|e| format!("Не удалось открыть диалог выбора файла: {}", e))?;
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
        }
        #[cfg(not(target_os = "windows"))]
        {
            Err("Диалог импорта поддерживается только на Windows".to_string())
        }
    })
    .await
    .map_err(|e| format!("Ошибка задачи диалога: {}", e))??;

    if selected_path.is_empty() {
        return Ok(None);
    }

    let raw = tokio::fs::read_to_string(&selected_path)
        .await
        .map_err(|e| format!("Не удалось прочитать файл: {}", e))?;
    let clean = raw.trim_start_matches('\u{feff}').trim();
    let parsed: Vec<ManualScript> = serde_json::from_str(clean)
        .map_err(|e| format!("Неверный формат JSON скриптов: {}", e))?;
    if parsed.is_empty() {
        return Err("В выбранном файле нет ни одного скрипта".to_string());
    }
    state
        .scripts
        .replace_all(parsed.clone())
        .await
        .map_err(|e| format!("Не удалось сохранить скрипты: {}", e))?;
    Ok(Some(parsed))
}

#[tauri::command]
async fn export_scripts_to_desktop(state: State<'_, AppState>) -> Result<String, String> {
    let scripts = state.scripts.list().await;
    let json = serde_json::to_string_pretty(&scripts).map_err(|e| e.to_string())?;
    let base_dir = std::env::var("USERPROFILE")
        .map(|p| PathBuf::from(p).join("Desktop"))
        .unwrap_or_else(|_| PathBuf::from("../data/bot_studio"));
    let _ = tokio::fs::create_dir_all(&base_dir).await;
    let out_path = base_dir.join("bizgram-scripts.json");
    tokio::fs::write(&out_path, json.as_bytes())
        .await
        .map_err(|e| format!("Не удалось записать файл: {}", e))?;
    Ok(out_path.to_string_lossy().to_string())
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
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_title("Bizgram");
            }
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
            export_scripts_to_desktop,
            import_scripts_from_file,
            import_usernames_from_txt,
            configure_bot,
            get_bot_config,
            ai_route_text,
            ai_analyze_incoming,
            ai_assistant_chat,
            start_bot_worker,
            stop_bot_worker,
            get_bot_status,
            capture_window_screenshot,
            open_path_in_explorer,
            open_site_window,
            fetch_site_text,
            panel_automation::automate_panel_create_link,
            panel_automation::check_panel_link_status,
            visit_artifacts::ensure_dir_path,
            visit_artifacts::write_text_file_utf8
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
