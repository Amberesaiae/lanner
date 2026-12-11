use lanner_policy_wasm::{decide_json, router_guard_json};
use serde_json::Value;

fn load(name: &str) -> Vec<Value> {
    let p = format!("{}/../lanner-policy/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

// Byte-for-byte: the Worker hashes the reply text into the audit chain.
#[test]
fn replies_match_fixture_bytes() {
    for (file, f) in [("decide.json", decide_json as fn(&str) -> Value), ("router.json", router_guard_json)] {
        for c in load(file) {
            let got = f(&c["input"].to_string()).to_string();
            assert_eq!(got, c["expected"].to_string(), "{file}: {}", c["name"]);
        }
    }
}

#[test]
fn bad_input_is_flagged_not_panicked() {
    for s in ["", "{", "null", r#"{"now":-1}"#, r#"{"amount":""}"#] {
        assert!(decide_json(s).get("invalid").is_some(), "{s}");
        assert!(router_guard_json(s).get("invalid").is_some(), "{s}");
    }
}
