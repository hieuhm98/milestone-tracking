use gloo_net::http::{Request, RequestBuilder, Response};
use serde::de::DeserializeOwned;
use shared::{AuthResponse, Credentials, ErrorBody, NewTask, Task, UpdateTask};

/// Empty for the web build (same origin). The desktop build sets it at compile time.
const BASE: &str = match option_env!("API_BASE") {
    Some(base) => base,
    None => "",
};

fn url(path: &str) -> String {
    format!("{BASE}{path}")
}

fn auth(request: RequestBuilder, token: &str) -> RequestBuilder {
    request.header("Authorization", &format!("Bearer {token}"))
}

async fn read<T: DeserializeOwned>(response: Response) -> Result<T, String> {
    if response.ok() {
        return response.json().await.map_err(|e| e.to_string());
    }

    Err(failure(response).await)
}

async fn failure(response: Response) -> String {
    let status = response.status();

    response
        .json::<ErrorBody>()
        .await
        .map(|b| b.error)
        .unwrap_or_else(|_| format!("request failed ({status})"))
}

pub async fn sign_in(path: &str, body: &Credentials) -> Result<AuthResponse, String> {
    let response = Request::post(&url(path))
        .json(body)
        .map_err(|e| e.to_string())?
        .send()
        .await
        .map_err(|e| e.to_string())?;

    read(response).await
}

pub async fn list(token: &str) -> Result<Vec<Task>, String> {
    let response = auth(Request::get(&url("/api/tasks")), token)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    read(response).await
}

pub async fn create(token: &str, title: String) -> Result<Task, String> {
    let response = auth(Request::post(&url("/api/tasks")), token)
        .json(&NewTask { title })
        .map_err(|e| e.to_string())?
        .send()
        .await
        .map_err(|e| e.to_string())?;

    read(response).await
}

pub async fn set_done(token: &str, id: i64, done: bool) -> Result<Task, String> {
    let response = auth(Request::patch(&url(&format!("/api/tasks/{id}"))), token)
        .json(&UpdateTask { title: None, done: Some(done) })
        .map_err(|e| e.to_string())?
        .send()
        .await
        .map_err(|e| e.to_string())?;

    read(response).await
}

pub async fn remove(token: &str, id: i64) -> Result<(), String> {
    let response = auth(Request::delete(&url(&format!("/api/tasks/{id}"))), token)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if response.ok() {
        return Ok(());
    }

    Err(failure(response).await)
}
