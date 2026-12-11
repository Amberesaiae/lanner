//! Timing probe: worst-case whitespace runs through the AMOUNT regex (polynomial backtracking in JS too).
fn main() {
    for n in [100usize, 200, 300] {
        let text = format!("total{}x", " ".repeat(n));
        let t = std::time::Instant::now();
        let d = lanner_domain::intake::parse_email(&text);
        println!("{n} spaces: {:?} ({} flags)", t.elapsed(), d.flags.len());
    }
}
