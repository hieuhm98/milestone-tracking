//! The one place the front end knows it may be running inside Tauri.

use wasm_bindgen::prelude::*;

#[wasm_bindgen(inline_js = "
export function inTauri() { return Boolean(window.__TAURI__); }
export function invoke(cmd, args) { return window.__TAURI__.core.invoke(cmd, args); }
")]
extern "C" {
    #[wasm_bindgen(js_name = inTauri)]
    pub fn in_tauri() -> bool;

    #[wasm_bindgen(js_name = invoke, catch)]
    async fn invoke(cmd: &str, args: JsValue) -> Result<JsValue, JsValue>;
}

/// Writes the tasks to a file through the desktop shell and returns its path.
pub async fn export(json: &str) -> Result<String, String> {
    let args = js_sys::Object::new();

    js_sys::Reflect::set(&args, &"json".into(), &json.into()).map_err(|_| "bad arguments".to_string())?;

    invoke("export_tasks", args.into())
        .await
        .map(|path| path.as_string().unwrap_or_default())
        .map_err(|e| e.as_string().unwrap_or_else(|| "export failed".into()))
}
