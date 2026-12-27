# Structs, Enums and Pattern Matching

## 1. Why your own types matter

So far you have used numbers, strings, tuples and arrays. Real programs talk about tasks, users and errors. Rust gives you two tools to describe them:

- a **struct** says "a value has all of these parts"
- an **enum** says "a value is exactly one of these cases"

In JavaScript you would use object literals and a `type` string field; in Python, classes or dataclasses. The difference is that the Rust compiler knows every field and every case, and checks that you handle them.

A good type makes a wrong program hard to write. If a user cannot exist without an email, the type should not allow one. If a request can fail in five ways, the type should list five ways. You then spend less code checking for situations that can never happen, and the reader learns the rules from the definition.

## 2. Defining and creating structs

The sample app's central type is a struct:

```rust
pub struct Task {
    pub id: i64,
    pub title: String,
    pub done: bool,
    pub created_at: String,
}
```

`pub` makes the struct and each field visible outside its module. You create a value by naming every field. There is no half-built object with `undefined` properties.

```rust
let title = String::from("buy milk");

let task = Task {
    id: 1,
    title,                       // shorthand for title: title
    done: false,
    created_at: String::from("2026-01-05T09:00:00Z"),
};

let finished = Task { done: true, ..task };
```

The `..task` part is **struct update syntax**: take the other fields from `task`. It follows ownership rules, so the two `String` fields move into `finished`.

```bughunt
{"question":"Which two lines stop this from compiling?","code":"struct Task { title: String, done: bool }\nfn main() {\n    let task = Task { title: \"milk\", done: false };\n    task.done = true;\n    println!(\"{}\", task.title);\n}","bugs":[3,4],"explanation":"Line 3 gives a &str where the field is a String (E0308). Line 4 changes a field of a binding that is not mut (E0594). Mutability belongs to the whole binding, not to single fields.","fix":"let mut task = Task { title: \"milk\".to_string(), done: false };"}
```

Two other shapes exist. A **tuple struct** has unnamed fields; the sample uses `pub struct AuthUser(pub i64);` so that a user id cannot be confused with any other number. A **unit struct** has no fields at all.

## 3. Methods with impl

Data is declared in the struct. Behaviour goes in an `impl` block:

```rust
struct Counter {
    hits: u32,
}

impl Counter {
    fn new() -> Self {
        Self { hits: 0 }
    }

    fn get(&self) -> u32 {
        self.hits
    }

    fn bump(&mut self) {
        self.hits += 1;
    }
}

let mut counter = Counter::new();
counter.bump();
println!("{}", counter.get());
```

The first parameter says how the method uses the value:

| Receiver | Meaning | After the call |
|---|---|---|
| `&self` | read | you still have it |
| `&mut self` | change | you still have it, modified |
| `self` | consume | it has moved |

`Self` means "the type of this impl". A function without `self`, such as `new`, is an **associated function**, called with `::`. Rust has no constructors: `new` is only a naming habit.

## 4. Printing and comparing: derive

A new struct cannot be printed or compared until you say so. **Derive** asks the compiler to write the obvious code:

```rust
#[derive(Debug, Clone, PartialEq)]
struct Point {
    x: i32,
    y: i32,
}

let a = Point { x: 1, y: 2 };
let b = a.clone();

println!("{a:?}");          // Point { x: 1, y: 2 }
println!("{}", a == b);     // true
```

`Debug` enables `{:?}` for developers, `Clone` adds `.clone()` and `PartialEq` adds `==`. In the sample, `Task` also derives `Serialize` and `Deserialize`, which turn it into JSON and back; that belongs to topic 12. Traits are explained in topic 7.

> **Common mistake:** printing a struct with `{}` and getting ``error[E0277]: `Point` doesn't implement `std::fmt::Display` ``. Use `{:?}` after deriving `Debug`.

## 5. Enums that carry data

An enum lists the possible cases, called **variants**. Unlike an enum in most languages, each variant can carry its own data:

```rust
enum Command {
    Add(String),
    Finish { id: i64 },
    List,
}

let next = Command::Add(String::from("buy milk"));
```

The sample describes everything that can go wrong with a title, and with a request, as enums:

```rust
pub enum TitleError {
    Empty,
    TooLong,
}
```

`ApiError` has variants such as `BadRequest(String)`, `NotFound` and `EmailTaken`. A function that returns it cannot fail in a way that is not on the list.

## 6. Option instead of null

Rust has no `null`. A value that may be absent has the type `Option<T>`, an ordinary enum from the standard library:

```rust
enum Option<T> {
    Some(T),
    None,
}
```

`UpdateTask` uses it so a client can change one field and leave the other alone:

