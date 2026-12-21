use crate::scan_start::EFFORT;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

pub const CLAUDE_DEFAULT: &str = "default";

const MODEL_FILE: &str = "model.txt";
const LONG_CONTEXT: &str = "[1m]";
const OTHER_PROVIDERS: [&str; 3] = ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];
const HIGH_EFFORT_MODELS: [&str; 9] = [
    "claude-fable-5",
    "claude-opus-5",
    "claude-sonnet-5",
    "claude-haiku-5",
    "claude-opus-4-5",
    "claude-opus-4-6",
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-sonnet-4-6",
];

pub fn own_model() -> Option<String> {
    let folder = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(|| dirs::home_dir().map(|home| home.join(".claude")))?;
    let settings: Value = serde_json::from_str(&fs::read_to_string(folder.join("settings.json")).ok()?).ok()?;
    settings["model"].as_str().map(str::trim).filter(|model| !model.is_empty()).map(str::to_string)
}

pub(super) fn chosen(named: &str) -> String {
    if !named.is_empty() {
        return named.to_string();
    }
    own_model().unwrap_or_else(|| CLAUDE_DEFAULT.to_string())
}

fn pin_of(alias: &str) -> Option<&'static str> {
    match alias {
        "default" => Some("ANTHROPIC_DEFAULT_MODEL"),
        "best" | "opus" => Some("ANTHROPIC_DEFAULT_OPUS_MODEL"),
        "sonnet" | "opusplan" => Some("ANTHROPIC_DEFAULT_SONNET_MODEL"),
        "haiku" => Some("ANTHROPIC_DEFAULT_HAIKU_MODEL"),
        "fable" => Some("ANTHROPIC_DEFAULT_FABLE_MODEL"),
        _ => None,
    }
}

pub(super) fn is_alias(model: &str) -> bool {
    let model = model.to_ascii_lowercase();
    pin_of(model.strip_suffix(LONG_CONTEXT).unwrap_or(&model)).is_some()
}

fn runs_at_high_with(model: &str, env: &dyn Fn(&str) -> Option<String>) -> bool {
    let model = model.to_ascii_lowercase();
    let name = model.strip_suffix(LONG_CONTEXT).unwrap_or(&model);
    let listed = |id: &str| HIGH_EFFORT_MODELS.iter().any(|known| id.contains(known));
    match pin_of(name) {
        Some(pin) => match env(pin) {
            Some(pinned) => listed(&pinned),
            None => OTHER_PROVIDERS.iter().all(|variable| env(variable).is_none()),
        },
        None => listed(name),
    }
}

pub(super) fn check_high(model: &str) -> Result<(), String> {
    let env = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    if runs_at_high_with(model, &env) {
        return Ok(());
    }
    Err(format!("Every Scan runs at {EFFORT} effort, and this Runner cannot tell that the model \"{model}\" does. Name one that does with `--model` (such as opus, sonnet or haiku), or set it in your Claude Code settings. Updating elise may help with a newer model."))
}

pub(super) fn kept(work: &Path) -> Option<String> {
    let model = fs::read_to_string(work.join(MODEL_FILE)).ok()?;
    Some(model.trim().to_string()).filter(|model| !model.is_empty())
}

pub(super) fn keep(work: &Path, model: &str) {
    let _ = fs::write(work.join(MODEL_FILE), model);
}

pub(super) fn reported(work: &Path) -> Option<String> {
    kept(work).map(|model| model.strip_suffix(LONG_CONTEXT).unwrap_or(&model).to_string())
}

pub(super) fn named_or_reported(work: &Path, named: &str) -> String {
    reported(work).unwrap_or_else(|| if is_alias(named) { String::new() } else { named.to_string() })
}

pub(super) fn to_keep(asked: &str, log: &str) -> Option<String> {
    let init = log
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find(|line| line["type"] == "system" && line["subtype"] == "init")?;
    let model = init["model"].as_str()?.to_string();
    if asked.ends_with(LONG_CONTEXT) && !model.ends_with(LONG_CONTEXT) {
        return Some(model + LONG_CONTEXT);
    }
    Some(model)
}

#[cfg(test)]
mod tests {
    use super::runs_at_high_with;

    fn with(model: &str, set: &[(&str, &str)]) -> bool {
        runs_at_high_with(model, &|name| set.iter().find(|(known, _)| *known == name).map(|(_, value)| value.to_string()))
    }

    #[test]
    fn a_model_runs_at_high_only_when_its_name_says_so() {
        for model in ["default", "best", "Opus[1m]", "sonnet", "haiku", "fable", "opusplan", "claude-haiku-5-5", "claude-opus-4-5"] {
            assert!(with(model, &[]), "{model}");
        }
        for model in ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-sonnet-4-20250514", "us.anthropic.claude-sonnet-4-5-v1:0", "gpt-9"] {
            assert!(!with(model, &[]), "{model}");
        }
    }

    #[test]
    fn an_alias_is_judged_by_its_pin_and_is_unknown_on_another_provider() {
        assert!(!with("sonnet", &[("ANTHROPIC_DEFAULT_SONNET_MODEL", "claude-sonnet-4-5")]));
        assert!(with("sonnet", &[("ANTHROPIC_DEFAULT_SONNET_MODEL", "claude-sonnet-4-6")]));
        assert!(!with("sonnet", &[("CLAUDE_CODE_USE_BEDROCK", "1")]));
        assert!(with("us.anthropic.claude-opus-4-8", &[("CLAUDE_CODE_USE_BEDROCK", "1")]));
    }
}
