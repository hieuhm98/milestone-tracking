//! Types both sides of the wire agree on: the server, the web app and the desktop app all use these.

use serde::{Deserialize, Serialize};

pub const MAX_TITLE: usize = 120;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Task {
    pub id: i64,
    pub title: String,
    pub done: bool,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct NewTask {
    pub title: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct UpdateTask {
    pub title: Option<String>,
    pub done: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Credentials {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthResponse {
    pub token: String,
    pub email: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ErrorBody {
    pub error: String,
}

#[derive(Debug, PartialEq, thiserror::Error)]
pub enum TitleError {
    #[error("title must not be empty")]
    Empty,
    #[error("title must be at most {MAX_TITLE} characters")]
    TooLong,
}

/// Trims a title and checks its length. The front end and the server run the same rule.
pub fn validate_title(raw: &str) -> Result<String, TitleError> {
    let title = raw.trim();

    if title.is_empty() {
        return Err(TitleError::Empty);
    }

    if title.chars().count() > MAX_TITLE {
        return Err(TitleError::TooLong);
    }

    Ok(title.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_and_accepts() {
        assert_eq!(validate_title("  buy milk "), Ok("buy milk".to_string()));
    }

    #[test]
    fn rejects_blank_and_long() {
        assert_eq!(validate_title("   "), Err(TitleError::Empty));
        assert_eq!(validate_title(&"é".repeat(121)), Err(TitleError::TooLong));
    }
}
