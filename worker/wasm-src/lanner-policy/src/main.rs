use lanner_policy::{decide, router_guard, DecideInput, RouterInput};
use std::process::exit;

const USAGE: &str = "usage: lanner-policy evaluate --file <input.json> [--router]\n  input: one JSON object, or an array of them (decide input, or router input with --router)";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (Some("evaluate"), Some(pos)) = (args.first().map(String::as_str), args.iter().position(|a| a == "--file")) else {
        eprintln!("{USAGE}");
        exit(2);
    };
    let Some(path) = args.get(pos + 1) else {
        eprintln!("{USAGE}");
        exit(2);
    };
    let router = args.iter().any(|a| a == "--router");
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| {
        eprintln!("cannot read {path}: {e}");
        exit(2)
    });
    let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_else(|e| {
        eprintln!("invalid JSON: {e}");
        exit(2)
    });
    let (items, single) = match v {
        serde_json::Value::Array(a) => (a, false),
        o => (vec![o], true),
    };
    let mut out = Vec::new();
    for it in items {
        let r = if router {
            serde_json::from_value::<RouterInput>(it).map(|i| match router_guard(&i) {
                Ok(()) => serde_json::json!({"ok": true}),
                Err(e) => serde_json::json!({"ok": false, "error": e}),
            })
        } else {
            serde_json::from_value::<DecideInput>(it).map(|i| serde_json::to_value(decide(&i)).unwrap())
        };
        match r {
            Ok(v) => out.push(v),
            Err(e) => {
                eprintln!("invalid input: {e}");
                exit(2)
            }
        }
    }
    let res = if single { out.remove(0) } else { serde_json::Value::Array(out) };
    println!("{res}");
}
