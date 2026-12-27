# Rust Basics: Variables, Types, Functions and Control Flow

## 1. Variables are immutable by default

A variable is declared with `let`. Unlike `let` in JavaScript, it cannot be reassigned unless you ask for that:

```rust
fn main() {
    let count = 1;
    let mut total = 10;

    total += count;
    println!("{total}");
}
```

`count` is **immutable**. `total` is marked `mut`, so it may change. Writing `count = 2;` stops the build with `error[E0384]: cannot assign twice to immutable variable`.

This looks strict, but it helps you read code. When you see a binding without `mut`, you know its value is the same at the bottom of the scope as at the top. In JavaScript, `const` fixes the binding but still lets you push into an array; in Rust an immutable binding does not let you change the vector it owns either.

> **Common mistake:** adding `mut` to every variable to silence the compiler. Add it only where a value really changes. The compiler warns about a `mut` you never use.

## 2. Shadowing and constants

You may declare a new variable with the same name as an earlier one. This is called **shadowing**:

```rust
let input = "42";
let input: i32 = input.parse().unwrap();
let input = input * 2;
```

Each `let` creates a new binding, so even the type may change. It is handy when a value goes through steps and you do not want names like `input_str` and `input_num`. `unwrap` means "give me the value or stop the program"; topic 6 shows better choices.

```predict
{"question":"What does this program print?","code":"fn main() {\n    let x = 5;\n    let x = x + 1;\n\n    {\n        let x = x * 2;\n        println!(\"inner {x}\");\n    }\n\n    println!(\"outer {x}\");\n}","options":["inner 12, then outer 6","inner 12, then outer 12","inner 10, then outer 5","A compile error: x is declared twice"],"answer":0,"explanation":"The second let shadows x with 6. Inside the braces a third x shadows it with 12, and that binding ends at the closing brace, so the outer x is still 6."}
```

Shadowing is not mutation. A shadow that lives in an inner block disappears when the block ends.

A **constant** is different again. It is declared with `const`, always needs a type, must be computable at compile time and may sit outside any function. The sample app keeps its title limit this way:

```rust
pub const MAX_TITLE: usize = 120;
```

## 3. Scalar types

Every value has a type that is known at compile time. Usually the compiler **infers** it, and you write it only where there is a choice to make.

| Kind | Types | Default | Example |
|---|---|---|---|
| Signed integer | `i8` to `i128`, `isize` | `i32` | `-7` |
| Unsigned integer | `u8` to `u128`, `usize` | none | `200u8` |
| Floating point | `f32`, `f64` | `f64` | `3.5` |
| Boolean | `bool` | | `true` |
| Character | `char` | | `'é'` |

The number is the width in bits. `usize` is as wide as a pointer and is used for lengths and indexes. A `char` uses single quotes, takes four bytes and holds one Unicode scalar value. Text in double quotes is a different type, `&str`.

JavaScript has one `number` type; Python integers grow without limit. Rust makes you pick a size, and that choice has consequences, as the next section shows.

Integer division drops the fraction: `7 / 2` is `3`, and `7.0 / 2.0` is `3.5`. The remainder operator `%` keeps the sign of the left side, so `-7 % 2` is `-1`, while Python would give `1`.

Floating point behaves as it does in JavaScript and Python, because all three follow the same IEEE 754 standard. `0.1 + 0.2 == 0.3` is `false`. To compare results of calculations, check that the difference is small:

```rust
let sum: f64 = 0.1 + 0.2;
let close = (sum - 0.3).abs() < 1e-9;    // true
```

For money, store whole cents in an integer instead of fractions in a float.

## 4. Overflow and type conversion

A `u8` holds 0 to 255. What happens one step past the edge?

```predict
{"question":"What happens when you start this with `cargo run`, a debug build?","code":"fn add_one(n: u8) -> u8 {\n    n + 1\n}\n\nfn main() {\n    println!(\"{}\", add_one(255));\n}","options":["It panics: attempt to add with overflow","It prints 0","It prints 256","It prints 255"],"answer":0,"explanation":"Debug builds check integer arithmetic and panic on overflow. A release build does not check by default, and the value would wrap around to 0."}
```

Do not rely on either behaviour. Say what you mean:

```rust
let n: u8 = 255;

println!("{:?}", n.checked_add(1));    // None
println!("{}", n.wrapping_add(1));     // 0
println!("{}", n.saturating_add(1));   // 255
```

Rust also never converts number types for you. Adding an `i32` to an `i64` is a mismatched types error. Convert explicitly:

```rust
let small: i32 = 300;
let big: i64 = i64::from(small);       // always safe
let byte = u8::try_from(small);        // Err: 300 does not fit
let cut = small as u8;                 // 44: silently truncated
```

