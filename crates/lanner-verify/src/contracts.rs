//! Prove deployed contracts run our source (plan §7), without trusting the explorer.
//!
//! - [`Artifact::load`] reads a Foundry artifact (`contracts/out/<File>.sol/<Name>.json`).
//! - [`match_code`]: zero immutables in both codes, strip the CBOR metadata tail (its length is the
//!   last 2 bytes), compare; then compare metadata. Full, partial, or no match.
//! - [`standard_json`]: the exact solc input, rebuilt from the artifact's metadata plus the source
//!   files, each checked against the keccak256 the compiler recorded.
//! - [`submit_blockscout`]: Blockscout v2 standard-input verification.
//! - [`forge_commands`]: the fallback commands `deploy-lib.mjs` prints (`verifyCommands`).

use crate::{keccak256, parse_hex};
use lanner_types::Address;
use serde_json::{json, Map, Value};
use std::path::Path;

#[derive(Debug)]
pub struct Artifact {
    pub name: String,
    /// Source key as compiled (e.g. `src/SpritePayRouter.sol`).
    pub source: String,
    pub deployed: Vec<u8>,
    /// `(start, length)` of every immutable slot in the runtime code.
    pub immutables: Vec<(usize, usize)>,
    pub metadata: Value,
}

impl Artifact {
    pub fn load(out_dir: &Path, name: &str) -> Result<Artifact, String> {
        let path = out_dir.join(format!("{name}.sol")).join(format!("{name}.json"));
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        Artifact::parse(name, &text)
    }

    pub fn parse(name: &str, artifact_json: &str) -> Result<Artifact, String> {
        let a: Value = serde_json::from_str(artifact_json).map_err(|e| e.to_string())?;
        let d = &a["deployedBytecode"];
        let deployed = d["object"].as_str().and_then(parse_hex).ok_or("deployedBytecode.object missing")?;
        let mut immutables = Vec::new();
        for refs in d["immutableReferences"].as_object().into_iter().flat_map(Map::values) {
            for r in refs.as_array().ok_or("bad immutableReferences")? {
                let start = r["start"].as_u64().ok_or("bad immutable start")? as usize;
                let len = r["length"].as_u64().ok_or("bad immutable length")? as usize;
                immutables.push((start, len));
            }
        }
        let metadata: Value = match a["rawMetadata"].as_str() {
            Some(raw) => serde_json::from_str(raw).map_err(|e| e.to_string())?,
            None => a["metadata"].clone(),
        };
        let source = metadata["settings"]["compilationTarget"]
            .as_object()
            .and_then(|t| t.iter().find(|(_, v)| v.as_str() == Some(name)).map(|(k, _)| k.clone()))
            .ok_or("metadata.settings.compilationTarget has no entry for the contract")?;
        Ok(Artifact { name: name.to_owned(), source, deployed, immutables, metadata })
    }

