use anyhow::{anyhow, Result};
use reqwest::{Client, Proxy};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::Emitter;
use tokio::sync::RwLock;

use super::ai_router::{analyze_incoming_with_ai, default_security_reply, LlmCredentials};
use super::scripts::ScriptStore;

fn default_reply_mode() -> String {
    "paraphrase".to_string()
}

fn default_true() -> bool {
    true
}

fn default_llm_provider() -> String {
    "gemini".to_string()
}

fn default_claude_model() -> String {
    "claude-sonnet-4-20250514".to_string()
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct BotConfig {
    pub bot_token: String,
    pub bot_username: String,
    pub llm_api_key: String,
    #[serde(default = "default_llm_provider")]
    pub llm_provider: String,
    #[serde(default)]
    pub claude_api_key: String,
    #[serde(default = "default_claude_model")]
    pub claude_model: String,
    pub fallback_text: String,
    #[serde(default)]
    pub proxy_url: String,
    #[serde(default)]
    pub reply_delay_sec: u64,
    #[serde(default = "default_reply_mode")]
    pub reply_mode: String,
    #[serde(default)]
    pub ai_system_prompt: String,
    #[serde(default = "default_true")]
    pub anti_jailbreak_enabled: bool,
    #[serde(default = "default_security_reply")]
    pub security_reply_text: String,
}

#[derive(Clone, Serialize)]
struct BotLogEvent {
    timestamp: String,
    user: String,
    message: String,
    matched_script: Option<String>,
    confidence: Option<f32>,
    status: String,
}

pub fn normalize_proxy_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.contains("://") {
        return Some(trimmed.to_string());
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    if parts.len() >= 4 {
        let host = parts[0];
        let port = parts[1];
        let user = parts[2];
        let pass = parts[3..].join(":");
        Some(format!("socks5h://{user}:{pass}@{host}:{port}"))
    } else if parts.len() == 2 {
        Some(format!("socks5h://{}:{}", parts[0], parts[1]))
    } else {
        Some(trimmed.to_string())
    }
}

pub fn build_http_client(proxy_url: &str) -> Result<Client> {
    let mut builder = Client::builder();
    if let Some(url) = normalize_proxy_url(proxy_url) {
        builder = builder.proxy(Proxy::all(&url)?);
    }
    Ok(builder.build()?)
}

pub struct BotWorker {
    running: Arc<AtomicBool>,
    config: Arc<RwLock<BotConfig>>,
}

const BOT_CONFIG_PATH: &str = "../data/bot_studio/bot_config.json";

impl BotWorker {
    pub fn new() -> Self {
        let default_cfg = BotConfig {
            fallback_text: "Спасибо за обращение! Уточните, пожалуйста, ваш вопрос.".to_string(),
            reply_mode: default_reply_mode(),
            anti_jailbreak_enabled: true,
            security_reply_text: default_security_reply(),
            ..Default::default()
        };
        let loaded_cfg = std::fs::read_to_string(BOT_CONFIG_PATH)
            .ok()
            .and_then(|raw| serde_json::from_str::<BotConfig>(&raw).ok())
            .unwrap_or(default_cfg);
        Self {
            running: Arc::new(AtomicBool::new(false)),
            config: Arc::new(RwLock::new(loaded_cfg)),
        }
    }

    pub async fn update_config(&self, cfg: BotConfig) {
        if let Some(parent) = std::path::Path::new(BOT_CONFIG_PATH).parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(json_str) = serde_json::to_string_pretty(&cfg) {
            let _ = std::fs::write(BOT_CONFIG_PATH, json_str);
        }
        let mut guard = self.config.write().await;
        *guard = cfg;
    }

    pub async fn get_config(&self) -> BotConfig {
        self.config.read().await.clone()
    }

    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
    }

    pub async fn start(
        &self,
        app_handle: tauri::AppHandle,
        scripts: Arc<ScriptStore>,
    ) -> Result<()> {
        if self.running.load(Ordering::SeqCst) {
            return Ok(());
        }

        let cfg_snapshot = self.config.read().await.clone();
        if cfg_snapshot.bot_token.trim().is_empty() {
            return Err(anyhow!("Укажите Bot Token от @BotFather"));
        }

        self.running.store(true, Ordering::SeqCst);
        let running = self.running.clone();
        let config = self.config.clone();

        tauri::async_runtime::spawn(async move {
            let mut offset: i64 = 0;

            while running.load(Ordering::SeqCst) {
                let cfg = config.read().await.clone();
                let Ok(http) = build_http_client(&cfg.proxy_url) else {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    continue;
                };

                let url = format!(
                    "https://api.telegram.org/bot{}/getUpdates?offset={}&timeout=20",
                    cfg.bot_token.trim(),
                    offset
                );

                let resp = match http.get(&url).send().await {
                    Ok(r) => r,
                    Err(e) => {
                        eprintln!("Bot polling error: {e}");
                        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                        continue;
                    }
                };

                let Ok(data) = resp.json::<Value>().await else {
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    continue;
                };

                let Some(updates) = data.get("result").and_then(|v| v.as_array()) else {
                    continue;
                };

                for upd in updates {
                    if let Some(uid) = upd.get("update_id").and_then(|v| v.as_i64()) {
                        offset = uid + 1;
                    }

                    let Some(msg) = upd.get("message") else {
                        continue;
                    };
                    let Some(chat_id) = msg.pointer("/chat/id").and_then(|v| v.as_i64()) else {
                        continue;
                    };
                    let Some(text) = msg.get("text").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let user_label = msg
                        .pointer("/from/username")
                        .and_then(|v| v.as_str())
                        .map(|u| format!("@{u}"))
                        .unwrap_or_else(|| format!("id:{chat_id}"));

                    let (reply_text, matched_script, confidence, status) = if text.trim() == "/start" {
                        (
                            "Здравствуйте! Задайте ваш вопрос, и я подскажу нужную информацию.".to_string(),
                            Some("start".to_string()),
                            Some(1.0),
                            "Приветствие /start".to_string(),
                        )
                    } else {
                        let current_scripts = scripts.list().await;
                        let creds = LlmCredentials {
                            provider: &cfg.llm_provider,
                            gemini_key: &cfg.llm_api_key,
                            claude_key: &cfg.claude_api_key,
                            claude_model: &cfg.claude_model,
                        };
                        match analyze_incoming_with_ai(
                            &http,
                            &creds,
                            text,
                            &user_label,
                            &[],
                            &current_scripts,
                            &cfg.reply_mode,
                            &cfg.ai_system_prompt,
                            &cfg.fallback_text,
                            cfg.anti_jailbreak_enabled,
                            &cfg.security_reply_text,
                        )
                        .await
                        {
                            Ok(res) => {
                                if let Some(reply) = res.final_reply {
                                    (
                                        reply,
                                        res.matched_script_id,
                                        Some(res.confidence),
                                        format!("ИИ ({})", res.reply_mode_used),
                                    )
                                } else {
                                    (
                                        cfg.fallback_text.clone(),
                                        None,
                                        None,
                                        "Отправлен fallback".to_string(),
                                    )
                                }
                            }
                            Err(e) => (
                                cfg.fallback_text.clone(),
                                None,
                                None,
                                format!("Ошибка ИИ-роутера: {e}"),
                            ),
                        }
                    };

                    if cfg.reply_delay_sec > 0 {
                        tokio::time::sleep(std::time::Duration::from_secs(cfg.reply_delay_sec)).await;
                    }
                    let send_url = format!(
                        "https://api.telegram.org/bot{}/sendMessage",
                        cfg.bot_token.trim()
                    );
                    let _ = http
                        .post(&send_url)
                        .json(&json!({
                            "chat_id": chat_id,
                            "text": reply_text
                        }))
                        .send()
                        .await;

                    let _ = app_handle.emit(
                        "bot-log",
                        BotLogEvent {
                            timestamp: format!("update#{}", offset - 1),
                            user: user_label,
                            message: text.to_string(),
                            matched_script,
                            confidence,
                            status,
                        },
                    );
                }
            }
        });

        Ok(())
    }
}
