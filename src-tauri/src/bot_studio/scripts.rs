use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tokio::sync::RwLock;

#[derive(Serialize, Deserialize, Clone)]
pub struct ManualScript {
    pub id: String,
    pub name: String,
    pub condition_description: String,
    pub response_text: String,
    pub enabled: bool,
}

pub struct ScriptStore {
    path: PathBuf,
    scripts: RwLock<Vec<ManualScript>>,
}

impl ScriptStore {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            scripts: RwLock::new(Vec::new()),
        }
    }

    pub async fn load(&self) -> Result<()> {
        if !self.path.exists() {
            let defaults = vec![
                ManualScript {
                    id: "pricing".to_string(),
                    name: "Тарифы и оплата".to_string(),
                    condition_description: "Пользователь спрашивает про цены, тарифы, стоимость или способы оплаты".to_string(),
                    response_text: "Актуальные тарифы: Базовый — 990 ₽/мес, Про — 2 490 ₽/мес. Оплата картой или по счёту.".to_string(),
                    enabled: true,
                },
                ManualScript {
                    id: "support".to_string(),
                    name: "Связь с поддержкой".to_string(),
                    condition_description: "Пользователь просит связаться с оператором, жалуется на ошибку или проблему".to_string(),
                    response_text: "Передал ваш запрос дежурному специалисту. Опишите проблему одним сообщением, мы ответим в течение 15 минут.".to_string(),
                    enabled: true,
                },
            ];
            self.replace_all(defaults).await?;
            return Ok(());
        }

        let raw = tokio::fs::read_to_string(&self.path).await?;
        let parsed: Vec<ManualScript> = serde_json::from_str(&raw)?;
        let mut guard = self.scripts.write().await;
        *guard = parsed;
        Ok(())
    }

    pub async fn list(&self) -> Vec<ManualScript> {
        self.scripts.read().await.clone()
    }

    pub async fn replace_all(&self, new_scripts: Vec<ManualScript>) -> Result<()> {
        if let Some(parent) = self.path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let serialized = serde_json::to_string_pretty(&new_scripts)?;
        tokio::fs::write(&self.path, serialized).await?;
        let mut guard = self.scripts.write().await;
        *guard = new_scripts;
        Ok(())
    }
}