    pub fn compiler_version(&self) -> Option<&str> {
        self.metadata["compiler"]["version"].as_str()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Match {
    /// Same code and same metadata hash: same source, byte for byte.
    Full,
    /// Same executable code, different metadata (comments, paths, or settings that don't change code).
    Partial,
    Mismatch,
    /// No code at the address.
    NoCode,
}

/// Split runtime code into (executable part, CBOR metadata). The last 2 bytes are the CBOR length.
pub fn split_metadata(code: &[u8]) -> (&[u8], &[u8]) {
    let n = code.len();
    if n < 2 {
        return (code, &[]);
    }
    let meta = usize::from(code[n - 2]) << 8 | usize::from(code[n - 1]);
    if meta + 2 > n {
        return (code, &[]);
    }
    code.split_at(n - meta - 2)
}

fn zero_immutables(code: &[u8], slots: &[(usize, usize)]) -> Option<Vec<u8>> {
    let mut c = code.to_vec();
    for &(start, len) in slots {
        c.get_mut(start..start + len)?.fill(0);
    }
    Some(c)
}

pub fn match_code(onchain: &[u8], art: &Artifact) -> Match {
    if onchain.is_empty() {
        return Match::NoCode;
    }
    if onchain.len() != art.deployed.len() {
        return Match::Mismatch;
    }
    let (Some(ours), Some(theirs)) = (zero_immutables(&art.deployed, &art.immutables), zero_immutables(onchain, &art.immutables)) else {
        return Match::Mismatch;
    };
    let (our_code, our_meta) = split_metadata(&ours);
    let (their_code, their_meta) = split_metadata(&theirs);
    match (our_code == their_code, our_meta == their_meta) {
        (true, true) => Match::Full,
        (true, false) => Match::Partial,
        _ => Match::Mismatch,
    }
}

/// Solidity standard-JSON input that reproduces the artifact. `root` is the Foundry project dir
/// (source keys like `src/X.sol` are relative to it). Fails if any file differs from what was compiled.
pub fn standard_json(art: &Artifact, root: &Path) -> Result<Value, String> {
    let mut sources = Map::new();
    for (key, meta) in art.metadata["sources"].as_object().ok_or("metadata.sources missing")? {
        let path = root.join(key);
        let content = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        let want = meta["keccak256"].as_str().ok_or("source keccak256 missing")?;
        let got = format!("0x{}", hex::encode(keccak256(content.as_bytes())));
        if !want.eq_ignore_ascii_case(&got) {
            return Err(format!("{key} changed since it was compiled (keccak {got}, compiled {want})"));
        }
        sources.insert(key.clone(), json!({ "content": content }));
    }
    let mut settings = art.metadata["settings"].as_object().cloned().ok_or("metadata.settings missing")?;
    settings.remove("compilationTarget");
    settings.insert("outputSelection".into(), json!({ "*": { "*": ["abi", "evm.bytecode", "evm.deployedBytecode", "metadata"] } }));
    Ok(json!({ "language": art.metadata["language"].as_str().unwrap_or("Solidity"), "sources": sources, "settings": settings }))
}

/// ABI-encode a list of address constructor arguments (the router's `(token, registry)`).
pub fn encode_address_args(args: &[Address]) -> String {
    args.iter().map(|a| format!("{}{}", "00".repeat(12), hex::encode(a.0))).collect()
}

/// The deployment fields `verifyCommands` reads.
pub struct Deployed {
    pub chain_id: u64,
    pub token: Address,
    pub payee_registry: Address,
    pub router: Address,
    pub identity_registry: Address,
}

/// Port of `verifyCommands(d, n)` from `frontend/scripts/deploy-lib.mjs`. Empty without a verifier URL.
pub fn forge_commands(d: &Deployed, verifier_url: &str) -> Vec<String> {
    if verifier_url.is_empty() {
        return Vec::new();
    }
    let base = format!("forge verify-contract --chain-id {} --verifier blockscout --verifier-url {verifier_url}", d.chain_id);
    vec![
        format!("{base} {} src/PayeeRegistry.sol:PayeeRegistry", d.payee_registry),
        format!(
            "{base} {} src/SpritePayRouter.sol:SpritePayRouter --constructor-args $(cast abi-encode \"constructor(address,address)\" {} {})",
            d.router, d.token, d.payee_registry
        ),
        format!("{base} {} src/IdentityRegistry.sol:IdentityRegistry", d.identity_registry),
    ]
}

/// `POST {explorer}/api/v2/smart-contracts/{address}/verification/via/standard-input` (multipart).
/// Returns the explorer's response body. Polling `GET /api/v2/smart-contracts/{address}` is [`is_verified`].
pub fn submit_blockscout(explorer: &str, address: &Address, art: &Artifact, input: &Value, constructor_args_hex: &str) -> Result<String, String> {
    let version = art.compiler_version().ok_or("artifact has no compiler version")?;
    let boundary = format!("lanner{}", hex::encode(&keccak256(input.to_string().as_bytes())[..8]));
    let mut body = String::new();
    let mut field = |name: &str, value: &str, file: Option<&str>| {
        body.push_str(&format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\""));
        if let Some(f) = file {
            body.push_str(&format!("; filename=\"{f}\"\r\nContent-Type: application/json"));
        }
        body.push_str(&format!("\r\n\r\n{value}\r\n"));
    };
    field("compiler_version", &format!("v{version}"), None);
    field("contract_name", &format!("{}:{}", art.source, art.name), None);
    field("license_type", "mit", None);
    field("autodetect_constructor_args", if constructor_args_hex.is_empty() { "true" } else { "false" }, None);
    field("constructor_args", constructor_args_hex, None);
    field("files[0]", &input.to_string(), Some("input.json"));
    body.push_str(&format!("--{boundary}--\r\n"));
    let url = format!("{}/api/v2/smart-contracts/{}/verification/via/standard-input", explorer.trim_end_matches('/'), address.to_lower_hex());
    let mut res = ureq::post(&url)
        .header("Content-Type", &format!("multipart/form-data; boundary={boundary}"))
        .send(body.as_bytes())
        .map_err(|e| e.to_string())?;
    res.body_mut().read_to_string().map_err(|e| e.to_string())
}

/// Whether the explorer reports the contract as verified.
pub fn is_verified(explorer: &str, address: &Address) -> Result<bool, String> {
    let url = format!("{}/api/v2/smart-contracts/{}", explorer.trim_end_matches('/'), address.to_lower_hex());
    let mut res = ureq::get(&url).call().map_err(|e| e.to_string())?;
    let v: Value = res.body_mut().read_json().map_err(|e| e.to_string())?;
    Ok(v["is_verified"].as_bool().unwrap_or(false))
}
