#[derive(Debug, PartialEq)]
pub(super) enum Kind {
    Word(String),
    Text { value: String, fixed: bool },
    Mark(char),
}

pub(super) struct Token {
    pub(super) kind: Kind,
    pub(super) line: u64,
}

fn starts_word(c: char) -> bool {
    c.is_alphabetic() || c == '_' || c == '$'
}

fn starts_pattern(last: Option<&Kind>) -> bool {
    match last {
        None => true,
        Some(Kind::Mark(mark)) => "(,=:[!&|?{;+-*>".contains(*mark),
        Some(Kind::Word(word)) => matches!(word.as_str(), "return" | "typeof" | "case"),
        Some(Kind::Text { .. }) => false,
    }
}

fn pattern_end(chars: &[char], from: usize) -> Option<usize> {
    let (mut at, mut in_class) = (from + 1, false);
    while let Some(&c) = chars.get(at) {
        match c {
            '\n' => return None,
            '\\' => at += 1,
            '[' => in_class = true,
            ']' => in_class = false,
            '/' if !in_class => return Some(at + 1),
            _ => {}
        }
        at += 1;
    }
    None
}

fn quoted(chars: &[char], from: usize) -> Option<(String, usize)> {
    let quote = chars[from];
    let (mut value, mut at) = (String::new(), from + 1);
    while let Some(&c) = chars.get(at) {
        match c {
            '\n' => return None,
            '\\' => {
                value.extend(chars.get(at + 1));
                at += 2;
                continue;
            }
            c if c == quote => return Some((value, at + 1)),
            c => value.push(c),
        }
        at += 1;
    }
    None
}

struct Template {
    value: String,
    end: usize,
    opens_code: bool,
}

fn template(chars: &[char], from: usize) -> Template {
    let (mut value, mut at) = (String::new(), from);
    while let Some(&c) = chars.get(at) {
        match c {
            '\\' => {
                value.extend(chars.get(at + 1));
                at += 2;
                continue;
            }
            '`' => return Template { value, end: at + 1, opens_code: false },
            '$' if chars.get(at + 1) == Some(&'{') => return Template { value, end: at + 2, opens_code: true },
            c => value.push(c),
        }
        at += 1;
    }
    Template { value, end: at, opens_code: false }
}

pub(super) fn tokens(source: &str) -> Vec<Token> {
    let chars: Vec<char> = source.chars().collect();
    let mut found: Vec<Token> = Vec::new();
    let mut interpolations: Vec<u32> = Vec::new();
    let (mut at, mut line, mut counted) = (0, 1u64, 0);
    while at < chars.len() {
        line += chars[counted..at].iter().filter(|c| **c == '\n').count() as u64;
        counted = at;
        let c = chars[at];
        let next = chars.get(at + 1).copied();
        if c.is_whitespace() {
            at += 1;
        } else if c == '/' && next == Some('/') {
            while at < chars.len() && chars[at] != '\n' {
                at += 1;
            }
        } else if c == '/' && next == Some('*') {
            at += 2;
            while at < chars.len() && !(chars[at] == '*' && chars.get(at + 1) == Some(&'/')) {
                at += 1;
            }
            at += 2;
            at = at.min(chars.len());
        } else if let Some(end) =
            (c == '/' && starts_pattern(found.last().map(|token| &token.kind))).then(|| pattern_end(&chars, at)).flatten()
        {
            at = end;
        } else if c == '`' {
            let part = template(&chars, at + 1);
            found.push(Token { kind: Kind::Text { value: part.value, fixed: !part.opens_code }, line });
            if part.opens_code {
                interpolations.push(0);
            }
            at = part.end;
        } else if c == '}' && interpolations.last() == Some(&0) {
            let part = template(&chars, at + 1);
            if !part.opens_code {
                interpolations.pop();
            }
            at = part.end;
        } else if let Some((value, end)) = (c == '"' || c == '\'').then(|| quoted(&chars, at)).flatten() {
            found.push(Token { kind: Kind::Text { value, fixed: true }, line });
            at = end;
        } else if starts_word(c) {
            let start = at;
            while at < chars.len() && (starts_word(chars[at]) || chars[at].is_numeric()) {
                at += 1;
            }
            found.push(Token { kind: Kind::Word(chars[start..at].iter().collect()), line });
        } else {
            if let Some(depth) = interpolations.last_mut() {
                match c {
                    '{' => *depth += 1,
                    '}' => *depth -= 1,
                    _ => {}
                }
            }
            found.push(Token { kind: Kind::Mark(c), line });
            at += 1;
        }
    }
    found
}
