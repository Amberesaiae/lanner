//! Minimal Ethereum JSON-RPC over HTTP. Read-only: nothing here signs or sends a transaction.

use crate::parse_hex;
use crate::receipt::{Log, TxReceipt};
use lanner_types::{Address, Hex};
use serde_json::{json, Value};

#[derive(Debug)]
pub enum RpcError {
    Transport(String),
    Rpc(String),
    Shape(&'static str),
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RpcError::Transport(e) => write!(f, "RPC transport error: {e}"),
            RpcError::Rpc(e) => write!(f, "RPC error: {e}"),
            RpcError::Shape(what) => write!(f, "unexpected RPC response: {what}"),
        }
    }
}

impl std::error::Error for RpcError {}

pub struct Rpc {
    url: String,
}

fn quantity(v: &Value, what: &'static str) -> Result<u64, RpcError> {
    let s = v.as_str().and_then(|s| s.strip_prefix("0x")).ok_or(RpcError::Shape(what))?;
    u64::from_str_radix(s, 16).map_err(|_| RpcError::Shape(what))
}

fn bytes(v: &Value, what: &'static str) -> Result<Vec<u8>, RpcError> {
    v.as_str().and_then(parse_hex).ok_or(RpcError::Shape(what))
}

fn word(v: &Value, what: &'static str) -> Result<[u8; 32], RpcError> {
    bytes(v, what)?.try_into().map_err(|_| RpcError::Shape(what))
}

impl Rpc {
    pub fn new(url: impl Into<String>) -> Rpc {
        Rpc { url: url.into() }
    }

    pub fn call(&self, method: &str, params: Value) -> Result<Value, RpcError> {
        let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        let mut res = ureq::post(&self.url).send_json(&body).map_err(|e| RpcError::Transport(e.to_string()))?;
        let mut v: Value = res.body_mut().read_json().map_err(|e| RpcError::Transport(e.to_string()))?;
        if let Some(err) = v.get("error") {
            return Err(RpcError::Rpc(err.to_string()));
        }
        Ok(v["result"].take())
    }

    pub fn chain_id(&self) -> Result<u64, RpcError> {
        quantity(&self.call("eth_chainId", json!([]))?, "chainId")
    }

    pub fn code(&self, at: &Address) -> Result<Vec<u8>, RpcError> {
        bytes(&self.call("eth_getCode", json!([at.to_lower_hex(), "latest"]))?, "code")
    }

    /// `None` when the node has no receipt for the hash.
    pub fn receipt(&self, tx: &Hex) -> Result<Option<TxReceipt>, RpcError> {
        let r = self.call("eth_getTransactionReceipt", json!([tx.as_str()]))?;
        if r.is_null() {
            return Ok(None);
        }
        let block_number = quantity(&r["blockNumber"], "blockNumber")?;
        let success = quantity(&r["status"], "status")? == 1;
        let logs = r["logs"]
            .as_array()
            .ok_or(RpcError::Shape("logs"))?
            .iter()
            .map(|l| {
                Ok(Log {
                    address: l["address"].as_str().and_then(|s| s.parse().ok()).ok_or(RpcError::Shape("log address"))?,
                    topics: l["topics"]
                        .as_array()
                        .ok_or(RpcError::Shape("topics"))?
                        .iter()
                        .map(|t| word(t, "topic"))
                        .collect::<Result<_, _>>()?,
                    data: bytes(&l["data"], "log data")?,
                })
            })
            .collect::<Result<_, RpcError>>()?;
        Ok(Some(TxReceipt { tx_hash: tx.clone(), block_number, success, logs }))
    }

    pub fn block_timestamp_ms(&self, block: u64) -> Result<u64, RpcError> {
        let b = self.call("eth_getBlockByNumber", json!([format!("0x{block:x}"), false]))?;
        Ok(quantity(&b["timestamp"], "timestamp")? * 1000)
    }

    /// `PayeeRegistry.payoutWalletOf(payee)` as of `block`. `None` for the zero address (not registered).
    pub fn payout_wallet_at(&self, registry: &Address, payee: &Address, block: u64) -> Result<Option<Address>, RpcError> {
        self.address_view(registry, "payoutWalletOf(address)", payee, block)
    }

    /// `SpritePayRouter.registry()` as of `block`: the registry the router actually consulted.
    pub fn router_registry_at(&self, router: &Address, block: u64) -> Result<Option<Address>, RpcError> {
        let data = format!("0x{}", hex::encode(&crate::keccak256(b"registry()")[..4]));
        let out = self.call("eth_call", json!([{ "to": router.to_lower_hex(), "data": data }, format!("0x{block:x}")]))?;
        Ok(word_to_address(&word(&out, "registry()")?))
    }

    /// `PayeeRegistry.rotationNonce(payee)` at latest.
    pub fn rotation_nonce(&self, registry: &Address, payee: &Address) -> Result<u64, RpcError> {
        let out = self.call("eth_call", json!([{ "to": registry.to_lower_hex(), "data": call_with_address("rotationNonce(address)", payee) }, "latest"]))?;
        let w = word(&out, "rotationNonce")?;
        if w[..24].iter().any(|&b| b != 0) {
            return Err(RpcError::Shape("rotationNonce over u64"));
        }
        Ok(u64::from_be_bytes(w[24..].try_into().unwrap_or_default()))
    }

    pub fn payout_wallet_latest(&self, registry: &Address, payee: &Address) -> Result<Option<Address>, RpcError> {
        let out = self.call("eth_call", json!([{ "to": registry.to_lower_hex(), "data": call_with_address("payoutWalletOf(address)", payee) }, "latest"]))?;
        Ok(word_to_address(&word(&out, "payoutWalletOf")?))
    }

    fn address_view(&self, to: &Address, sig: &str, arg: &Address, block: u64) -> Result<Option<Address>, RpcError> {
        let out = self.call("eth_call", json!([{ "to": to.to_lower_hex(), "data": call_with_address(sig, arg) }, format!("0x{block:x}")]))?;
        Ok(word_to_address(&word(&out, "address return")?))
    }
}

fn call_with_address(sig: &str, a: &Address) -> String {
    format!("0x{}{}{}", hex::encode(&crate::keccak256(sig.as_bytes())[..4]), "00".repeat(12), hex::encode(a.0))
}

pub(crate) fn word_to_address(w: &[u8; 32]) -> Option<Address> {
    let mut a = [0u8; 20];
    a.copy_from_slice(&w[12..]);
    (a != [0u8; 20]).then_some(Address(a))
}
