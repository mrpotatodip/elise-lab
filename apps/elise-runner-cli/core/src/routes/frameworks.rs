use super::tokens::{tokens, Kind, Token};
use super::{Framework, Route};
use std::collections::BTreeSet;

const VERBS: [&str; 8] = ["get", "post", "put", "patch", "delete", "options", "head", "all"];
const EXPORTS: [&str; 7] = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"];
const ROUTER_NAMES: [&str; 5] = ["app", "router", "route", "routes", "api"];
const CODE_ENDINGS: [&str; 8] = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];

pub(super) struct Source<'a> {
    pub(super) file: &'a str,
    pub(super) package: &'a str,
    pub(super) dependencies: &'a BTreeSet<String>,
}

pub(super) fn is_code(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    CODE_ENDINGS.iter().any(|ending| name.ends_with(ending))
        && ![".d.ts", ".min.js"].iter().any(|ending| name.ends_with(ending))
        && ![".test.", ".spec."].iter().any(|part| name.contains(part))
        && !path.split('/').any(|part| matches!(part, "node_modules" | ".next" | ".output" | "__tests__" | "__mocks__"))
}

pub(super) fn routes_in(source: &Source, text: &str) -> Vec<Route> {
    let code = Code::new(tokens(text));
    let mut found = Vec::new();
    next_routes(source, &code, &mut found);
    server_routes(source, &code, &mut found);
    start_routes(source, &code, &mut found);
    react_routes(source, &code, &mut found);
    found
}

const ROUTER_MAKERS: [&str; 5] = ["createBrowserRouter", "createHashRouter", "createMemoryRouter", "createRoutesFromElements", "useRoutes"];

fn react_routes(source: &Source, code: &Code, found: &mut Vec<Route>) {
    if !(code.imports("react-router") || code.imports("react-router-dom")) {
        return;
    }
    let mut add = |path: &str, at: usize| found.push(route(source, Framework::ReactRouter, "GET", path, code.line(at)));
    for at in 0..code.len() {
        if code.is(at, '<') && code.word(at + 1) == Some("Route") && code.word(at + 2).is_some() {
            let mut key = at + 2;
            while key < code.len() && !code.is(key, '>') && !code.is(key, '/') {
                if code.word(key) == Some("path") && code.is(key + 1, '=') {
                    if let Some(path) = code.text(key + 2) {
                        add(path, at);
                    }
                    break;
                }
                key = if code.opens(key) { code.end_of(key) + 1 } else { key + 1 };
            }
        }
        if !code.word(at).is_some_and(|call| ROUTER_MAKERS.contains(&call)) {
            continue;
        }
        let open = at + 1;
        if code.is(open, '(') {
            for key in open + 1..code.end_of(open) {
                if code.word(key) == Some("path") && code.is(key + 1, ':') && !code.is(key.wrapping_sub(1), '.') {
                    if let Some(path) = code.text(key + 2) {
                        add(path, key);
                    }
                }
            }
        }
    }
}

struct Code {
    tokens: Vec<Token>,
    ends: Vec<usize>,
}

impl Code {
    fn len(&self) -> usize {
        self.tokens.len()
    }

    fn line(&self, at: usize) -> u64 {
        self.tokens.get(at).map_or(1, |token| token.line)
    }

    fn word(&self, at: usize) -> Option<&str> {
        match self.tokens.get(at).map(|token| &token.kind) {
            Some(Kind::Word(word)) => Some(word),
            _ => None,
        }
    }

    fn text(&self, at: usize) -> Option<&str> {
        match self.tokens.get(at).map(|token| &token.kind) {
            Some(Kind::Text { value, fixed: true }) => Some(value),
            _ => None,
        }
    }

    fn is(&self, at: usize, mark: char) -> bool {
        matches!(self.tokens.get(at).map(|token| &token.kind), Some(Kind::Mark(found)) if *found == mark)
    }

    fn opens(&self, at: usize) -> bool {
        ['(', '[', '{'].iter().any(|mark| self.is(at, *mark))
    }

    fn closes(&self, at: usize) -> bool {
        [')', ']', '}'].iter().any(|mark| self.is(at, *mark))
    }

    fn new(tokens: Vec<Token>) -> Code {
        let mut ends = vec![tokens.len(); tokens.len()];
        let mut open = Vec::new();
        for (at, token) in tokens.iter().enumerate() {
            match token.kind {
                Kind::Mark('(' | '[' | '{') => open.push(at),
                Kind::Mark(')' | ']' | '}') => {
                    if let Some(from) = open.pop() {
                        ends[from] = at;
                    }
                }
                _ => {}
            }
        }
        Code { tokens, ends }
    }

    fn end_of(&self, open: usize) -> usize {
        self.ends.get(open).copied().unwrap_or(self.len())
    }

    fn value_end(&self, from: usize) -> usize {
        let mut at = from;
        while at < self.len() && !self.is(at, ',') && !self.closes(at) {
            at = if self.opens(at) { self.end_of(at) + 1 } else { at + 1 };
        }
        at.min(self.len())
    }

