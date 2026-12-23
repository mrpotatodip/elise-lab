use super::{ascii, Route};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

const LISTED_ONE_BY_ONE: usize = 100;
const REST_OF_FILE: &str = "routes the map left out";
const METHODS: [&str; 8] = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD", "ALL"];
const SERVER_FN: &str = "serverFn:";

fn same_shape(path: &str) -> String {
    let parts: Vec<&str> = path
        .split('/')
        .filter(|part| !part.is_empty())
        .map(|part| if part.starts_with([':', '$', '[', '{']) { "*" } else { part })
        .collect();
    parts.join("/")
}

struct Named {
    whole: String,
    file: String,
    method: Option<String>,
    path: Option<String>,
}

fn named(surface: &str) -> Option<Named> {
    let whole = surface.trim().trim_start_matches("./");
    let (file, rest) = whole.split_once('#')?;
    let mut words = rest.split_whitespace().peekable();
    let method = words.next_if(|word| METHODS.contains(&word.to_ascii_uppercase().as_str())).map(str::to_ascii_uppercase);
    Some(Named { whole: ascii(whole), file: ascii(file), method, path: words.next().map(str::to_string) })
}

fn names(named: &Named, route: &Route, alone_in_file: bool) -> bool {
    if named.file != ascii(&route.file) {
        return false;
    }
    if named.whole == ascii(&format!("{}#{REST_OF_FILE}", route.file)) {
        return true;
    }
    if let Some(function) = route.path.strip_prefix(SERVER_FN) {
        return named.path.as_deref().is_some_and(|path| path.strip_prefix(SERVER_FN).unwrap_or(path) == function);
    }
    let method_fits = named.method.as_deref().is_none_or(|method| method == route.method || method == "ALL" || route.method == "ALL");
    match &named.path {
        Some(path) => method_fits && same_shape(path) == same_shape(&route.path),
        None => alone_in_file && named.method.is_some() && method_fits,
    }
}

fn named_in(list: &Value) -> impl Iterator<Item = (Named, &Value)> {
    list.as_array().into_iter().flatten().filter_map(|entry| Some((named(entry["surface"].as_str()?)?, entry)))
}

fn entry(surface: String, package: &str, file: &str) -> Value {
    json!({ "surface": surface, "boundary": surface, "subsystem": ascii(package), "paths": [file] })
}

fn forgotten<'a>(map: &Value, routes: &'a [Route]) -> Vec<&'a Route> {
    let entries = if map.is_array() { map } else { &map["entries"] };
    let left_out =
        named_in(&map["routes_left_out"]).filter(|(_, entry)| entry["reason"].as_str().is_some_and(|why| !why.trim().is_empty()));
    let answered: Vec<Named> = named_in(entries).chain(left_out).map(|(named, _)| named).collect();
    let mut in_file: BTreeMap<&str, usize> = BTreeMap::new();
    for route in routes {
        *in_file.entry(&route.file).or_default() += 1;
    }
    routes.iter().filter(|route| !answered.iter().any(|named| names(named, route, in_file[route.file.as_str()] == 1))).collect()
}

pub fn add_changed_files(map: &mut Value, files: &[String]) -> usize {
    let list = match map {
        Value::Array(list) => Some(list),
        Value::Object(object) => object.get_mut("entries").and_then(Value::as_array_mut),
        _ => None,
    };
    let Some(list) = list else { return 0 };
    let covers = |file: &str| {
        list.iter().any(|entry| {
            entry["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).any(|path| {
                let path = path.trim_start_matches("./").trim_end_matches('/');
                file == path || file.strip_prefix(path).is_some_and(|rest| rest.starts_with('/'))
            })
        })
    };
    let missing: Vec<&String> = files.iter().filter(|file| !covers(file)).collect();
    let added: Vec<Value> = missing
        .iter()
        .map(|file| {
            let folder = file.rsplit_once('/').map_or(".", |(folder, _)| folder);
            entry(ascii(&format!("{file}#changed code")), folder, file)
        })
        .collect();
    list.extend(added);
    missing.len()
}

pub fn add_forgotten_routes(map: &mut Value, routes: &[Route]) -> usize {
    let missing = forgotten(map, routes);
    let added: Vec<Value> = if missing.len() <= LISTED_ONE_BY_ONE {
        missing.iter().map(|route| entry(route.surface(), &route.package, &route.file)).collect()
    } else {
        let files: BTreeMap<&str, &str> = missing.iter().map(|route| (route.file.as_str(), route.package.as_str())).collect();
        files.into_iter().map(|(file, package)| entry(ascii(&format!("{file}#{REST_OF_FILE}")), package, file)).collect()
    };
    let mut seen = HashSet::new();
    let added: Vec<Value> = added.into_iter().filter(|entry| seen.insert(entry["surface"].to_string())).collect();
    let list = match map {
        Value::Array(list) => Some(list),
        Value::Object(object) => object.get_mut("entries").and_then(Value::as_array_mut),
        _ => None,
    };
    let Some(list) = list else { return 0 };
    list.extend(added);
    missing.len()
}
