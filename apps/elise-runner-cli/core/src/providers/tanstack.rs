use super::address::{ends_with_git, strip_git, Address};

pub const HOST: &str = "source.tanstack.com";

pub(super) fn login_fix() -> String {
    "Sign git in to TanStack Source: run `src auth login --web`, then `src auth setup-git` (the `src` CLI).".to_string()
}

pub(super) fn probe_path() -> &'static str {
    "@doctor/probe"
}

pub(super) fn parse(rest: &str) -> Result<Address, String> {
    let refusal = || Err("A TanStack Source address looks like https://source.tanstack.com/@owner/name".to_string());
    let Some(rest) = rest.strip_prefix('@') else { return refusal() };
    let (owner, after) = rest.split_once('/').unwrap_or((rest, ""));
    let name_end = after.find(['/', '?', '#']).unwrap_or(after.len());
    let (name, extra) = after.split_at(name_end);
    let name = strip_git(name);
    let part_ok = |part: &str| !["", ".", ".."].contains(&part) && part.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    let extra_ok = !extra.contains(char::is_whitespace);
    if part_ok(owner) && part_ok(name) && !ends_with_git(name) && extra_ok {
        Ok(Address {
            provider: "tanstack",
            host: HOST.to_string(),
            clone_url: format!("https://{HOST}/@{owner}/{name}.git"),
            path: format!("{owner}/{name}"),
        })
    } else {
        refusal()
    }
}