    fn after_generics(&self, at: usize) -> usize {
        if !self.is(at, '<') {
            return at;
        }
        let mut depth = 0i32;
        for next in at..self.len().min(at + 200) {
            if self.is(next, '<') {
                depth += 1;
            } else if self.is(next, '>') && !self.is(next - 1, '=') {
                depth -= 1;
                if depth == 0 {
                    return next + 1;
                }
            }
        }
        at
    }

    fn property(&self, open: usize, name: &str) -> Option<usize> {
        let end = self.end_of(open);
        let mut at = open + 1;
        while at < end {
            if (self.word(at) == Some(name) || self.text(at) == Some(name)) && self.is(at + 1, ':') {
                return Some(at + 2);
            }
            at = if self.opens(at) { self.end_of(at) + 1 } else { at + 1 };
        }
        None
    }

    fn texts(&self, at: usize) -> (Vec<&str>, usize) {
        if let Some(text) = self.text(at) {
            return (vec![text], at + 1);
        }
        if !self.is(at, '[') {
            return (Vec::new(), at);
        }
        let end = self.end_of(at);
        ((at + 1..end).filter_map(|inner| self.text(inner)).collect(), end + 1)
    }

    fn imports(&self, package: &str) -> bool {
        (1..self.len()).any(|at| {
            let named = self.text(at).is_some_and(|text| text == package || text.starts_with(&format!("{package}/")));
            named && (matches!(self.word(at - 1), Some("from" | "import")) || (at >= 2 && self.word(at - 2) == Some("require")))
        })
    }
}

fn route(source: &Source, framework: Framework, method: &str, path: &str, line: u64) -> Route {
    Route {
        framework,
        method: method.to_ascii_uppercase(),
        path: path.to_string(),
        file: source.file.to_string(),
        package: source.package.to_string(),
        line,
    }
}

fn is_path(text: &str) -> bool {
    text.starts_with('/') || text == "*"
}

fn router_like(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    ROUTER_NAMES.contains(&lower.as_str()) || ["App", "Router", "Routes", "Route", "Api"].iter().any(|end| name.ends_with(end))
}

fn server_routes(source: &Source, code: &Code, found: &mut Vec<Route>) {
    let imported = [("hono", Framework::Hono), ("@hono/zod-openapi", Framework::Hono), ("express", Framework::Express)]
        .into_iter()
        .find(|(package, _)| code.imports(package))
        .map(|(_, framework)| framework);
    let depended = [("hono", Framework::Hono), ("express", Framework::Express)]
        .into_iter()
        .find(|(package, _)| source.dependencies.contains(*package))
        .map(|(_, framework)| framework);
    let Some(framework) = imported.or(depended) else {
        return;
    };
    for at in 0..code.len() {
        if code.word(at) == Some("createRoute") && code.is(at + 1, '(') && code.is(at + 2, '{') {
            let method = code.property(at + 2, "method").and_then(|value| code.text(value));
            let path = code.property(at + 2, "path").and_then(|value| code.text(value));
            if let (Some(method), Some(path)) = (method, path) {
                found.push(route(source, Framework::Hono, method, path, code.line(at)));
            }
        }
        if !code.is(at, '.') {
            continue;
        }
        let Some(verb) = code.word(at + 1) else { continue };
        let open = code.after_generics(at + 2);
        if !code.is(open, '(') {
            continue;
        }
        let before = at.checked_sub(1);
        let routerish = before.is_some_and(|before| code.is(before, ')') || code.word(before).is_some_and(router_like));
        if imported.is_none() && !routerish {
            continue;
        }
        let line = code.line(at + 1);
        if VERBS.contains(&verb) {
            if let Some(path) = code.text(open + 1).filter(|path| is_path(path) && code.is(open + 2, ',')) {
                found.push(route(source, framework, verb, path, line));
            }
        } else if verb == "on" {
            let (methods, after) = code.texts(open + 1);
            let known = !methods.is_empty() && methods.iter().all(|method| VERBS.contains(&method.to_ascii_lowercase().as_str()));
            if known && code.is(after, ',') {
                for path in code.texts(after + 1).0.into_iter().filter(|path| is_path(path)) {
                    found.extend(methods.iter().map(|method| route(source, framework, method, path, line)));
                }
            }
        } else if verb == "route" {
            let Some(path) = code.text(open + 1).filter(|path| is_path(path) && code.is(open + 2, ')')) else { continue };
            let mut next = open + 3;
            while let Some(chained) = code.word(next + 1).filter(|word| code.is(next, '.') && VERBS.contains(word)) {
                if !code.is(next + 2, '(') {
                    break;
                }
                found.push(route(source, framework, chained, path, code.line(next + 1)));
                next = code.end_of(next + 2) + 1;
            }
        }
    }
}

