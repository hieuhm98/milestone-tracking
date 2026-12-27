use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use server::{app, connect, AppState};
use tower::ServiceExt;

async fn router() -> axum::Router {
    let db = connect("sqlite::memory:").await.expect("database");

    app(AppState::new(db, "test-secret".into()), None)
}

#[tokio::test]
async fn health_is_public() {
    let request = Request::get("/api/health").body(Body::empty()).unwrap();
    let response = router().await.oneshot(request).await.unwrap();

    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn tasks_need_a_token() {
    let request = Request::get("/api/tasks").body(Body::empty()).unwrap();
    let response = router().await.oneshot(request).await.unwrap();

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}
