//! Wire types shared by every Lanner crate (port of `frontend/src/domain/types.ts`).
//! JSON is camelCase, amounts are decimal strings, times are ms. No I/O, no floats, no panics.

mod address;
mod amount;
mod model;

pub use address::{Address, Hex, InvoiceRef, ParseError, TxHash};
pub use amount::Amount;
pub use model::*;

/// JS `String.prototype.trim` / regex `\s` whitespace (WhiteSpace + LineTerminator). Differs from
/// `char::is_whitespace`: includes U+FEFF, excludes U+0085.
pub fn is_js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}'
        | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

pub fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}