```rust
pub struct UpdateTask {
    pub title: Option<String>,
    pub done: Option<bool>,
}
```

An `Option<i32>` is not an `i32`, so you cannot add to it by accident. You must first decide what `None` means:

```rust
let page: Option<u32> = None;

let shown = page.unwrap_or(1);                 // 1
let next = page.map(|p| p + 1);                // None
let checked = page.ok_or("page is missing");   // Err(..)
```

> **Common mistake:** calling `unwrap()` to get the value out. On `None` it panics. It is acceptable in tests and quick experiments, not in a server handling requests.

## 7. match

`match` compares a value with **patterns**, from top to bottom, and runs the first arm that fits. Patterns can take data out of a variant:

```rust
match next {
    Command::Add(title) => println!("add {title}"),
    Command::Finish { id } if id > 0 => println!("finish {id}"),
    Command::Finish { .. } => println!("bad id"),
    Command::List => println!("list"),
}
```

```predict
{"question":"The second and third ranges both include 3. What is printed?","code":"fn main() {\n    let open = 3;\n\n    let label = match open {\n        0 => \"none\",\n        1..=3 => \"few\",\n        3..=9 => \"several\",\n        _ => \"many\",\n    };\n\n    println!(\"{label}\");\n}","options":["few","several","It fails to compile: the patterns overlap","few, then several"],"answer":0,"explanation":"Arms are tried from top to bottom and only the first match runs. The compiler warns about the shared endpoint but builds the program."}
```

A `match` must be **exhaustive**: every possible value needs an arm. Leave a variant out and you get error E0004. `_` catches everything else, and `|` joins alternatives.

`match` is also an expression. The sample turns an error into a status code this way:

```rust
let status = match &self {
    Self::BadRequest(_) => StatusCode::BAD_REQUEST,
    Self::BadCredentials | Self::Unauthorized => StatusCode::UNAUTHORIZED,
    Self::NotFound => StatusCode::NOT_FOUND,
    Self::EmailTaken => StatusCode::CONFLICT,
    Self::Internal(err) => {
        tracing::error!("{err:#}");
        StatusCode::INTERNAL_SERVER_ERROR
    }
};
```

Matching on `&self` borrows, so the error is not consumed and can still be turned into a message afterwards.

## 8. if let and let else

When only one case interests you, a full `match` is noisy. **`if let`** runs a block if the pattern fits:

```rust
let nickname = Some("Lan");

if let Some(name) = nickname {
    println!("hi {name}");
} else {
    println!("hi there");
}
```

**`let else`** is the opposite shape: bind the value, or leave. The `else` block must leave with `return`, `break`, `continue` or a panic:

```rust
fn show(raw: &str) {
    let Ok(id) = raw.parse::<i64>() else {
        println!("not a number");
        return;
    };

    println!("task {id}");
}
```

The successful path stays unindented, like a guard clause in JavaScript. For a yes or no answer there is also the `matches!` macro:

```rust
let is_add = matches!(next, Command::Add(_));
```

## 9. Modelling state with types

The choice between a struct and an enum decides which mistakes are possible.

```scenario
{"situation":"A task can be open, in progress with an assignee, or done with a finish date. You are designing the Rust type.","choices":[{"label":"An enum, each variant holding its own data","outcome":"An open task has no assignee and no date, because those fields do not exist there.","tradeoff":"Reading the data takes a match, and adding a state means updating every match.","verdict":"best"},{"label":"A struct with two Option fields and a done flag","outcome":"It works while every caller keeps the fields consistent.","tradeoff":"A done task without a date, or an open one with it, can be built and must be checked at run time.","verdict":"ok"},{"label":"A struct with a status String","outcome":"Easy to write and easy to mistype.","tradeoff":"A value like \"Done\" or \"dnoe\" compiles and fails only in behaviour.","verdict":"bad"}]}
```

The web page of the sample does this on a small scale: the stored token is an `Option<String>`, and one `match` chooses between the task board and the sign-in form. There is no way to show the board without a token.

```rust
match token.get() {
    Some(current) => view! { <Board token=current session=token /> }.into_any(),
    None => view! { <SignIn session=token /> }.into_any(),
}
```

Do not worry about the `view!` part yet; topic 16 covers it.

## 10. Summary

- A struct groups fields that exist together; an enum is one of several variants, each with its own data.
- `impl` adds methods; `&self`, `&mut self` and `self` say whether they read, change or consume.
- `derive` provides `Debug`, `Clone`, `PartialEq` and more.
- `Option<T>` replaces null, and the compiler makes you handle `None`.
- `match` is exhaustive and runs the first arm that fits; `if let` and `let else` are shorter forms.
- Choose types that make impossible states impossible to build.
