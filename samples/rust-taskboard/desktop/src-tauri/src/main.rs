// No console window behind the app in Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;

use tauri::Manager;

/// The front end may only send content; Rust decides where it is written.
#[tauri::command]
fn export_tasks(app: tauri::AppHandle, json: String) -> Result<String, String> {
    serde_json::from_str::<serde_json::Value>(&json).map_err(|e| format!("not JSON: {e}"))?;

    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;

    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let path = dir.join("tasks.json");

    fs::write(&path, json).map_err(|e| e.to_string())?;

    Ok(path.display().to_string())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![export_tasks])
        .run(tauri::generate_context!())
        .expect("error while running the desktop app");
}
