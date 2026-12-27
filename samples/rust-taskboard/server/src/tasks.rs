use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use shared::{validate_title, NewTask, Task, UpdateTask};

use crate::{auth::AuthUser, error::ApiError, AppState};

type Row = (i64, String, bool, String);

fn to_task((id, title, done, created_at): Row) -> Task {
    Task { id, title, done, created_at }
}

pub async fn list(State(state): State<AppState>, AuthUser(user): AuthUser) -> Result<Json<Vec<Task>>, ApiError> {
    let rows: Vec<Row> =
        sqlx::query_as("SELECT id, title, done, created_at FROM tasks WHERE user_id = ? ORDER BY id DESC")
            .bind(user)
            .fetch_all(&state.db)
            .await?;

    Ok(Json(rows.into_iter().map(to_task).collect()))
}

pub async fn create(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<NewTask>,
) -> Result<(StatusCode, Json<Task>), ApiError> {
    let title = validate_title(&body.title)?;
    let created_at = chrono::Utc::now().to_rfc3339();
    let row: Row = sqlx::query_as(
        "INSERT INTO tasks (user_id, title, created_at) VALUES (?, ?, ?) RETURNING id, title, done, created_at",
    )
    .bind(user)
    .bind(title)
    .bind(created_at)
    .fetch_one(&state.db)
    .await?;

    Ok((StatusCode::CREATED, Json(to_task(row))))
}

pub async fn update(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<i64>,
    Json(body): Json<UpdateTask>,
) -> Result<Json<Task>, ApiError> {
    let title = body.title.as_deref().map(validate_title).transpose()?;
    // `user_id` is part of the WHERE clause: someone else's task is simply "not found".
    let row: Option<Row> = sqlx::query_as(
        "UPDATE tasks SET title = COALESCE(?, title), done = COALESCE(?, done)
         WHERE id = ? AND user_id = ? RETURNING id, title, done, created_at",
    )
    .bind(title)
    .bind(body.done)
    .bind(id)
    .bind(user)
    .fetch_optional(&state.db)
    .await?;

    row.map(|r| Json(to_task(r))).ok_or(ApiError::NotFound)
}

pub async fn remove(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<i64>,
) -> Result<StatusCode, ApiError> {
    let done = sqlx::query("DELETE FROM tasks WHERE id = ? AND user_id = ?")
        .bind(id)
        .bind(user)
        .execute(&state.db)
        .await?;

    if done.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }

    Ok(StatusCode::NO_CONTENT)
}
