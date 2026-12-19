use std::fs;
use std::path::PathBuf;

fn expand_windows_env(raw: &str) -> String {
    let mut out = raw.trim().to_string();
    if out.contains("%USERPROFILE%") {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            out = out.replace("%USERPROFILE%", &profile);
        }
    }
    out
}

#[tauri::command]
pub fn ensure_dir_path(dir_path: String) -> Result<String, String> {
    let expanded = expand_windows_env(&dir_path);
    let path = PathBuf::from(&expanded);
    fs::create_dir_all(&path).map_err(|e| format!("Failed to create directory '{}': {}", expanded, e))?;
    Ok(expanded)
}

#[tauri::command]
pub fn write_text_file_utf8(file_path: String, content: String) -> Result<String, String> {
    let expanded = expand_windows_env(&file_path);
    let path = PathBuf::from(&expanded);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create parent directory for '{}': {}", expanded, e))?;
    }
    fs::write(&path, content.as_bytes())
        .map_err(|e| format!("Failed to write text file '{}': {}", expanded, e))?;
    Ok(expanded)
}