fn next_path(source: &Source) -> Option<(String, bool)> {
    let inside = match source.package {
        "." => source.file,
        package => source.file.strip_prefix(package)?.strip_prefix('/')?,
    };
    let inside = inside.strip_prefix("src/").unwrap_or(inside);
    let (stem, _) = inside.rsplit_once('.')?;
    if let Some(rest) = stem.strip_prefix("app/").and_then(|rest| format!("/{rest}").strip_suffix("/route").map(str::to_string)) {
        let parts: Vec<&str> = rest.split('/').filter(|part| !part.is_empty()).collect();
        if parts.iter().any(|part| part.starts_with('_')) {
            return None;
        }
        let shown: Vec<&str> = parts.into_iter().filter(|part| !part.starts_with('(') && !part.starts_with('@')).collect();
        return Some((format!("/{}", shown.join("/")), true));
    }
    let rest = stem.strip_prefix("pages/api/")?;
    let rest = rest.strip_suffix("/index").unwrap_or(if rest == "index" { "" } else { rest });
    Some((if rest.is_empty() { "/api".to_string() } else { format!("/api/{rest}") }, false))
}

fn exported_methods(code: &Code) -> Vec<(&str, u64)> {
    let mut found = Vec::new();
    for at in 0..code.len() {
        if code.word(at) != Some("export") {
            continue;
        }
        let mut next = at + 1;
        if code.word(next) == Some("async") {
            next += 1;
        }
        let named = match code.word(next) {
            Some("function") => next + 1 + usize::from(code.is(next + 1, '*')),
            Some("const" | "let" | "var") => next + 1,
            _ => next,
        };
        if code.is(named, '{') {
            let end = code.end_of(named);
            for inner in named + 1..end {
                let kept = code.is(inner + 1, ',') || inner + 1 == end;
                if let Some(name) = code.word(inner).filter(|name| kept && EXPORTS.contains(name)) {
                    found.push((name, code.line(inner)));
                }
            }
        } else if let Some(name) = code.word(named).filter(|name| EXPORTS.contains(name)) {
            found.push((name, code.line(named)));
        }
    }
    found
}

fn next_routes(source: &Source, code: &Code, found: &mut Vec<Route>) {
    if !source.dependencies.contains("next") {
        return;
    }
    let Some((path, app_router)) = next_path(source) else { return };
    let methods = if app_router { exported_methods(code) } else { Vec::new() };
    if methods.is_empty() {
        found.push(route(source, Framework::Next, "ALL", &path, 1));
    }
    found.extend(methods.into_iter().map(|(method, line)| route(source, Framework::Next, method, &path, line)));
}

fn handler_keys(code: &Code, from: usize) -> Vec<(&str, u64)> {
    let end = code.value_end(from);
    (from..end)
        .filter(|&at| {
            let keyed = at > 0 && (code.is(at - 1, '{') || code.is(at - 1, ',') || code.word(at - 1) == Some("async"));
            keyed && [':', ',', '(', '}'].iter().any(|mark| code.is(at + 1, *mark))
        })
        .filter_map(|at| code.word(at).filter(|name| EXPORTS.contains(name)).map(|name| (name, code.line(at))))
        .collect()
}

fn declares_file_route(word: &str) -> bool {
    matches!(word, "createFileRoute" | "createServerFileRoute" | "createAPIFileRoute")
}

fn start_routes(source: &Source, code: &Code, found: &mut Vec<Route>) {
    for at in 0..code.len() {
        let Some(call) = code.word(at) else { continue };
        let open = code.after_generics(at + 1);
        if !code.is(open, '(') {
            continue;
        }
        if call == "createServerFn" {
            let method = code.is(open + 1, '{').then(|| code.property(open + 1, "method")).flatten().and_then(|value| code.text(value));
            let name = at.checked_sub(2).filter(|_| code.is(at - 1, '=')).and_then(|name| code.word(name));
            let name = name.map_or_else(|| format!("line-{}", code.line(at)), str::to_string);
            found.push(route(source, Framework::TanStackStart, method.unwrap_or("GET"), &format!("serverFn:{name}"), code.line(at)));
            continue;
        }
        if !declares_file_route(call) {
            continue;
        }
        let path = code.text(open + 1).unwrap_or("(file route)");
        let next = (at + 1..code.len()).find(|&next| code.word(next).is_some_and(declares_file_route)).unwrap_or(code.len());
        let handlers = if call == "createAPIFileRoute" {
            let second = code.end_of(open) + 1;
            code.is(second, '(').then_some(second + 1)
        } else {
            (open..next).find_map(|key| match code.word(key) {
                Some("handlers") if code.is(key + 1, ':') => Some(key + 2),
                Some("methods") if code.is(key.wrapping_sub(1), '.') && code.is(key + 1, '(') => Some(key + 2),
                _ => None,
            })
        };
        let Some(from) = handlers else { continue };
        let methods = handler_keys(code, from);
        if methods.is_empty() {
            found.push(route(source, Framework::TanStackStart, "ALL", path, code.line(at)));
        }
        found.extend(methods.into_iter().map(|(method, line)| route(source, Framework::TanStackStart, method, path, line)));
    }
}
