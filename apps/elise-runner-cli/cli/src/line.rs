use crate::table::{self, Spec};
use clap::error::{ContextKind, ErrorKind};
use clap::{Arg, ArgAction, ArgMatches, Command};

const WORDS: &str = "words";
const TAKES: [(&str, &str); 24] = [
    ("--model", "a model"),
    ("--effort", "an effort level"),
    ("--folder", "a folder, written from the repo's root"),
    ("--fix-check", "the ID of the first Scan"),
    ("--fail-on", "a severity: critical, high, medium, low or informational"),
    ("--branch", "a branch name"),
    ("--profile", "a profile"),
    ("--budget", "a number of dollars"),
    ("--runner", "a Runner name or ID"),
    ("--zip", "the path of a .zip file"),
    ("--app", "an upload app's name or ID"),
    ("--timeout", "a time such as 90, 30m or 2h"),
    ("--repo", "a repo: a URL, owner/name, gitlab:owner/name, an ID or `.`"),
    ("--dir", "a folder path"),
    ("--parallel", "a number from 1 to 3"),
    ("--out", "a file path"),
    ("--severity", "a severity: critical, high, medium, low or informational"),
    ("--status", "a status"),
    ("--scan", "a Scan ID"),
    ("--commit", "a full commit: 40 hex digits (64 for an upload)"),
    ("--message", "the comment text"),
    ("--days", "a whole number of days from 1 to 90"),
    ("--of", "the fingerprint of the finding that is kept"),
    ("--reason", "the reason for the decision"),
];

pub fn typed_name(name: &str) -> String {
    name.replace('-', " ")
}

pub fn typed(spec: &Spec) -> String {
    typed_name(spec.name)
}

pub fn missing_value(spec: &Spec, flag: &str) -> String {
    match TAKES.iter().find(|(name, _)| *name == flag) {
        Some((_, about)) => format!("`{flag}` takes {about}"),
        None => match table::flags(spec).find(|known| known.name == flag).and_then(|known| known.value) {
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

    pub fn words(&self) -> Vec<String> {
        let mut words = self.values(WORDS);
        words.extend(self.amounts.iter().cloned());
        words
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
    for flag in table::flags(spec) {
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

const AMOUNT_COMMAND: &str = "usage-budget-set";
const SECRET_COMMAND: &str = "key-set";

fn split_amounts(spec: &Spec, rest: &[String]) -> (Vec<String>, Vec<String>) {
    if spec.name == AMOUNT_COMMAND {
        rest.iter().cloned().partition(|item| item.parse::<f64>().is_ok())
    } else {
        (Vec::new(), rest.to_vec())
    }
}

pub fn parse(spec: &'static Spec, rest: &[String]) -> Result<Line, String> {
    let (amounts, rest) = split_amounts(spec, rest);
    let rest = rest.as_slice();
    let matches = build(spec).try_get_matches_from(rest).map_err(|error| refuse(spec, rest, &error))?;
    for flag in table::flags(spec).filter(|flag| flag.value.is_some()) {
        let usable = |value: &String| !value.is_empty() && !value.starts_with("--");
        if matches.get_many::<String>(flag.name).is_some_and(|mut values| !values.all(usable)) {
            return Err(missing_value(spec, flag.name));
        }
    }
    Ok(Line { matches, amounts })
}

fn as_typed<'a>(rest: &'a [String], arg: &'a str) -> &'a str {
    let long = rest.iter().find(|token| token.as_str() == arg || token.strip_prefix(arg).is_some_and(|tail| tail.starts_with('=')));
    let grouped = || {
        let letter = arg.strip_prefix('-').and_then(|tail| tail.chars().next())?;
        rest.iter().find(|token| token.len() > 2 && token.starts_with('-') && !token.starts_with("--") && token.contains(letter))
    };
    long.or_else(grouped).map_or(arg, String::as_str)
}

fn refuse(spec: &Spec, rest: &[String], error: &clap::Error) -> String {
    let arg = error.get(ContextKind::InvalidArg).map(ToString::to_string).unwrap_or_default();
    match error.kind() {
        ErrorKind::InvalidValue | ErrorKind::TooFewValues => missing_value(spec, arg.split_whitespace().next().unwrap_or_default()),
        _ => {
            let shown = as_typed(rest, &arg);
            let shown = if spec.name == SECRET_COMMAND { shown.split('=').next().unwrap_or(shown) } else { shown };
            format!("`{}` does not take `{shown}`", typed(spec))
        }
    }
}
