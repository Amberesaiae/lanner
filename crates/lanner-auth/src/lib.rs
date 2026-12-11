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
pub fn verify_login(
    nonces: &dyn NonceStore,
    message: &str,
    signature: &str,
    o: &VerifyOptions<'_>,
    keys: &SessionKeys,
    now_ms: u64,
) -> Result<(Session, String), AuthError> {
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
    if m.verify_eoa(signature, now_ms).is_err() {
        return Err(AuthError::Unauthorized("The signature does not match."));
    }
    let session = Session { address: m.address.to_ascii_lowercase(), chain_id: o.chain_id, exp: now_ms / 1000 + SESSION_TTL_S };
    let token = session.sign(keys);
    Ok((session, token))
}
