//! All environment variables, parsed once at boot into one typed struct.
//! A missing, invalid, or unknown `LANNER_*` variable stops the boot and names the variable.

use std::fmt;
use std::net::SocketAddr;

const KNOWN: [&str; 6] = [
    "LANNER_BIND",
    "LANNER_BODY_LIMIT_BYTES",
    "LANNER_RATE_LIMIT",
    "LANNER_RATE_WINDOW_MS",
    "LANNER_TRUST_PROXY",
    "LANNER_DB",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    /// Listen address, e.g. `0.0.0.0:8787`. Required: no silent default for what the process exposes.
    pub bind: SocketAddr,
    /// Max request body in bytes (`http.ts::readJson` default: 512_000).
    pub body_limit: usize,
    /// Requests per client per window.
    pub rate_limit: u32,
    pub rate_window_ms: u64,
    /// Trust `x-forwarded-for` / `x-forwarded-proto` (only behind a proxy you control).
    pub trust_proxy: bool,
    /// SQLite file for the audit log and the agent's tables. Unset: in memory, lost on restart.
    pub db: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConfigError {
    Missing(&'static str),
    Invalid {
        var: &'static str,
        value: String,
        expected: &'static str,
    },
    Unknown(String),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ConfigError::Missing(v) => write!(f, "{v} is not set"),
            ConfigError::Invalid {
                var,
                value,
                expected,
            } => write!(f, "{var}={value:?} is invalid: expected {expected}"),
            ConfigError::Unknown(v) => write!(f, "{v} is not a known setting"),
        }
    }
}

impl std::error::Error for ConfigError {}

impl Config {
    pub fn from_env() -> Result<Config, ConfigError> {
        Config::from_pairs(std::env::vars())
    }

    pub fn from_pairs<I: IntoIterator<Item = (String, String)>>(
        pairs: I,
    ) -> Result<Config, ConfigError> {
        let mut vars: Vec<(String, String)> = pairs
            .into_iter()
            .filter(|(k, _)| k.starts_with("LANNER_"))
            .collect();
        vars.sort();
        if let Some((k, _)) = vars.iter().find(|(k, _)| !KNOWN.contains(&k.as_str())) {
            return Err(ConfigError::Unknown(k.clone()));
        }
        let get = |name: &str| {
            vars.iter()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.as_str())
        };
        let num = |name: &'static str, default: u64| match get(name) {
            None => Ok(default),
            Some(v) => v
                .parse::<u64>()
                .ok()
                .filter(|n| *n > 0)
                .ok_or(ConfigError::Invalid {
                    var: name,
                    value: v.into(),
                    expected: "a positive integer",
                }),
        };
        let bind_raw = get("LANNER_BIND").ok_or(ConfigError::Missing("LANNER_BIND"))?;
        let bind = bind_raw.parse().map_err(|_| ConfigError::Invalid {
            var: "LANNER_BIND",
            value: bind_raw.into(),
            expected: "host:port such as 0.0.0.0:8787",
        })?;
        let trust_proxy = match get("LANNER_TRUST_PROXY") {
            None | Some("false") => false,
            Some("true") => true,
            Some(v) => {
                return Err(ConfigError::Invalid {
                    var: "LANNER_TRUST_PROXY",
                    value: v.into(),
                    expected: "true or false",
                })
            }
        };
        Ok(Config {
            bind,
            body_limit: num("LANNER_BODY_LIMIT_BYTES", 512_000)? as usize,
            rate_limit: u32::try_from(num("LANNER_RATE_LIMIT", 120)?).map_err(|_| {
                ConfigError::Invalid {
                    var: "LANNER_RATE_LIMIT",
                    value: get("LANNER_RATE_LIMIT").unwrap_or_default().into(),
                    expected: "an integer below 2^32",
                }
            })?,
            rate_window_ms: num("LANNER_RATE_WINDOW_MS", 60_000)?,
            db: match get("LANNER_DB") {
                None => None,
                Some("") => {
                    return Err(ConfigError::Invalid { var: "LANNER_DB", value: String::new(), expected: "a SQLite file path" })
                }
                Some(v) => Some(v.to_string()),
            },
            trust_proxy,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(v: &[(&str, &str)]) -> Vec<(String, String)> {
        v.iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn defaults_and_overrides() {
        let c = Config::from_pairs(pairs(&[
            ("LANNER_BIND", "127.0.0.1:9000"),
            ("PATH", "/bin"),
        ]))
        .unwrap();
        assert_eq!(
            (c.body_limit, c.rate_limit, c.rate_window_ms, c.trust_proxy),
            (512_000, 120, 60_000, false)
        );
        let c = Config::from_pairs(pairs(&[
            ("LANNER_BIND", "[::1]:1"),
            ("LANNER_RATE_LIMIT", "5"),
            ("LANNER_TRUST_PROXY", "true"),
        ]))
        .unwrap();
        assert_eq!((c.rate_limit, c.trust_proxy), (5, true));
    }

    #[test]
    fn missing_names_the_var() {
        let e = Config::from_pairs(pairs(&[("HOME", "/root")])).unwrap_err();
        assert_eq!(e, ConfigError::Missing("LANNER_BIND"));
        assert_eq!(e.to_string(), "LANNER_BIND is not set");
    }

    #[test]
    fn unknown_names_the_var() {
        let e = Config::from_pairs(pairs(&[
            ("LANNER_BIND", "0.0.0.0:1"),
            ("LANNER_RATE_LIMT", "5"),
        ]))
        .unwrap_err();
        assert_eq!(e.to_string(), "LANNER_RATE_LIMT is not a known setting");
    }

    #[test]
    fn invalid_names_the_var() {
        for (k, v) in [
            ("LANNER_BIND", "nope"),
            ("LANNER_RATE_LIMIT", "0"),
            ("LANNER_BODY_LIMIT_BYTES", "-1"),
            ("LANNER_TRUST_PROXY", "yes"),
            ("LANNER_RATE_WINDOW_MS", "x"),
        ] {
            let mut p = vec![("LANNER_BIND", "0.0.0.0:1"), (k, v)];
            if k == "LANNER_BIND" {
                p.remove(0);
            }
            let e = Config::from_pairs(pairs(&p)).unwrap_err();
            assert!(e.to_string().starts_with(k), "{e}");
        }
    }
}
