//! wasm32 façade over `lanner-policy` for the Cloudflare Worker.
//! ABI: the host writes UTF-8 JSON into memory from `alloc`, calls `decide` or `router_guard`,
//! and gets back `(ptr << 32) | len` of a UTF-8 JSON reply it must `dealloc`.
//! Reply is the policy.ts output shape, or `{"invalid":"<serde error>"}` for input policy.ts would reject.

use lanner_policy::{DecideInput, RouterError, RouterInput};
use serde::Serialize;
use serde_json::{json, Value};

/// policy.ts `routerGuard` shape with its key order (`ok` first): the Worker hashes the
/// serialized output into the audit chain, so key order is part of the contract.
#[derive(Serialize)]
#[serde(untagged)]
enum Guard {
    Ok { ok: bool },
    Err { ok: bool, error: RouterError },
}

pub fn decide_json(input: &str) -> Value {
    match serde_json::from_str::<DecideInput>(input) {
        Ok(c) => serde_json::to_value(lanner_policy::decide(&c)).expect("Decision serializes"),
        Err(e) => json!({ "invalid": e.to_string() }),
    }
}

pub fn router_guard_json(input: &str) -> Value {
    match serde_json::from_str::<RouterInput>(input) {
        Ok(r) => {
            let g = match lanner_policy::router_guard(&r) {
                Ok(()) => Guard::Ok { ok: true },
                Err(error) => Guard::Err { ok: false, error },
            };
            serde_json::to_value(g).expect("Guard serializes")
        }
        Err(e) => json!({ "invalid": e.to_string() }),
    }
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr`/`cap` must come from `alloc(cap)` or a reply of this module.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, cap: usize) {
    drop(Vec::from_raw_parts(ptr, 0, cap));
}

unsafe fn call(ptr: *const u8, len: usize, f: fn(&str) -> Value) -> u64 {
    let bytes = std::slice::from_raw_parts(ptr, len);
    let out = match std::str::from_utf8(bytes) {
        Ok(s) => f(s),
        Err(e) => json!({ "invalid": e.to_string() }),
    };
    let reply = out.to_string().into_bytes().into_boxed_slice();
    let n = reply.len();
    let p = Box::into_raw(reply) as *mut u8;
    ((p as u64) << 32) | n as u64
}

/// # Safety
/// `ptr` must point to `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn decide(ptr: *const u8, len: usize) -> u64 {
    call(ptr, len, decide_json)
}

/// # Safety
/// `ptr` must point to `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn router_guard(ptr: *const u8, len: usize) -> u64 {
    call(ptr, len, router_guard_json)
}
