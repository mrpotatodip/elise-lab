use std::io::IsTerminal;

pub const HEADER: &str = "x-elise-start-hint";

pub const AGENTS: [(&str, &str); 2] = [("CLAUDECODE", "claude-code"), ("GEMINI_CLI", "gemini-cli")];

pub const UNKNOWN_AGENT: &str = "unknown";

pub fn agent_with(is_set: impl Fn(&str) -> bool) -> &'static str {
    AGENTS.iter().find(|(variable, _)| is_set(variable)).map_or(UNKNOWN_AGENT, |(_, name)| name)
}

pub fn value(cli_version: &str, terminal: bool, json: bool) -> String {
    let agent = agent_with(|variable| std::env::var_os(variable).is_some_and(|value| !value.is_empty()));
    serde_json::json!({ "cliVersion": cli_version, "terminal": terminal, "json": json, "agent": agent }).to_string()
}

pub fn here(cli_version: &str, json: bool) -> String {
    let terminal = std::io::stdin().is_terminal() || std::env::var_os("ELISE_TEST_TERMINAL").is_some();
    value(cli_version, terminal, json)
}

#[cfg(test)]
mod tests {
    use super::{agent_with, value, UNKNOWN_AGENT};

    #[test]
    fn the_agent_is_named_by_its_documented_variable_and_otherwise_unknown() {
        assert_eq!(agent_with(|variable| variable == "CLAUDECODE"), "claude-code");
        assert_eq!(agent_with(|variable| variable == "GEMINI_CLI"), "gemini-cli");
        assert_eq!(agent_with(|_| false), UNKNOWN_AGENT);
    }

    #[test]
    fn the_hint_holds_four_fields_and_nothing_else() {
        let hint: serde_json::Value = serde_json::from_str(&value("1.2.3", true, false)).unwrap();

        let mut names: Vec<&String> = hint.as_object().unwrap().keys().collect();
        names.sort();
        assert_eq!(names, ["agent", "cliVersion", "json", "terminal"]);
    }
}
