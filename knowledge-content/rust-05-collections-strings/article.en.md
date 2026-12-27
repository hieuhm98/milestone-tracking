# Collections and Strings

## 1. Three collections you will use every day

Almost every program keeps a group of values: a list of tasks, a line of text, a table of settings. JavaScript gives you arrays, strings and objects. Rust's standard library gives you `Vec<T>`, `String` and `HashMap<K, V>`.

| Need | JavaScript | Python | Rust |
|---|---|---|---|
| Ordered list | `Array` | `list` | `Vec<T>` |
| Text | `string` | `str` | `String` and `&str` |
| Lookup by key | `Map` / object | `dict` | `HashMap<K, V>` |

All three store their contents on the heap, so they can grow while the program runs. Each one owns what it holds: when the collection goes out of scope, every element inside is dropped with it. The ownership and borrowing rules from the earlier topic still apply, and here you will feel them for the first time in ordinary code.

## 2. Vec: a growable list

A `Vec<T>` holds any number of values of one type `T`. Create an empty one with `Vec::new()`, or use the `vec!` macro when you already know the values.

```rust
fn main() {
    let mut titles: Vec<String> = Vec::new();
    titles.push(String::from("buy milk"));
    titles.push(String::from("write report"));

    let scores = vec![90, 75, 82];

    println!("{} titles, {} scores", titles.len(), scores.len());

    let last = titles.pop(); // Option<String>
    println!("{last:?}");
}
```

The program prints `2 titles, 3 scores` and then `Some("write report")`. `pop` returns an `Option` because the vector may be empty.

The methods you will reach for most:

| Method | What it does | Cost |
|---|---|---|
| `push(x)` | appends at the end | cheap |
| `pop()` | removes the last element | cheap |
| `insert(i, x)` | inserts at position `i` | shifts everything after `i` |
| `remove(i)` | removes and returns element `i` | shifts everything after `i` |
| `retain(f)` | keeps only elements where `f` is true | one pass |
| `sort()` | sorts in place | n log n |

A vector must be declared `mut` before you can change it. This differs from JavaScript, where a `const` array can still be pushed to.

## 3. Reading and changing elements safely

There are two ways to read by position. `v[i]` gives you the element and **panics** (stops the current thread with an error) when `i` is out of range. `v.get(i)` returns `Option<&T>`, so you decide what a missing element means.

```predict
{"question":"What happens when this program runs?","code":"fn main() {\n    let v = vec![10, 20, 30];\n\n    println!(\"{:?}\", v.get(3));\n    println!(\"{}\", v[3]);\n}","options":["It prints None, then panics","It prints undefined twice","It panics on the first println","It does not compile"],"answer":0,"explanation":"get returns None for an index that does not exist, so the first line prints normally. Indexing with v[3] has no way to say missing, so it panics at run time."}
```

```rust
fn main() {
    let v = vec![10, 20, 30];

    match v.get(5) {
        Some(x) => println!("found {x}"),
        None => println!("no element there"),
    }
}
```

Use `v[i]` when an invalid index would be a bug in your own code. Use `get` when the index comes from a user, a file or the network.

Borrowing matters here. A reference to an element borrows the whole vector, because `push` may move all the elements to a bigger block of memory and leave the old reference pointing at nothing.

```rust
fn main() {
    let mut v = vec![1, 2, 3];
    let first = v[0]; // copies the number, no borrow remains

    v.push(4);
    println!("{first} {v:?}");
}
```

If you write `let first = &v[0];` instead and use `first` after the `push`, the compiler rejects the program with error E0502.

> **Common mistake:** holding a reference into a vector and then changing the vector. Copy or clone the value you need, or finish using the reference before you modify.

## 4. String and &str

Rust has two main text types, and this surprises every newcomer.

- `String` is an owned, growable buffer on the heap. You can append to it.
- `&str` (a string slice) is a borrowed view of UTF-8 bytes that live somewhere else: inside a `String`, or inside the program binary for a literal such as `"hello"`.

```rust
fn shout(text: &str) -> String {
    text.to_uppercase()
}

fn main() {
    let owned: String = String::from("hello");
    let literal: &str = "world";

    println!("{}", shout(&owned)); // &String is accepted as &str
    println!("{}", shout(literal));
    println!("{owned}");           // still usable: we only lent it
}
```

