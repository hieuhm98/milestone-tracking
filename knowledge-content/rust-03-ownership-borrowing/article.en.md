# Ownership and Borrowing

## 1. The problem ownership solves

Every program asks the operating system for memory and must give it back. There are two classic ways to do that. In C you free it yourself, and forgetting leaks memory while freeing twice or too early corrupts it. In JavaScript and Python a **garbage collector** finds unused objects for you, at the cost of extra memory and work at run time.

Rust takes a third way. The compiler follows who is responsible for each value and inserts the cleanup at the right place. If your code could use memory after it is freed, it does not compile.

This system is called **ownership**. It is the part of Rust with no close relative in the languages you know, so take it slowly. It also prevents more than memory bugs: the same rules stop two parts of a program from changing the same data at the same time.

## 2. Stack and heap

A running program keeps data in two areas.

| | Stack | Heap |
|---|---|---|
| What goes there | Values whose size is known at compile time | Data that can grow or whose size is known only at run time |
| Cost | Very cheap: move a pointer | An allocator has to find space |
| Lifetime | Ends when the function returns | Ends when the owner is dropped |
| Examples | `i32`, `bool`, `[u8; 4]` | the text of a `String`, the items of a `Vec` |

A `String` uses both. A small fixed part on the stack holds a pointer, a length and a capacity. The characters live on the heap.

```rust
let n: i32 = 7;                        // entirely on the stack
let title = String::from("buy milk");  // header on the stack, text on the heap
```

In JavaScript you rarely think about this. In Rust it explains why copying a number is free while copying a string is something you have to ask for.

## 3. The three rules of ownership

1. Every value has an **owner**.
2. There is exactly one owner at a time.
3. When the owner goes out of scope, the value is **dropped**.

A scope is usually a pair of braces:

```rust
fn main() {
    let outer = String::from("app");

    {
        let inner = String::from("temp");
        println!("{outer} {inner}");
    } // inner is dropped here and its heap memory is freed

    println!("{outer}");
} // outer is dropped here
```

There is no `free` call and no pause for a collector. You can tell from the source where each value dies. The same mechanism closes files, releases locks and returns database connections to a pool, which Python does with `with` blocks.

## 4. Moves

What does assignment do with a heap value?

```predict
{"question":"What happens when you run this?","code":"fn main() {\n    let a = String::from(\"task\");\n    let b = a;\n\n    println!(\"{a} {b}\");\n}","options":["It fails to compile because a was moved","It prints: task task","It prints an empty string, then task","It compiles, then crashes on freeing twice"],"answer":0,"explanation":"let b = a moves ownership of the String to b. The compiler no longer lets you read a, and reports error E0382: borrow of moved value."}
```

In JavaScript or Python, `b = a` gives you two names for one object. Rust cannot allow two owners: both would try to free the same text. So the value **moves**. Only the small stack part is copied, and `a` becomes unusable.

A move is cheap however long the string is. It is a transfer of responsibility, not a copy of the data.

You may give a moved variable a new value if it is `mut`, and then use it again.

> **Common mistake:** thinking the data was erased by the move. Nothing happens to the heap; the compiler simply refuses to let the old name be used.

## 5. Clone and Copy

If you really want two independent strings, ask for it:

```rust
let a = String::from("task");
let b = a.clone();

println!("{a} {b}");
```

`clone` duplicates the heap data. Because it is written out, you can see where a program spends memory.

Small types that live entirely on the stack are **Copy**: assigning them duplicates the bits and the original stays usable.

```rust
let x = 5;
let y = x;

println!("{x} {y}");
```

| Copy | Not Copy (moved) |
|---|---|
| integers, floats, `bool`, `char` | `String` |
| tuples and arrays made only of Copy types | `Vec<T>`, `HashMap<K, V>` |
| shared references `&T` | mutable references `&mut T` |

A type that owns a resource which must be cleaned up cannot be `Copy`. Your own structs are moved unless you opt in with `#[derive(Clone, Copy)]`, which is allowed only when every field is `Copy`.

## 6. Ownership and functions

Passing a value to a function follows the same rules as assignment:

```rust
fn consume(text: String) {
    println!("{text}");
}

fn main() {
    let title = String::from("buy milk");
    consume(title);
    // title cannot be used here any more
}
```

A function can also hand ownership back through its return value. Doing that for every argument would be tiring, which is why references exist.

