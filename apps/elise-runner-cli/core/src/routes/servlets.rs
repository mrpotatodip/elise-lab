use super::frameworks::Source;
use super::{Framework, Route};

const SKIPPED_FOLDERS: [&str; 6] = ["test", "tests", "target", "build", "node_modules", "out"];
const METHODS: [(&str, &str); 7] = [
    ("doGet", "GET"),
    ("doPost", "POST"),
    ("doPut", "PUT"),
    ("doDelete", "DELETE"),
    ("doHead", "HEAD"),
    ("doOptions", "OPTIONS"),
    ("doTrace", "TRACE"),
];

fn outside_skipped(path: &str) -> bool {
    !path.split('/').any(|part| SKIPPED_FOLDERS.contains(&part))
}

pub(super) fn is_java(path: &str) -> bool {
    path.ends_with(".java") && outside_skipped(path)
}

pub(super) fn is_web_xml(path: &str) -> bool {
    (path == "WEB-INF/web.xml" || path.ends_with("/WEB-INF/web.xml")) && outside_skipped(path)
}

fn is_pattern(text: &str) -> bool {
    text.starts_with('/') || text.starts_with("*.")
}

fn servlet_route(source: &Source, method: &str, path: &str, line: u64) -> Route {
    Route {
        framework: Framework::Servlet,
        method: method.to_string(),
        path: path.to_string(),
        file: source.file.to_string(),
        package: source.package.to_string(),
        line,
    }
}

fn without_java_comments(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut kept = String::with_capacity(text.len());
    let (mut at, mut quote) = (0, None::<char>);
    while at < chars.len() {
        let (c, next) = (chars[at], chars.get(at + 1).copied());
        if let Some(open) = quote {
            kept.push(c);
            if c == '\\' {
                kept.extend(next);
                at += 1;
            } else if c == open || c == '\n' {
                quote = None;
            }
            at += 1;
        } else if c == '/' && next == Some('/') {
            while at < chars.len() && chars[at] != '\n' {
                at += 1;
            }
        } else if c == '/' && next == Some('*') {
            at += 2;
            while at < chars.len() && !(chars[at] == '*' && chars.get(at + 1) == Some(&'/')) {
                kept.push(if chars[at] == '\n' { '\n' } else { ' ' });
                at += 1;
            }
            at += 2;
        } else {
            if c == '"' {
                quote = Some(c);
            }
            kept.push(c);
            at += 1;
        }
    }
    kept
}

fn strings_in(text: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut current: Option<String> = None;
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        match (&mut current, c) {
            (Some(open), '\\') => open.extend(chars.next()),
            (Some(_), '"') => found.extend(current.take()),
            (Some(open), c) => open.push(c),
            (None, '"') => current = Some(String::new()),
            (None, _) => {}
        }
    }
    found
}

fn annotation_paths(arguments: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let (mut depth, mut from, mut quoted) = (0i32, 0, false);
    let bytes = arguments.as_bytes();
    for (at, byte) in bytes.iter().enumerate() {
        match byte {
            b'"' if at == 0 || bytes[at - 1] != b'\\' => quoted = !quoted,
            b'{' | b'(' if !quoted => depth += 1,
            b'}' | b')' if !quoted => depth -= 1,
            b',' if !quoted && depth == 0 => {
                parts.push(&arguments[from..at]);
                from = at + 1;
            }
            _ => {}
        }
    }
    parts.push(&arguments[from..]);
    parts
        .into_iter()
        .filter_map(|part| match part.split_once('=') {
            Some((key, value)) if !part.trim_start().starts_with('"') => matches!(key.trim(), "value" | "urlPatterns").then_some(value),
            _ => Some(part),
        })
        .flat_map(strings_in)
        .filter(|path| is_pattern(path))
        .collect()
}

pub(super) fn java_routes(source: &Source, text: &str) -> Vec<Route> {
    let code = without_java_comments(text);
    let imports_servlet = code
        .lines()
        .any(|line| line.trim_start().starts_with("import ") && (line.contains("javax.servlet") || line.contains("jakarta.servlet")));
    if !imports_servlet {
        return Vec::new();
    }
    let methods: Vec<&str> = METHODS.iter().filter(|(name, _)| code.contains(&format!("{name}("))).map(|(_, method)| *method).collect();
    let methods = if methods.is_empty() { vec!["ALL"] } else { methods };
    let mut found = Vec::new();
    for (from, _) in code.match_indices("@WebServlet") {
        let line_start = code[..from].rfind('\n').map_or(0, |at| at + 1);
        if !code[line_start..from].trim().is_empty() {
            continue;
        }
        let rest = &code[from + "@WebServlet".len()..];
        let Some(inner) = rest.trim_start().strip_prefix('(') else { continue };
        let Some(close) = closing(inner) else { continue };
        let line = code[..from].matches('\n').count() as u64 + 1;
        for path in annotation_paths(&inner[..close]) {
            found.extend(methods.iter().map(|method| servlet_route(source, method, &path, line)));
        }
    }
    found
}

fn closing(text: &str) -> Option<usize> {
    let (mut depth, mut quoted, mut escaped) = (1i32, false, false);
    for (at, c) in text.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\\' if quoted => escaped = true,
            '"' => quoted = !quoted,
            '(' if !quoted => depth += 1,
            ')' if !quoted => {
                depth -= 1;
                if depth == 0 {
                    return Some(at);
                }
            }
            _ => {}
        }
    }
    None
}

fn without_xml_comments(text: &str) -> String {
    let mut kept = String::new();
    let mut rest = text;
    while let Some(from) = rest.find("<!--") {
        kept.push_str(&rest[..from]);
        let after = &rest[from..];
        let end = after.find("-->").map_or(after.len(), |end| end + 3);
        kept.extend(after[..end].chars().map(|c| if c == '\n' { '\n' } else { ' ' }));
        rest = &after[end..];
    }
    kept.push_str(rest);
    kept
}

pub(super) fn web_xml_routes(source: &Source, text: &str) -> Vec<Route> {
    let xml = without_xml_comments(text);
    if !xml.contains("<web-app") {
        return Vec::new();
    }
    let mut found = Vec::new();
    let mut rest = xml.as_str();
    while let Some(from) = rest.find("<servlet-mapping>") {
        let block = &rest[from..];
        let end = block.find("</servlet-mapping>").unwrap_or(block.len());
        let before = xml.len() - rest.len() + from;
        let mut inside = &block[..end];
        while let Some(open) = inside.find("<url-pattern>") {
            let value = &inside[open + "<url-pattern>".len()..];
            let Some(close) = value.find("</url-pattern>") else { break };
            let path = value[..close].trim();
            if is_pattern(path) {
                let at = before + (block.len() - inside.len()) + open;
                found.push(servlet_route(source, "ALL", path, xml[..at].matches('\n').count() as u64 + 1));
            }
            inside = &value[close..];
        }
        rest = &block[end..];
    }
    found
}