A function that only reads text should take `&str`. Callers can then pass a literal, a `&String` or a slice, without giving up ownership or allocating a copy. Return a `String` when the function creates new text.

```scenario
{"situation":"You write a function that counts the words in a task title. It only reads the title, and callers have both String values and literals. Which signature do you choose?","choices":[{"label":"fn count(title: &str) -> usize","outcome":"Literals, &String and slices all work, and the caller keeps ownership.","tradeoff":"The function cannot store the text for later without copying it.","verdict":"best"},{"label":"fn count(title: String) -> usize","outcome":"The caller must hand over the String or clone it before every call.","tradeoff":"Simple to write, but it costs an allocation or the caller's value.","verdict":"bad"},{"label":"fn count(title: &String) -> usize","outcome":"Borrowing works, but a literal must first be turned into a String.","tradeoff":"No benefit over &str, and Clippy warns about it.","verdict":"ok"}]}
```

To turn a `&str` into a `String`, use `to_string()`, `to_owned()` or `String::from`. All three do the same job here.

## 5. UTF-8: bytes, chars and why there is no s[0]

A Rust string is always valid UTF-8. A character may take from one to four bytes, so `len()` counts **bytes**, not characters.

```predict
{"question":"What does this program print?","code":"fn main() {\n    let s = \"Việt\";\n\n    println!(\"{} {}\", s.len(), s.chars().count());\n}","options":["4 4","6 4","8 4","4 6"],"answer":1,"explanation":"V, i and t take one byte each. The letter ệ takes three bytes in UTF-8, so there are 6 bytes but only 4 chars."}
```

Because of this, `s[0]` does not compile: a byte position is not the same as a character position. JavaScript lets you write `s[0]`, but it indexes UTF-16 units and can return half of an emoji.

```rust
fn main() {
    let s = "Việt";

    println!("{:?}", s.chars().next());   // Some('V')
    println!("{:?}", s.chars().nth(2));   // Some('ệ')

    for (byte_index, ch) in s.char_indices() {
        println!("{byte_index}: {ch}");
    }

    println!("{:?}", s.get(0..3));        // None: byte 3 is inside ệ
}
```

You can slice with a byte range such as `&s[0..2]`, but the program panics if a boundary falls in the middle of a character. `s.get(range)` returns `None` instead.

> **Common mistake:** checking a length limit with `len()`. A Vietnamese title of 50 characters can be far longer than 50 bytes. Count with `chars().count()`.

A `char` is one Unicode scalar value. What a reader sees as one letter can be two of them when the accent is stored separately, so even `chars().count()` is an approximation of visible letters.

## 6. Building and cutting strings

Append with `push_str` for text and `push` for a single `char`. To combine several values, `format!` is usually the clearest choice and it takes no ownership of its arguments.

```rust
fn main() {
    let mut path = String::from("/api");
    path.push('/');
    path.push_str("tasks");

    let id = 7;
    let url = format!("{path}/{id}");

    println!("{url}");
}
```

The `+` operator also works, but `a + &b` moves `a` into the result, which often confuses beginners.

Most cleaning methods return a slice of the original, so they do not allocate:

```rust
fn main() {
    let header = "Bearer abc123";
    let line = "  milk, bread ,eggs  ";

    if let Some(token) = header.strip_prefix("Bearer ") {
        println!("token = {token}");
    }

    let items: Vec<&str> = line.split(',').map(str::trim).collect();
    println!("{items:?}");

    let port: Result<u16, _> = "3000".parse::<u16>();
    println!("{port:?}");
}
```

`trim`, `strip_prefix` and `split` hand back `&str` slices. `to_lowercase` and `replace` must produce different text, so they return a new `String`.

## 7. HashMap: look things up by key

A `HashMap<K, V>` stores pairs of key and value. It is not in the prelude, so import it first.

