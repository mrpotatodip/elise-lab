mod checkouts;
mod claude;
mod docs;
mod launch_agent;
mod line;
mod setup;

pub use checkouts::{default_dirs, find_checkouts, Checkout};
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
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
    let safe = url.scheme() == "https" || (url.scheme() == "http" && local);
    if !safe || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err("Chef's address starts with https:// (http:// only for localhost), with no name or password in it".to_string());
    }
    Ok(url.origin().ascii_serialization())
}
