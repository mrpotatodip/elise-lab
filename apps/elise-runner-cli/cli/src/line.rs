use crate::suggest::{self, Fix};
use crate::table::{self, typed, Spec, Words};
use clap::error::{ContextKind, ErrorKind};
use clap::{Arg, ArgAction, ArgMatches, Command};

const WORDS: &str = "words";
type About = fn() -> String;

pub const TAKES: [(&str, About); 27] = [
    ("--fields", || "field names, comma separated, or `short`".to_string()),
    ("--limit", || "a whole number from 1 up".to_string()),
    ("--model", || "a model".to_string()),
    ("--effort", || "an effort level".to_string()),
    ("--folder", || "a folder, written from the repo's root".to_string()),
    ("--fix-check", || "the ID of the first Scan".to_string()),
    ("--finding", || "the fingerprint of an open problem".to_string()),
    ("--fail-on", severities),
    ("--branch", || "a branch name".to_string()),
    ("--profile", || "a profile".to_string()),
    ("--budget", || "a number of dollars".to_string()),
    ("--runner", || "a Runner name or ID".to_string()),
    ("--zip", || "the path of a .zip file".to_string()),
    ("--app", || "an upload app's name or ID".to_string()),
    ("--timeout", || "a time such as 90, 30m or 2h".to_string()),
    ("--repo", || "a repo: a URL, owner/name, gitlab:owner/name, tanstack:owner/name, an ID or `.`".to_string()),
    ("--dir", || "a folder path".to_string()),
    ("--parallel", || format!("a number from 1 to {}", table::MAX_PARALLEL)),
    ("--out", || "a file path".to_string()),
    ("--severity", severities),
    ("--status", || "a status".to_string()),
    ("--scan", || "a Scan ID".to_string()),
    ("--commit", || crate::results_args::commit_about()),
    ("--message", || "the comment text".to_string()),
    ("--days", || format!("a whole number of days from 1 to {}", crate::triage::MAX_DAYS)),
    ("--of", || "the fingerprint of the finding that is kept".to_string()),
    ("--reason", || "the reason for the decision".to_string()),
];

fn severities() -> String {
    let (last, earlier) = crate::results_args::SEVERITIES.split_last().expect("severities are listed");
    format!("a severity: {} or {last}", earlier.join(", "))
}

pub fn too_many(spec: &Spec, positional: &[&str]) -> String {
    match table::needs_subcommand(spec.name) {
        Some(needs) if positional.len() == 1 => needs,
        _ => format!("too many arguments for `{}`", typed(spec)),
    }
}

pub fn missing_value(spec: &Spec, flag: &str) -> String {
    match TAKES.iter().find(|(name, _)| *name == flag) {
        Some((_, about)) => format!("`{flag}` takes {}", about()),
        None => match table::parsed_flags(spec).find(|known| known.name == flag).and_then(|known| known.value) {
            Some(placeholder) => format!("`{flag}` takes a value: <{placeholder}>"),
            None => format!("`{flag}` takes a value"),
        },
    }
}

pub struct Line {
    matches: ArgMatches,
    amounts: Vec<String>,
}

impl Line {
    pub fn switch(&self, flag: &str) -> bool {
        self.matches.try_get_one::<bool>(flag).ok().flatten().copied().unwrap_or(false)
    }
    pub fn value(&self, flag: &str) -> Option<&str> {
        self.matches.try_get_many::<String>(flag).ok().flatten()?.next_back().map(String::as_str)
    }
    pub fn values(&self, flag: &str) -> Vec<String> {
        self.matches.try_get_many::<String>(flag).ok().flatten().map(|values| values.cloned().collect()).unwrap_or_default()
    }

    pub fn text(&self, flag: &str) -> Option<String> {
        self.value(flag).map(str::to_string)
    }

    pub fn positional(&self) -> Vec<&str> {
        let words = self.matches.try_get_many::<String>(WORDS).ok().flatten().into_iter().flatten();
        words.chain(&self.amounts).map(String::as_str).collect()
    }
}

fn build(spec: &'static Spec) -> Command {
    let mut command = Command::new(spec.name)
        .no_binary_name(true)
        .disable_help_flag(true)
        .disable_version_flag(true)
        .disable_help_subcommand(true)
        .args_override_self(true)
        .arg(Arg::new(WORDS).num_args(0..).action(ArgAction::Append));
    for flag in table::parsed_flags(spec) {
        let mut arg = Arg::new(flag.name).long(flag.name.trim_start_matches("--"));
        if let Some(short) = flag.short.and_then(|short| short.chars().nth(1)) {
            arg = arg.short(short);
        }
        arg = match flag.value {
            Some(placeholder) => arg.value_name(placeholder).num_args(1).allow_hyphen_values(true).action(ArgAction::Append),
            None => arg.action(ArgAction::SetTrue),
        };
        command = command.arg(arg);
    }
    command
}

