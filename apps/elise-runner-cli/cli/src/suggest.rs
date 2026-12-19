use crate::table;

#[derive(Debug, PartialEq)]
pub struct Fix {
    pub wrong: String,
    pub right: String,
}

impl Fix {
    pub fn new(wrong: &str, right: &str) -> Self {
        Fix { wrong: wrong.to_string(), right: right.to_string() }
    }
}

fn distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.chars().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let above = row[j + 1];
            row[j + 1] = (above + 1).min(row[j] + 1).min(diagonal + usize::from(x != *y));
            diagonal = above;
        }
    }
    row[b.len()]
}

const CLOSE: usize = 2;

pub fn nearest<'a>(word: &str, names: impl IntoIterator<Item = &'a str>) -> Option<&'a str> {
    let mut gaps: Vec<(usize, &str)> =
        names.into_iter().map(|name| (distance(word, name), name)).filter(|(gap, _)| (1..=CLOSE).contains(gap)).collect();
    gaps.sort_unstable();
    match gaps.as_slice() {
        [(first, name), rest @ ..] if rest.first().is_none_or(|(next, _)| next > first) => Some(name),
        _ => None,
    }
}

pub fn closest_command(command: &str) -> Option<&'static str> {
    let (gap, name) = table::COMMANDS.iter().map(|spec| (distance(command, spec.name), spec.name)).min()?;
    (gap <= CLOSE).then_some(name)
}

pub fn only_command(command: &str) -> Option<&'static str> {
    nearest(command, table::COMMANDS.iter().map(|spec| spec.name))
}

pub fn joined_command(args: &[String]) -> Option<Vec<String>> {
    (2..=table::longest_command()).rev().find_map(|count| {
        let words = args.get(..count)?;
        let name = words.join("-");
        (words.iter().all(|word| !word.starts_with('-')) && table::command(&name).is_some())
            .then(|| std::iter::once(name).chain(args[count..].iter().cloned()).collect())
    })
}

pub fn group_of(args: &[String]) -> Option<String> {
    let words: Vec<&str> = args.iter().take_while(|arg| !arg.starts_with('-')).map(String::as_str).collect();
    (1..=words.len().min(table::longest_command())).find_map(|count| {
        let group = words[..count].join("-");
        if table::command(&group).is_some() {
            return None;
        }
        table::needs_subcommand(&group).map(|_| group)
    })
}

pub fn help_for_failure(args: &[String]) -> String {
    let joined = joined_command(args);
    let args = joined.as_deref().unwrap_or(args);
    if let Some(group) = group_of(args).filter(|group| table::topic(group).is_some()) {
        return format!("elise help {group}");
    }
    match args.iter().find(|arg| !arg.starts_with('-')).and_then(|first| table::command(first)) {
        Some(spec) => format!("elise {} --help", table::typed(spec)),
        None => "elise --help".to_string(),
    }
}

fn quoted(word: &str) -> String {
    if !word.is_empty() && word.chars().all(|c| c.is_ascii_alphanumeric() || "-_=./:@,+".contains(c)) {
        return word.to_string();
    }
    format!("'{}'", word.replace('\'', "'\\''"))
}

pub fn retry_line(args: &[String], fix: &Fix) -> Option<String> {
    let Fix { wrong, right } = fix;
    if table::acts(right) {
        return None;
    }
    let value_tail = format!("={wrong}");
    let flag_head = format!("{wrong}=");
    let fixed = |arg: &String| -> Option<String> {
        if arg == wrong {
            Some(right.to_string())
        } else if arg.starts_with(&flag_head) {
            Some(format!("{right}{}", &arg[wrong.len()..]))
        } else if arg.starts_with("--") && arg.ends_with(&value_tail) {
            Some(format!("{}={right}", &arg[..arg.len() - value_tail.len()]))
        } else {
            None
        }
    };
    if args.iter().filter(|arg| fixed(arg).is_some()).count() != 1 {
        return None;
    }
    let words: Vec<String> = args.iter().map(|arg| quoted(&fixed(arg).unwrap_or_else(|| arg.clone()))).collect();
    Some(format!("elise {}", words.join(" ")))
}
