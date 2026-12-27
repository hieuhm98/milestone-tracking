mod api;
mod desktop;

use gloo_storage::{LocalStorage, Storage};
use leptos::{ev::SubmitEvent, prelude::*, task::spawn_local};
use shared::{validate_title, Credentials, Task};

const TOKEN_KEY: &str = "taskboard.token";

fn main() {
    console_error_panic_hook::set_once();
    leptos::mount::mount_to_body(App);
}

#[component]
fn App() -> impl IntoView {
    let token = RwSignal::new(LocalStorage::get::<String>(TOKEN_KEY).ok());

    view! {
        <h1>"Taskboard"</h1>
        {move || match token.get() {
            Some(current) => view! { <Board token=current session=token /> }.into_any(),
            None => view! { <SignIn session=token /> }.into_any(),
        }}
    }
}

#[component]
fn SignIn(session: RwSignal<Option<String>>) -> impl IntoView {
    let email = RwSignal::new(String::new());
    let password = RwSignal::new(String::new());
    let error = RwSignal::new(None::<String>);

    let send = move |path: &'static str| {
        let body = Credentials { email: email.get(), password: password.get() };

        spawn_local(async move {
            match api::sign_in(path, &body).await {
                Ok(auth) => {
                    // Kept simple for the course; see the security lesson for the trade-off.
                    let _ = LocalStorage::set(TOKEN_KEY, &auth.token);
                    session.set(Some(auth.token));
                }
                Err(message) => error.set(Some(message)),
            }
        });
    };

    view! {
        <form on:submit=move |ev: SubmitEvent| {
            ev.prevent_default();
            send("/api/auth/login");
        }>
            <input type="email" placeholder="Email" bind:value=email />
            <input type="password" placeholder="Password" bind:value=password />
            <button type="submit">"Log in"</button>
            <button type="button" on:click=move |_| send("/api/auth/register")>"Register"</button>
        </form>
        <p class="error">{move || error.get()}</p>
    }
}

#[component]
fn Board(token: String, session: RwSignal<Option<String>>) -> impl IntoView {
    let token = StoredValue::new(token);
    let tasks = RwSignal::new(Vec::<Task>::new());
    let title = RwSignal::new(String::new());
    let message = RwSignal::new(None::<String>);

    spawn_local(async move {
        match api::list(&token.get_value()).await {
            Ok(list) => tasks.set(list),
            Err(error) => message.set(Some(error)),
        }
    });

    let add = move |ev: SubmitEvent| {
        ev.prevent_default();

        // The same rule the server applies, so the user hears about it without a round trip.
        let value = match validate_title(&title.get()) {
            Ok(value) => value,
            Err(error) => return message.set(Some(error.to_string())),
        };

        spawn_local(async move {
            match api::create(&token.get_value(), value).await {
                Ok(task) => {
                    tasks.update(|list| list.insert(0, task));
                    title.set(String::new());
                    message.set(None);
                }
                Err(error) => message.set(Some(error)),
            }
        });
    };

    let log_out = move |_| {
        LocalStorage::delete(TOKEN_KEY);
        session.set(None);
    };

    let export = move |_| {
        let json = serde_json::to_string_pretty(&tasks.get()).unwrap_or_default();

        spawn_local(async move {
            match desktop::export(&json).await {
                Ok(path) => message.set(Some(format!("Saved to {path}"))),
                Err(error) => message.set(Some(error)),
            }
        });
    };

    view! {
        <form on:submit=add>
            <input type="text" placeholder="What needs doing?" bind:value=title />
            <button type="submit">"Add"</button>
        </form>
        <p class="error">{move || message.get()}</p>
        <ul>
            <For
                each=move || tasks.get()
                key=|task| (task.id, task.done)
                children=move |task| {
                    let Task { id, title, done, .. } = task;

                    let toggle = move |_| {
                        spawn_local(async move {
                            match api::set_done(&token.get_value(), id, !done).await {
                                Ok(updated) => tasks.update(|list| {
                                    if let Some(slot) = list.iter_mut().find(|t| t.id == id) {
                                        *slot = updated;
                                    }
                                }),
                                Err(error) => message.set(Some(error)),
                            }
                        });
                    };
                    let delete = move |_| {
                        spawn_local(async move {
                            match api::remove(&token.get_value(), id).await {
                                Ok(()) => tasks.update(|list| list.retain(|t| t.id != id)),
                                Err(error) => message.set(Some(error)),
                            }
                        });
                    };

                    view! {
                        <li>
                            <input type="checkbox" prop:checked=done on:change=toggle />
                            <span class:done=done>{title}</span>
                            <button on:click=delete>"Delete"</button>
                        </li>
                    }
                }
            />
        </ul>
        <button on:click=log_out>"Log out"</button>
        {desktop::in_tauri().then(|| view! { <button on:click=export>"Export"</button> })}
    }
}