fn split_amounts(spec: &Spec, rest: &[String]) -> (Vec<String>, Vec<String>) {
    if spec.words == Words::Amounts {
        rest.iter().cloned().partition(|item| item.parse::<f64>().is_ok())
    } else {
        (Vec::new(), rest.to_vec())
    }
}

pub struct Refusal {
    pub problem: String,
    pub fix: Option<Fix>,
}

impl From<String> for Refusal {
    fn from(problem: String) -> Self {
        Refusal { problem, fix: None }
    }
}

fn suggesting(problem: String, wrong: &str, nearest: Option<&str>) -> Refusal {
    match nearest {
        Some(right) => Refusal { problem: format!("{problem}. Did you mean `{right}`?"), fix: Some(Fix::new(wrong, right)) },
        None => problem.into(),
    }
}

pub fn one_of(line: &Line, flag: &str, allowed: &[&str]) -> Result<(), Refusal> {
    match line.value(flag) {
        Some(value) if !allowed.contains(&value) => Err(suggesting(
            format!("`{flag}` takes one of: {}", allowed.join(", ")),
            value,
            suggest::nearest(value, allowed.iter().copied()),
        )),
        _ => Ok(()),
    }
}

fn fixed_values(spec: &Spec, flag: &str) -> Option<&'static [&'static str]> {
    match (spec.name, flag) {
        (_, "--fail-on") | ("findings", "--severity") => Some(&crate::results_args::SEVERITIES),
        ("findings", "--status") => Some(&crate::results_args::STATUSES),
        ("triage", "--status") => Some(&crate::triage::STATUSES),
        _ => None,
    }
}

fn near_a_fixed_value(spec: &Spec, line: &Line) -> Result<(), Refusal> {
    for flag in table::parsed_flags(spec) {
        let Some(allowed) = fixed_values(spec, flag.name) else { continue };
        let Some(value) = line.value(flag.name) else { continue };
        if allowed.iter().any(|known| known.eq_ignore_ascii_case(value)) {
            continue;
        }
        if let Some(right) = suggest::nearest(value, allowed.iter().copied()) {
            let problem = format!("`{}` takes one of: {}. Did you mean `{right}`?", flag.name, allowed.join(", "));
            return Err(Refusal { problem, fix: Some(Fix::new(value, right)) });
        }
    }
    Ok(())
}

pub fn parse(spec: &'static Spec, rest: &[String]) -> Result<Line, Refusal> {
    let (amounts, rest) = split_amounts(spec, rest);
    let rest = rest.as_slice();
    let matches = build(spec).try_get_matches_from(rest).map_err(|error| refuse(spec, rest, &error))?;
    for flag in table::parsed_flags(spec).filter(|flag| flag.value.is_some()) {
        let usable = |value: &String| !value.is_empty() && !value.starts_with("--") && value != "-h";
        if matches.get_many::<String>(flag.name).is_some_and(|mut values| !values.all(usable)) {
            return Err(missing_value(spec, flag.name).into());
        }
    }
    let line = Line { matches, amounts };
    near_a_fixed_value(spec, &line)?;
    Ok(line)
}

fn as_typed<'a>(rest: &'a [String], arg: &'a str) -> &'a str {
    let long = rest.iter().find(|token| token.as_str() == arg || token.strip_prefix(arg).is_some_and(|tail| tail.starts_with('=')));
    let grouped = || {
        let letter = arg.strip_prefix('-').and_then(|tail| tail.chars().next())?;
        rest.iter().find(|token| token.len() > 2 && token.starts_with('-') && !token.starts_with("--") && token.contains(letter))
    };
    long.or_else(grouped).map_or(arg, String::as_str)
}

fn refuse(spec: &Spec, rest: &[String], error: &clap::Error) -> Refusal {
    let arg = error.get(ContextKind::InvalidArg).map(ToString::to_string).unwrap_or_default();
    match error.kind() {
        ErrorKind::InvalidValue | ErrorKind::TooFewValues => missing_value(spec, arg.split_whitespace().next().unwrap_or_default()).into(),
        _ => {
            let shown = as_typed(rest, &arg);
            let shown = if spec.words == Words::Secret { shown.split('=').next().unwrap_or(shown) } else { shown };
            let problem = format!("`{}` does not take `{shown}`", typed(spec));
            let flag = arg.split_whitespace().next().unwrap_or_default();
            if flag.starts_with("--") {
                suggesting(problem, flag, suggest::nearest(flag, table::parsed_flags(spec).map(|known| known.name)))
            } else {
                problem.into()
            }
        }
    }
}
