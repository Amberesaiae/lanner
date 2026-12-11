//! Sign-in for Lanner: the Rust form of `frontend/server/{auth,session}.ts`.
//!
//! * [`siwe`]: EIP-4361 message parsing and EOA signature recovery (`personal_sign`).
//! * [`nonce`]: single-use nonces with a TTL, behind the [`NonceStore`] trait.
//! * [`session`]: `base64url(json).base64url(hmac)` tokens, byte-compatible with `session.ts`.
//! * [`verify_login`]: the whole `POST /api/auth/verify` decision.
//!
//! Nothing here reads the environment or the clock. Secrets and `now` are passed in.

pub mod nonce;
pub mod session;
pub mod siwe;

pub use nonce::{MemNonceStore, NonceStore, NONCE_TTL_MS};
pub use session::{read_cookie, set_cookie, Session, SessionKeys, COOKIE, SESSION_TTL_S};
pub use siwe::SiweMessage;

/// Mirrors the `HttpError` statuses and messages `auth.ts` throws.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum AuthError {
    #[error("{0}")]
    BadRequest(&'static str),
    #[error("{0}")]
    Unauthorized(&'static str),
}

impl AuthError {
    pub fn status(&self) -> u16 {
        match self {
            AuthError::BadRequest(_) => 400,
            AuthError::Unauthorized(_) => 401,
        }
    }
}

pub struct VerifyOptions<'a> {
    pub domain: &'a str,
    pub chain_id: u64,
}

/// Port of `verifyLogin`. Same order of checks, same messages:
/// shape (400), parse (400), domain (401), chain (401), burn the nonce (401), signature and times (401).
/// The nonce is burned before the signature is checked, so a replay fails even if verification would throw.
/// EOA signatures only; [`verify_login_with_wallets`] also accepts contract wallets.
pub fn verify_login(
    nonces: &dyn NonceStore,
    message: &str,
    signature: &str,
    o: &VerifyOptions<'_>,
    keys: &SessionKeys,
    now_ms: u64,
) -> Result<(Session, String), AuthError> {
    let m = admit(nonces, message, signature, o, now_ms)?;
    if m.verify_eoa(signature, now_ms).is_err() {
        return Err(BAD_SIGNATURE);
    }
    Ok(start_session(&m, o, keys, now_ms))
}

/// ERC-1271: asks the contract at `wallet` whether it accepts `signature` over `hash`. An address
/// with no code, or a contract that refuses, is `Ok(false)`; `Err` means the chain could not be asked.
pub trait ContractWallets {
    fn is_valid_signature(
        &self,
        wallet: [u8; 20],
        hash: [u8; 32],
        signature: &[u8],
    ) -> impl core::future::Future<Output = Result<bool, String>> + Send;
}

/// [`verify_login`], plus contract-wallet sign-in: when the signature does not recover to the
/// message's address, the address is asked through ERC-1271 `isValidSignature` over the EIP-191
/// hash of the message. Times are checked either way. A chain that can't be reached is a 401, never a pass.
pub async fn verify_login_with_wallets(
    nonces: &dyn NonceStore,
    message: &str,
    signature: &str,
    o: &VerifyOptions<'_>,
    keys: &SessionKeys,
    now_ms: u64,
    wallets: &impl ContractWallets,
) -> Result<(Session, String), AuthError> {
    let m = admit(nonces, message, signature, o, now_ms)?;
    if m.check_time(now_ms).is_err() {
        return Err(BAD_SIGNATURE);
    }
    if m.verify_eoa(signature, now_ms).is_err() {
        let wallet = siwe::parse_address(&m.address).ok_or(BAD_SIGNATURE)?;
        let raw = siwe::hex_bytes(&signature[2..]).ok_or(BAD_SIGNATURE)?;
        let hash = siwe::personal_hash(&m.to_text());
        if wallets.is_valid_signature(wallet, hash, &raw).await != Ok(true) {
            return Err(BAD_SIGNATURE);
        }
    }
    Ok(start_session(&m, o, keys, now_ms))
}

const BAD_SIGNATURE: AuthError = AuthError::Unauthorized("The signature does not match.");

/// Every check before the signature, in `auth.ts` order, ending with the nonce burn.
fn admit(
    nonces: &dyn NonceStore,
    message: &str,
    signature: &str,
    o: &VerifyOptions<'_>,
    now_ms: u64,
) -> Result<SiweMessage, AuthError> {
    let sig_ok = signature.len() > 2
        && signature.starts_with("0x")
        && signature[2..].bytes().all(|b| b.is_ascii_hexdigit());
    if message.encode_utf16().count() > 2000 || !sig_ok {
        return Err(AuthError::BadRequest("Send { message, signature }."));
    }
    let m = SiweMessage::parse(message).map_err(|_| AuthError::BadRequest("Not a sign-in message."))?;
    if m.domain != o.domain {
        return Err(AuthError::Unauthorized("Signed for a different site."));
    }
    if m.chain_id != o.chain_id {
        return Err(AuthError::Unauthorized("Signed for a different network."));
    }
    if !nonces.consume(&m.nonce, now_ms) {
        return Err(AuthError::Unauthorized("This sign-in request expired or was already used."));
    }
    Ok(m)
}

fn start_session(m: &SiweMessage, o: &VerifyOptions<'_>, keys: &SessionKeys, now_ms: u64) -> (Session, String) {
    let session = Session { address: m.address.to_ascii_lowercase(), chain_id: o.chain_id, exp: now_ms / 1000 + SESSION_TTL_S };
    let token = session.sign(keys);
    (session, token)
}

#[cfg(feature = "evm")]
impl ContractWallets for lanner_chain::evm::EvmChain {
    async fn is_valid_signature(&self, wallet: [u8; 20], hash: [u8; 32], signature: &[u8]) -> Result<bool, String> {
        self.is_valid_signature_1271(lanner_chain::Address(wallet), hash, signature)
            .await
            .map_err(|e| format!("{e:?}"))
    }
}
