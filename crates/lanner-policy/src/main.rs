use lanner_policy::evaluate;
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
    match evaluate(v, router) {
        Ok(out) => println!("{out}"),
        Err(e) => {
            eprintln!("invalid input: {e}");
            exit(2)
        }
    }
}
