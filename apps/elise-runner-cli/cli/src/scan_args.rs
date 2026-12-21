use crate::line::Line;

#[derive(Debug, PartialEq, Default)]
pub struct ScanArgs {
    pub repo: Option<String>,
    pub branch: Option<String>,
    pub profile: Option<String>,
    pub budget: Option<String>,
    pub runner: Option<String>,
    pub timeout: Option<String>,
    pub fail_on: Option<String>,
    pub zip: Option<String>,
    pub app: Option<String>,
    pub fix_check: Option<String>,
    pub findings: Vec<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub folders: Vec<String>,
    pub require_pushed: bool,
    pub check_again: bool,
    pub run: bool,
    pub wait: bool,
    pub yes: bool,
    pub json: bool,
}

impl ScanArgs {
    pub fn from_line(line: &Line, repo: Option<String>) -> Self {
        let text = |flag: &str| line.text(flag);
        Self {
            repo,
            branch: text("--branch"),
            profile: text("--profile"),
            budget: text("--budget"),
            runner: text("--runner"),
            timeout: text("--timeout"),
            fail_on: text("--fail-on"),
            zip: text("--zip"),
            app: text("--app"),
            fix_check: text("--fix-check"),
            findings: line.values("--finding"),
            model: text("--model"),
            effort: text("--effort"),
            folders: line.values("--folder"),
            require_pushed: line.switch("--require-pushed"),
            check_again: line.switch("--check-again"),
            run: line.switch("--run"),
            wait: line.switch("--wait"),
            yes: line.switch("--yes"),
            json: line.switch("--json"),
        }
    }
}