> **Common mistake:** reaching for `as` everywhere. It never fails, so it can hide lost data. Prefer `from` when the conversion always fits and `try_from` when it may not.

## 5. Tuples and arrays

A **tuple** groups a fixed number of values that may have different types. Take it apart with a pattern, or use `.0`, `.1`:

```rust
let task = (7, "buy milk", false);
let (id, title, done) = task;

println!("{id} {title} {done} {}", task.0);
```

An **array** has a fixed length and a single element type. The length is part of the type:

```rust
let scores: [u32; 3] = [90, 75, 88];
let zeros = [0; 5];

println!("{} {}", scores[0], zeros.len());
```

Reading past the end does not return `undefined`. The program panics, or the compiler rejects it when the index is obviously wrong. `scores.get(10)` returns `None` instead. A JavaScript array that grows corresponds to `Vec`, covered in topic 5.

## 6. Functions

Functions start with `fn`, use `snake_case` names and can be called before they appear in the file. Parameter types are mandatory, and the return type follows `->`:

```rust
fn area(width: u32, height: u32) -> u32 {
    width * height
}

fn greet(name: &str) {
    println!("Hi {name}");
}
```

`greet` returns nothing useful. Its return type is `()`, called the **unit type**, roughly `None` in Python or `void` in TypeScript.

Types in signatures are never inferred. That is a deliberate trade: a signature is a contract, so the compiler can check the body and the callers separately. There are no default or optional parameters either.

## 7. Expressions and statements

Most things in Rust are **expressions**: they produce a value. A block is an expression too, and its value is the last line **without a semicolon**.

```rust
let price = {
    let base = 100;
    base + base / 10
};
```

`price` is `110`. Add a semicolon after the last line and the block's value becomes `()`. The same rule is why `area` above needs no `return`. Use `return` for leaving a function early.

```bughunt
{"question":"This function should add three prices. Which two lines stop it from compiling?","code":"fn total(prices: [i32; 3]) -> i32 {\n    let sum = 0;\n    for p in prices {\n        sum += p;\n    }\n    sum;\n}","bugs":[2,6],"explanation":"sum is changed inside the loop but was declared without mut. The semicolon after the final sum turns the value into a statement, so the function returns () instead of i32.","fix":"let mut sum = 0;\n// and end the function with:\nsum"}
```

## 8. Making decisions with if

`if` needs no parentheses around the condition, and the condition must be a `bool`. There is no truthiness: `if count` or `if name` does not compile, so write `if count != 0` or `if !name.is_empty()`.

Because `if` is an expression, it replaces the ternary operator:

```rust
let open = 3;
let label = if open == 1 { "task" } else { "tasks" };
```

Both branches must produce the same type. For many branches on one value, `match` in topic 4 is clearer than a long chain.

The sample app reads its port from the environment with a type annotation that tells `parse` what to produce, and falls back to 3000:

```rust
let port: u16 = env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(3000);
```

You will understand every piece of that line by topic 9.

## 9. Loops

Rust has three loops. `loop` repeats until you `break`, and `break` can carry a value out:

```rust
let mut attempts = 0;

let result = loop {
    attempts += 1;

    if attempts == 3 {
        break attempts * 10;
    }
};
```

`while` repeats as long as a condition is true. `for` walks over anything that can be iterated, which is what you will use most:

```rust
for i in 0..3 {
    println!("{i}");          // 0 1 2
}

for i in (1..=3).rev() {
    println!("{i}");          // 3 2 1
}

for score in [90, 75, 88] {
    println!("{score}");
}
```

`0..3` excludes the end and `1..=3` includes it. There is no C-style `for (;;)` loop, which removes a whole family of off-by-one errors.

With nested loops, a plain `break` leaves only the inner one. Give the outer loop a **label**, which starts with a single quote, to leave both:

```rust
'search: for row in 0..3 {
    for col in 0..3 {
        if row * col == 2 {
            println!("found at {row},{col}");
            break 'search;       // prints: found at 1,2
        }
    }
}
```

`continue` works the same way: `continue 'search` jumps to the next row. In JavaScript you would use a labelled `break` too; Python has no equivalent and needs a flag or a function with `return`.

> **Common mistake:** writing a `while` loop with a manual index to read a list. `for item in list` is shorter, cannot run past the end and does not need a counter that you might forget to increase.

## 10. Summary

- Bindings are immutable unless declared `mut`; shadowing creates a new binding.
- `const` needs a type and a compile-time value.
- Number types have explicit sizes, and conversion is never implicit.
- Overflow panics in debug builds and wraps in release builds by default; use `checked_`, `wrapping_` or `saturating_` methods.
- The last expression without a semicolon is the value of a block or function.
- `if` conditions must be `bool`, and `if` and `loop` can produce values.
