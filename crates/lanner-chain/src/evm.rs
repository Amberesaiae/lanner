//! Read-only alloy adapter for Aevum. Today: connect (refusing the wrong chain) and the head
//! block. No keys, no writes. The full `ChainRead` over the deployed contracts is open.

use alloy::providers::{Provider, ProviderBuilder};

use crate::types::ChainError;

/// QDay Aevum testnet.
pub const AEVUM_TESTNET: u64 = 44005;
pub const AEVUM_TESTNET_RPC: &str = "https://rpc-test.qday.info";

pub struct EvmReader {
    provider: Box<dyn Provider>,
    pub chain_id: u64,
}

fn rpc(e: impl std::fmt::Display) -> ChainError {
    ChainError::Rpc(e.to_string())
}

impl EvmReader {
    /// Connect over HTTPS and check `eth_chainId`; a different chain is refused.
    pub async fn connect(url: &str, expected_chain_id: u64) -> Result<Self, ChainError> {
        let provider = ProviderBuilder::new().connect_http(url.parse().map_err(rpc)?);
        let chain_id = provider.get_chain_id().await.map_err(rpc)?;
        if chain_id != expected_chain_id {
            return Err(ChainError::Rpc(format!(
                "wrong chain: {chain_id}, expected {expected_chain_id}"
            )));
        }
        Ok(Self {
            provider: Box::new(provider),
            chain_id,
        })
    }

    pub async fn block_number(&self) -> Result<u64, ChainError> {
        self.provider.get_block_number().await.map_err(rpc)
    }
}
