const INLINE_MAX: usize = 1200;
const BLOCK_MAX: usize = 4000;
const ESCAPED: &str = "\\`*_[]<>|#~&";

fn is_hidden(c: char) -> bool {
    c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
}

fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_string(),
    }
}

fn one_line(text: &str) -> String {
    let spaced: String = text.chars().map(|c| if is_hidden(c) { ' ' } else { c }).collect();
    cut(&spaced.split_whitespace().collect::<Vec<_>>().join(" "), INLINE_MAX)
}

pub(super) fn inline(text: &str) -> String {
    let line = one_line(text);
    if line.is_empty() {
        return "(not given)".to_string();
    }
    let digits = line.chars().take_while(char::is_ascii_digit).count();
    let list_marker =
        if line.starts_with(['-', '+', '=']) { Some(0) } else { (digits > 0 && line[digits..].starts_with(['.', ')'])).then_some(digits) };
    let mut escaped = String::new();
    for (at, c) in line.char_indices() {
        if ESCAPED.contains(c) || list_marker == Some(at) {
            escaped.push('\\');
        }
        escaped.push(c);
    }
    escaped
}

fn longest_backticks(text: &str) -> usize {
    text.split(|c| c != '`').map(str::len).max().unwrap_or(0)
}

pub(super) fn code(text: &str) -> String {
    let line = one_line(text);
    if line.is_empty() {
        return "(not given)".to_string();
    }
    let fence = "`".repeat(longest_backticks(&line) + 1);
    let pad = if line.starts_with('`') || line.ends_with('`') { " " } else { "" };
    format!("{fence}{pad}{line}{pad}{fence}")
}

pub(super) fn cell_code(text: &str) -> String {
    code(&text.replace('\\', "/")).replace('|', "\\|")
}

pub(super) fn fenced(text: &str) -> String {
    let kept: String = text.replace("\r\n", "\n").chars().map(|c| if is_hidden(c) && c != '\n' && c != '\t' { ' ' } else { c }).collect();
    let kept = cut(&kept, BLOCK_MAX);
    let fence = "`".repeat(longest_backticks(&kept).max(2) + 1);
    format!("{fence}text\n{}\n{fence}", kept.trim_end_matches('\n'))
}