```scenario
{"situation":"You write a function that counts the words of a task title. The caller still needs the title afterwards.","choices":[{"label":"fn words(title: &str) -> usize","outcome":"The caller lends the text and keeps using it. String literals work too.","tradeoff":"The function may only read the text, which is all it needs.","verdict":"best"},{"label":"fn words(title: String) -> usize","outcome":"It works, but the caller gives the String away.","tradeoff":"A caller who still needs it must clone, paying for an extra allocation.","verdict":"bad"},{"label":"fn words(title: &String) -> usize","outcome":"The caller keeps the String.","tradeoff":"A literal or a slice cannot be passed without building a String first.","verdict":"ok"}]}
```

A rule of thumb: borrow when you only look, take ownership when you keep the value.

## 7. References and borrowing

A **reference**, written `&`, lets code use a value without owning it. Creating one is called **borrowing**.

```rust
fn length(text: &str) -> usize {
    text.len()
}

fn shout(text: &mut String) {
    text.push('!');
}

fn main() {
    let mut title = String::from("ship it");

    println!("{}", length(&title));
    shout(&mut title);
    println!("{title}");
}
```

`&title` is a **shared** reference: read only. `&mut title` is a **mutable** reference: it may change the value. Both the variable and the borrow must say `mut`, so a change is visible at the call site. A Python function can silently modify a list you pass in; here you can see that it might.

When a reference goes out of use, nothing is dropped, because it never owned anything.

The sample server relies on this. It passes `&email` to the database query, which only needs to read it, and later moves `email` into the response.

## 8. The borrowing rules

At any moment, for one value, you may have:

- any number of shared references `&T`, **or**
- exactly one mutable reference `&mut T`.

And a reference must never outlive the value it points to.

```bughunt
{"question":"Which line does the compiler reject?","code":"fn main() {\n    let mut tasks = vec![String::from(\"milk\")];\n    let first = &tasks[0];\n    tasks.push(String::from(\"eggs\"));\n    println!(\"{first}\");\n}","bugs":[4],"explanation":"first borrows from the vector and is still used on line 5. push needs a mutable borrow and may move the items to new memory, which would leave first pointing at freed space. The compiler reports E0502.","fix":"Print first before pushing, or clone the item: let first = tasks[0].clone();"}
```

The same error in JavaScript or C++ shows up as a stale value or a crash. Rust reports it before the program exists.

A borrow lasts until its **last use**, not until the closing brace. This compiles:

```rust
let mut name = String::from("Lan");
let view = &name;
println!("{view}");          // last use of view
name.push_str(" Anh");       // fine
```

Returning a reference to a local variable is refused as well, since the variable is dropped when the function ends. Return the value itself and let ownership move to the caller.

> **Common mistake:** adding `clone()` until the error disappears. First ask which part of the code should own the data; often reordering two lines is enough.

## 9. Slices

A **slice** is a reference to a part of a collection. `&str` is a string slice, and `&[T]` is a slice of an array or vector.

```rust
let line = String::from("buy milk");
let verb: &str = &line[0..3];          // "buy"

let scores = [90, 75, 88];
let top_two: &[i32] = &scores[..2];    // [90, 75]
```

A function that takes `&str` accepts a literal, a slice and a reference to a `String`, because Rust converts `&String` to `&str` for you. This is called **deref coercion**:

```rust
fn first_word(text: &str) -> &str {
    text.split_whitespace().next().unwrap_or("")
}

let owned = String::from("call mum");

println!("{}", first_word(&owned));       // call
println!("{}", first_word("pay rent"));   // pay
```

The returned word is itself a slice of the argument. Nothing is copied, and the compiler keeps the original alive and unchanged for as long as you use the result.

A slice is a borrow, so the rules above apply: you cannot clear `line` while `verb` is still in use.

String positions are counted in **bytes**, not characters. `"việc".len()` is 6 although you see four letters, and cutting through the middle of a letter panics. Use `chars()` when you mean characters, as the sample does to limit a title:

```rust
if title.chars().count() > MAX_TITLE {
    return Err(TitleError::TooLong);
}
```

The sample's `validate_title` takes `&str`, trims it (the result is a slice of the input, with no copy), and only at the end calls `to_owned()` to give the caller its own `String`. Borrow to inspect, own to keep.

## 10. Summary

- Each value has one owner and is dropped when the owner leaves its scope.
- Assigning or passing a heap value moves it; `clone` copies it on request; `Copy` types are duplicated automatically.
- References borrow without owning: many `&T` or one `&mut T`, never both at once.
- A reference cannot outlive what it points to.
- Slices such as `&str` and `&[T]` borrow part of a collection; string indexes are bytes.
- Prefer `&str` for parameters that are only read.
