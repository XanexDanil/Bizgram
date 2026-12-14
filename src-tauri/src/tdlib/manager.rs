use anyhow::{anyhow, Result};
use dashmap::DashMap;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use tauri::Emitter;
use tokio::sync::mpsc;

use super::ffi;

#[derive(Clone, Serialize)]
pub struct AccountInfo {
    pub account_id: String,
    pub td_client_id: i32,
    pub proxy_port: u16,
    pub auth_state: String,
}

pub struct AccountSession {
    pub account_id: String,
    pub td_client_id: i32,
    pub proxy_port: u16,
    pub db_path: String,
    pub files_path: String,
    pub auth_state: String,
}

#[derive(Clone, Serialize)]
struct TdLibUpdateEvent {
    account_id: String,
    payload: Value,
}

pub struct TdLibManager {
    pub sessions: Arc<DashMap<String, AccountSession>>,
    client_to_account: Arc<DashMap<i32, String>>,
    listener_started: AtomicBool,
    service_bot_username: Arc<RwLock<Option<String>>>,
}

impl TdLibManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(DashMap::new()),
            client_to_account: Arc::new(DashMap::new()),
            listener_started: AtomicBool::new(false),
            service_bot_username: Arc::new(RwLock::new(None)),
        }
    }

    pub fn set_service_bot_username(&self, username: String) {
        let trimmed = username.trim().trim_start_matches('@').to_string();
        if let Ok(mut guard) = self.service_bot_username.write() {
            *guard = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            };
        }
    }

    pub fn ensure_listener_started(&self, app_handle: tauri::AppHandle) {
        if self.listener_started.swap(true, Ordering::SeqCst) {
            return;
        }

        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        std::thread::spawn(move || loop {
            match ffi::td_receive(1.0) {
                Ok(Some(raw)) => {
                    if tx.send(raw).is_err() {
                        break;
                    }
                }
                Ok(None) => {}
                Err(err) => {
                    eprintln!("TDLib td_receive error: {err}");
                    std::thread::sleep(std::time::Duration::from_secs(2));
                }
            }
        });

        let sessions = self.sessions.clone();
        let client_to_account = self.client_to_account.clone();
        let service_bot = self.service_bot_username.clone();

        tauri::async_runtime::spawn(async move {
            while let Some(raw) = rx.recv().await {
                let Ok(payload) = serde_json::from_str::<Value>(&raw) else {
                    continue;
                };
                let Some(client_id) = payload.get("@client_id").and_then(|v| v.as_i64()) else {
                    continue;
                };
                let client_id = client_id as i32;

                let Some(account_id) = client_to_account
                    .get(&client_id)
                    .map(|r| r.value().clone())
                else {
                    continue;
                };

                if payload.get("@type").and_then(|v| v.as_str())
                    == Some("updateAuthorizationState")
                {
                    if let Some(auth_type) = payload
                        .pointer("/authorization_state/@type")
                        .and_then(|v| v.as_str())
                    {
                        if let Some(mut sess) = sessions.get_mut(&account_id) {
                            sess.auth_state = auth_type.to_string();
                        }

                        if auth_type == "authorizationStateReady" {
                            if let Ok(guard) = service_bot.read() {
                                if let Some(bot_username) = guard.as_ref() {
                                    let req = json!({
                                        "@type": "searchPublicChat",
                                        "username": bot_username
                                    });
                                    let _ = ffi::td_send(client_id, &req.to_string());
                                }
                            }
                        }
                    }
                }

                let _ = app_handle.emit(
                    "tdlib-update",
                    TdLibUpdateEvent {
                        account_id,
                        payload,
                    },
                );
            }
        });
    }

    pub async fn start_account(
        &self,
        account_id: String,
        api_id: i32,
        api_hash: String,
        proxy_port: u16,
    ) -> Result<()> {
        if self.sessions.contains_key(&account_id) {
            return Err(anyhow!("Аккаунт '{account_id}' уже запущен"));
        }

        let td_client_id = ffi::td_create_client_id()?;
        let db_path = format!("../data/accounts/{account_id}/tdlib");
        let files_path = format!("../data/accounts/{account_id}/files");
        tokio::fs::create_dir_all(&db_path).await?;
        tokio::fs::create_dir_all(&files_path).await?;

        self.client_to_account
            .insert(td_client_id, account_id.clone());

        self.sessions.insert(
            account_id.clone(),
            AccountSession {
                account_id,
                td_client_id,
                proxy_port,
                db_path: db_path.clone(),
                files_path: files_path.clone(),
                auth_state: "initializing".to_string(),
            },
        );

        if proxy_port > 0 {
            let add_proxy_req = json!({
                "@type": "addProxy",
                "proxy": {
                    "@type": "proxy",
                    "server": "127.0.0.1",
                    "port": proxy_port,
                    "type": { "@type": "proxyTypeSocks5" }
                },
                "enable": true
            });
            ffi::td_send(td_client_id, &add_proxy_req.to_string())?;
        }

        let params_req = json!({
            "@type": "setTdlibParameters",
            "database_directory": db_path,
            "files_directory": files_path,
            "use_file_database": true,
            "use_chat_info_database": true,
            "use_message_database": true,
            "use_secret_chats": false,
            "api_id": api_id,
            "api_hash": api_hash,
            "system_language_code": "ru",
            "device_model": "TG Custom Client",
            "application_version": "0.2.0"
        });
        ffi::td_send(td_client_id, &params_req.to_string())?;

        Ok(())
    }

    pub fn update_proxy(&self, account_id: &str, proxy_port: u16) -> Result<()> {
        let mut sess = self
            .sessions
            .get_mut(account_id)
            .ok_or_else(|| anyhow!("Аккаунт '{account_id}' не найден"))?;
        sess.proxy_port = proxy_port;

        if proxy_port == 0 {
            let disable_req = json!({ "@type": "disableProxy" });
            ffi::td_send(sess.td_client_id, &disable_req.to_string())?;
        } else {
            let add_proxy_req = json!({
                "@type": "addProxy",
                "proxy": {
                    "@type": "proxy",
                    "server": "127.0.0.1",
                    "port": proxy_port,
                    "type": { "@type": "proxyTypeSocks5" }
                },
                "enable": true
            });
            ffi::td_send(sess.td_client_id, &add_proxy_req.to_string())?;
        }
        Ok(())
    }

    pub fn send_to_account(&self, account_id: &str, request_json: &str) -> Result<()> {
        let sess = self
            .sessions
            .get(account_id)
            .ok_or_else(|| anyhow!("Аккаунт '{account_id}' не найден"))?;
        ffi::td_send(sess.td_client_id, request_json)
    }

    pub fn close_account(&self, account_id: &str) -> Result<()> {
        if let Some((_, sess)) = self.sessions.remove(account_id) {
            let close_req = json!({ "@type": "close" });
            let _ = ffi::td_send(sess.td_client_id, &close_req.to_string());
            self.client_to_account.remove(&sess.td_client_id);
        }
        Ok(())
    }

    pub fn list_accounts(&self) -> Vec<AccountInfo> {
        self.sessions
            .iter()
            .map(|entry| {
                let s = entry.value();
                AccountInfo {
                    account_id: s.account_id.clone(),
                    td_client_id: s.td_client_id,
                    proxy_port: s.proxy_port,
                    auth_state: s.auth_state.clone(),
                }
            })
            .collect()
    }
}
