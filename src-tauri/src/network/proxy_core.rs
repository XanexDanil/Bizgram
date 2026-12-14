use anyhow::{anyhow, Context, Result};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use tokio::net::TcpStream;

#[derive(Clone, Deserialize, Serialize)]
pub struct ProxyConfig {
    pub local_port: u16,
    pub mode: String,
    pub server: Option<String>,
    pub server_port: Option<u16>,
    pub username: Option<String>,
    pub password: Option<String>,
}

pub struct ProxyManager {
    processes: Arc<DashMap<String, Child>>,
}

impl ProxyManager {
    pub fn new() -> Self {
        Self {
            processes: Arc::new(DashMap::new()),
        }
    }

    fn find_sing_box_binary() -> PathBuf {
        let names: &[&str] = if cfg!(target_os = "windows") {
            &[
                "sing-box-x86_64-pc-windows-msvc.exe",
                "sing-box.exe",
            ]
        } else if cfg!(target_os = "macos") {
            &[
                "sing-box-aarch64-apple-darwin",
                "sing-box-x86_64-apple-darwin",
                "sing-box",
            ]
        } else {
            &["sing-box-x86_64-unknown-linux-gnu", "sing-box"]
        };

        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for n in names {
                    let p = dir.join(n);
                    if p.exists() {
                        return p;
                    }
                    let bp = dir.join("binaries").join(n);
                    if bp.exists() {
                        return bp;
                    }
                }
            }
        }

        for n in names {
            let p = PathBuf::from("src-tauri/binaries").join(n);
            if p.exists() {
                return p;
            }
        }

        PathBuf::from("sing-box")
    }

    pub async fn start_proxy(&self, account_id: &str, cfg: ProxyConfig) -> Result<()> {
        self.stop_proxy(account_id);

        if cfg.mode == "direct" || cfg.local_port == 0 {
            return Ok(());
        }

        let dir = PathBuf::from(format!("../data/accounts/{account_id}"));
        tokio::fs::create_dir_all(&dir).await?;
        let config_path = dir.join("sing-box.json");

        let outbound = match cfg.mode.as_str() {
            "socks" | "http" => {
                let server = cfg
                    .server
                    .clone()
                    .ok_or_else(|| anyhow!("Не указан server для прокси"))?;
                let port = cfg
                    .server_port
                    .ok_or_else(|| anyhow!("Не указан server_port для прокси"))?;
                let mut ob = json!({
                    "type": cfg.mode,
                    "tag": "proxy-out",
                    "server": server,
                    "server_port": port
                });
                if let (Some(u), Some(p)) = (cfg.username.clone(), cfg.password.clone()) {
                    if !u.is_empty() {
                        ob["username"] = json!(u);
                        ob["password"] = json!(p);
                    }
                }
                ob
            }
            _ => json!({ "type": "direct", "tag": "proxy-out" }),
        };

        let sing_box_json = json!({
            "log": { "level": "warn" },
            "inbounds": [
                {
                    "type": "socks",
                    "tag": "local-socks",
                    "listen": "127.0.0.1",
                    "listen_port": cfg.local_port
                }
            ],
            "outbounds": [outbound]
        });

        tokio::fs::write(&config_path, serde_json::to_string_pretty(&sing_box_json)?).await?;

        let bin = Self::find_sing_box_binary();
        let mut cmd = Command::new(&bin);
        cmd.arg("run")
            .arg("-c")
            .arg(&config_path)
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let child = cmd
            .spawn()
            .with_context(|| format!("Не удалось запустить sing-box ({:?})", bin))?;

        self.processes.insert(account_id.to_string(), child);

        let addr = format!("127.0.0.1:{}", cfg.local_port);
        for _ in 0..30 {
            if TcpStream::connect(&addr).await.is_ok() {
                return Ok(());
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }

        Err(anyhow!(
            "sing-box запущен, но порт {} не открылся за 3 секунды",
            cfg.local_port
        ))
    }

    pub fn stop_proxy(&self, account_id: &str) {
        if let Some((_, mut child)) = self.processes.remove(account_id) {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for ProxyManager {
    fn drop(&mut self) {
        for mut entry in self.processes.iter_mut() {
            let _ = entry.value_mut().kill();
            let _ = entry.value_mut().wait();
        }
    }
}
