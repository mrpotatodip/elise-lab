mod cover;
mod frameworks;
mod servlets;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_servlet_react;
mod tokens;

pub use cover::{add_changed_files, add_forgotten_routes};

use crate::repo_files::{list_files, RepoFile};
use crate::repo_index::in_scope;
use frameworks::{is_code, routes_in, Source};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;

pub const ROUTE_LIST_FILE: &str = "route-list.json";
const MAX_SOURCE_BYTES: u64 = 400_000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Framework {
    Hono,
    Express,
    Next,
    TanStackStart,
    ReactRouter,
    Servlet,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Route {
    pub framework: Framework,
    pub method: String,
    pub path: String,
    pub file: String,
    #[serde(skip)]
    pub package: String,
    pub line: u64,
}

impl Route {
    pub fn surface(&self) -> String {
        ascii(&format!("{}#{} {}", self.file, self.method, self.path))
    }
}

fn ascii(text: &str) -> String {
    text.chars().map(|c| if c == ' ' || c.is_ascii_graphic() { c.to_string() } else { c.escape_unicode().to_string() }).collect()
}

fn usable_file(path: &str) -> bool {
    path.chars().all(|c| c == ' ' || c.is_ascii_graphic() || c.is_alphanumeric())
        && !path.contains([':', '\\'])
        && path.trim() == path
        && !path.starts_with('~')
        && !path.split('/').any(|part| {
            let stem = part.split('.').next().unwrap_or(part).to_ascii_lowercase();
            let numbered = stem.len() == 4
                && (stem.starts_with("com") || stem.starts_with("lpt"))
                && stem.ends_with(|c: char| c != '0' && c.is_ascii_digit());
            part.ends_with([' ', '.']) || numbered || ["con", "prn", "aux", "nul", "clock$", "conin$", "conout$"].contains(&stem.as_str())
        })
}

fn read_capped(path: &Path) -> Option<String> {
    let mut bytes = Vec::new();
    fs::File::open(path).ok()?.take(MAX_SOURCE_BYTES + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= MAX_SOURCE_BYTES).then(|| String::from_utf8_lossy(&bytes).into_owned())
}

struct Package {
    folder: String,
    dependencies: BTreeSet<String>,
}

fn holds(folder: &str, file: &str) -> bool {
    folder == "." || file.strip_prefix(folder).is_some_and(|rest| rest.starts_with('/'))
}

fn packages(repo: &Path, files: &[RepoFile]) -> Vec<Package> {
    files
        .iter()
        .filter(|file| file.path == "package.json" || file.path.ends_with("/package.json"))
        .filter(|file| !file.path.split('/').any(|part| part == "node_modules"))
        .map(|file| {
            let manifest: Value = read_capped(&repo.join(&file.path)).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
            let dependencies = ["dependencies", "devDependencies", "peerDependencies"]
                .iter()
                .filter_map(|field| manifest[*field].as_object())
                .flat_map(|named| named.keys().cloned())
                .collect();
            let folder = file.path.rsplit_once('/').map_or(".", |(folder, _)| folder).to_string();
            Package { folder, dependencies }
        })
        .collect()
}

#[derive(Clone, Copy)]
enum FileKind {
    Script,
    Java,
    WebXml,
}

pub fn list_routes(repo: &Path, scope_paths: &[String]) -> std::io::Result<Vec<Route>> {
    let files = list_files(repo)?.files;
    let packages = packages(repo, &files);
    let mut routes = Vec::new();
    let mut seen = HashSet::new();
    for file in &files {
        let wanted = !file.binary && (scope_paths.is_empty() || in_scope(&file.path, scope_paths));
        if !wanted || !usable_file(&file.path) {
            continue;
        }
        let kind = if is_code(&file.path) {
            FileKind::Script
        } else if servlets::is_java(&file.path) {
            FileKind::Java
        } else if servlets::is_web_xml(&file.path) {
            FileKind::WebXml
        } else {
            continue;
        };
        let Some(text) = read_capped(&repo.join(&file.path)) else { continue };
        let around: Vec<&Package> = packages.iter().filter(|package| holds(&package.folder, &file.path)).collect();
        let nearest = around.iter().max_by_key(|package| if package.folder == "." { 0 } else { package.folder.len() });
        let folder = file.path.rsplit_once('/').map_or(".", |(folder, _)| folder);
        let package = nearest.map_or(".", |package| package.folder.as_str());
        let dependencies = around.iter().flat_map(|package| package.dependencies.iter().cloned()).collect();
        let source = Source { file: &file.path, package, dependencies: &dependencies };
        let listed = match kind {
            FileKind::Script => routes_in(&source, &text),
            FileKind::Java => servlets::java_routes(&source, &text),
            FileKind::WebXml => servlets::web_xml_routes(&source, &text),
        };
        for mut route in listed {
            if route.package == "." {
                route.package = folder.to_string();
            }
            if seen.insert(route.surface()) {
                routes.push(route);
            }
        }
    }
    Ok(routes)
}

pub fn write_route_list(repo: &Path, out: &Path, scope_paths: &[String]) -> std::io::Result<()> {
    fs::create_dir_all(out)?;
    let _ = fs::remove_file(out.join(ROUTE_LIST_FILE));
    let routes = list_routes(repo, scope_paths)?;
    if routes.is_empty() {
        return Ok(());
    }
    let lines: Vec<String> = routes
        .iter()
        .map(|route| {
            let mut entry = serde_json::json!(route);
            entry["surface"] = route.surface().into();
            entry.to_string()
        })
        .collect();
    fs::write(out.join(ROUTE_LIST_FILE), format!("{{\"routes\":[\n{}\n]}}\n", lines.join(",\n")))
}