```rust
use std::collections::HashMap;

fn main() {
    let mut owners: HashMap<String, u32> = HashMap::new();

    owners.insert("an".to_string(), 2);
    owners.insert("binh".to_string(), 5);

    let old = owners.insert("an".to_string(), 3); // replaces the value
    println!("{old:?}");                          // Some(2)

    println!("{:?}", owners.get("binh"));         // Some(5)
    println!("{:?}", owners.get("chi"));          // None
}
```

`get` returns `Option<&V>`, so a missing key can never be silently treated as `undefined`. Inserting a `String` moves it into the map.

To update a value that may not exist yet, use the `entry` API. It looks up the key once and gives you a mutable reference.

```rust
use std::collections::HashMap;

fn main() {
    let text = "todo done todo todo";
    let mut counts: HashMap<&str, u32> = HashMap::new();

    for word in text.split_whitespace() {
        *counts.entry(word).or_insert(0) += 1;
    }

    println!("{counts:?}");
}
```

The order of iteration is **not** specified and can change between runs, unlike a JavaScript `Map`, which remembers insertion order. If you need sorted keys, use `BTreeMap`. If you only need to know whether a value is present, use `HashSet`.

## 8. Iterating: iter, iter_mut, into_iter

How you write the `for` loop decides whether you borrow or consume the collection.

| Loop | Method | Item type | Vector afterwards |
|---|---|---|---|
| `for x in &v` | `v.iter()` | `&T` | still usable |
| `for x in &mut v` | `v.iter_mut()` | `&mut T` | still usable, maybe changed |
| `for x in v` | `v.into_iter()` | `T` | moved, gone |

```rust
fn main() {
    let mut prices = vec![10, 20, 30];

    for p in &mut prices {
        *p += 1;
    }

    let doubled: Vec<i32> = prices.iter().map(|p| p * 2).collect();

    println!("{prices:?} {doubled:?}");
}
```

`map` and `filter` are lazy: they do nothing until something such as `collect`, `sum` or a `for` loop consumes them. `collect` can build many kinds of collection, so you normally tell it which one with a type annotation.

The compiler also stops you from changing a vector while you loop over it:

```bughunt
{"question":"This program should add bread when the list contains milk. Which line will the compiler reject?","code":"fn main() {\n    let mut list = vec![String::from(\"milk\")];\n    for item in &list {\n        if item == \"milk\" {\n            list.push(String::from(\"bread\"));\n        }\n    }\n}","bugs":[5],"explanation":"The loop holds a shared borrow of list until it ends, and push needs a mutable borrow. The compiler reports E0502.","fix":"let found = list.iter().any(|item| item == \"milk\");\n\nif found {\n    list.push(String::from(\"bread\"));\n}"}
```

In JavaScript the same code runs, and mistakes of this kind show up later as strange results. Here they are caught before the program starts.

## 9. Collections in the taskboard

The sample project `taskboard` uses these types everywhere. The shared crate validates a title by borrowing the raw text and returning an owned, cleaned copy:

```rust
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
```

Notice the sequence: `trim` produces a slice without copying, the two checks read it, and only a valid title is turned into a `String`.

On the server, database rows become a list of tasks with one line: `rows.into_iter().map(to_task).collect()`. `into_iter` consumes the rows, so their strings are moved into the tasks instead of being cloned.

In the web front end, the task list is a `Vec<Task>`. Deleting uses `retain`, and updating finds the matching element through `iter_mut`:

```rust
list.retain(|t| t.id != id);

if let Some(slot) = list.iter_mut().find(|t| t.id == id) {
    *slot = updated;
}
```

These two snippets come from separate handlers. A new task is added with `list.insert(0, task)`, which shifts every element but keeps the newest one on top. For a personal task list that cost is negligible.

## 10. Key points

- `Vec<T>` is the growable list; `v[i]` panics when out of range, `v.get(i)` returns an `Option`.
- A reference into a collection borrows the whole collection, so you cannot modify it at the same time.
- `String` owns its text; `&str` borrows it. Take `&str` as a parameter and return `String` for new text.
- Strings are UTF-8: `len()` is a byte count, `chars().count()` counts characters, and `s[0]` does not compile.
- `HashMap` has no guaranteed order; `entry(...).or_insert(...)` is the usual way to count or group.
- `iter` lends, `iter_mut` lends for changes, `into_iter` consumes.
