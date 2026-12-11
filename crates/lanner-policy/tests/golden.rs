use lanner_policy::*;
use serde_json::Value;

fn load(name: &str) -> Vec<Value> {
    let p = format!("{}/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn decide_matches_typescript_oracle() {
    let cases = load("decide.json");
    assert!(cases.len() > 100);
    for c in cases {
        let input: DecideInput = serde_json::from_value(c["input"].clone()).unwrap();
        let got = serde_json::to_value(decide(&input)).unwrap();
        assert_eq!(got, c["expected"], "case: {}", c["name"]);
    }
}

#[test]
fn router_matches_fixtures() {
    for c in load("router.json") {
        let input: RouterInput = serde_json::from_value(c["input"].clone()).unwrap();
        let got = match router_guard(&input) {
            Ok(()) => serde_json::json!({"ok": true}),
            Err(e) => serde_json::json!({"ok": false, "error": e}),
        };
        assert_eq!(got, c["expected"], "case: {}", c["name"]);
    }
}

#[test]
fn evaluate_answers_every_fixture_in_one_batch_and_one_at_a_time() {
    for (file, router) in [("decide.json", false), ("router.json", true)] {
        let cases = load(file);
        let inputs: Vec<Value> = cases.iter().map(|c| c["input"].clone()).collect();
        let expected: Vec<Value> = cases.iter().map(|c| c["expected"].clone()).collect();
        assert_eq!(evaluate(Value::Array(inputs), router).unwrap(), Value::Array(expected));
        assert_eq!(evaluate(cases[0]["input"].clone(), router).unwrap(), cases[0]["expected"]);
    }
    assert!(evaluate(serde_json::json!([{"now": "not a number"}]), false).is_err());
}
