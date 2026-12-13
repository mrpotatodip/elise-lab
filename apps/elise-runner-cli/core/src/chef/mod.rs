mod checkouts;
mod claude;
mod docs;
mod launch_agent;
mod line;
mod setup;

pub use checkouts::{default_dirs, find_checkouts, Checkout};
pub use claude::check_claude;
pub use launch_agent::{launch_agent_plist, LAUNCH_AGENT_LABEL};
pub use line::{check_line, run_helper, Helper, LineRefused};
pub use setup::{install, login, login_settings, mac_name, saved_settings, Installed, LoginFailed};

use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub const CHEF_TOKEN_VARIABLE: &str = "ELISE_CHEF_TOKEN";

pub const CHEF_PROTOCOL: u32 = 2;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub url: String,
    pub helper_id: String,
    #[serde(default)]
    pub dirs: Vec<PathBuf>,
}

pub fn chef_url(given: &str) -> Result<String, String> {
    let url = Url::parse(given).map_err(|_| format!("`{given}` is not a URL"))?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    let safe = url.scheme() == "https" || (url.scheme() == "http" && local);
    if !safe || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err("Chef's address starts with https:// (http:// only for localhost), with no name or password in it".to_string());
    }
    Ok(url.origin().ascii_serialization())
}

#[cfg(test)]
mod tests {
    use super::chef_url;

    #[test]
    fn chef_is_reached_over_https_or_a_loopback_address_without_a_login() {
        let accepted = [
            ("https://chef.example.com/x?y#z", "https://chef.example.com"),
            ("http://localhost:8787", "http://localhost:8787"),
            ("http://127.0.0.1:8787", "http://127.0.0.1:8787"),
            ("http://[::1]:8787", "http://[::1]:8787"),
        ];
        for (given, origin) in accepted {
            assert_eq!(chef_url(given), Ok(origin.to_string()), "{given}");
        }
        let refused = [
            "https://user:pass@chef.example.com",
            "https://user@chef.example.com",
            "http://localhost.evil.com",
            "http://chef.example.com",
            "http://127.0.0.1.evil.com",
            "ws://localhost",
            "not a url",
        ];
        for given in refused {
            assert!(chef_url(given).is_err(), "{given}");
        }
    }
}
