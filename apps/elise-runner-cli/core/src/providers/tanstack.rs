use super::address::{ends_with_git, strip_git, Address};

pub(super) const HOST: &str = "source.tanstack.com";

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
    let (name, extra) = after.split_once('/').map_or((after, None), |(name, extra)| (name, Some(extra)));
    let name = strip_git(name);
    let part_ok = |part: &str| !["", ".", ".."].contains(&part) && part.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    let extra_ok = extra.is_none_or(|extra| !extra.contains(|c: char| c.is_whitespace() || c == '?' || c == '#'));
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
