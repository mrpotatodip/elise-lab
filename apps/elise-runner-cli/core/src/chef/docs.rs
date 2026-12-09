use super::claude::is_glossary;
use serde::Serialize;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

const FILE_BYTES_MAX: usize = 256 * 1024;
const BYTES_MAX: usize = 768 * 1024;
const FILES_MAX: usize = 500;
const MAP: &str = "GLOSSARY-MAP.md";
const LINK: &str = "](./";
const GLOSSARY_END: &str = "GLOSSARY.md)";

#[derive(Serialize)]
pub(super) struct DocFile {
    path: String,
    content: String,
}

struct Checkout<'a> {
    root: &'a Path,
    bytes: usize,
    files: usize,
}

impl Checkout<'_> {
    fn has(&self, path: &str) -> bool {
        self.root.join(path).exists()
    }

    fn read(&mut self, path: &str) -> Result<DocFile, String> {
        let unreadable = |_| format!("{path} could not be read");
        let real = self.root.join(path).canonicalize().map_err(unreadable)?;
        let inside = real.starts_with(self.root) && real.extension().is_some_and(|extension| extension == "md");
        if !inside || !real.is_file() {
            return Err(format!("{path} leads outside the checkout's docs"));
        }
        let mut bytes = Vec::new();
        File::open(&real).and_then(|file| file.take(FILE_BYTES_MAX as u64 + 1).read_to_end(&mut bytes)).map_err(unreadable)?;
        if bytes.len() > FILE_BYTES_MAX {
            return Err(format!("{path} is larger than 256 KB"));
        }
        self.files += 1;
        if self.files > FILES_MAX {
            return Err(format!("There are more than {FILES_MAX} docs"));
        }
        self.bytes += bytes.len();
        if self.bytes > BYTES_MAX {
            return Err("The docs are larger than 768 KB together".to_string());
        }
        let content = String::from_utf8(bytes).map_err(|_| format!("{path} is not UTF-8 text"))?;
        Ok(DocFile { path: path.to_string(), content })
    }
}

fn is_adr(name: &str) -> bool {
    let Some((number, rest)) = name.split_once('-') else { return false };
    number.len() == 4 && number.bytes().all(|byte| byte.is_ascii_digit()) && rest.len() > ".md".len() && rest.ends_with(".md")
}

fn adr_paths(root: &Path) -> Result<Vec<String>, String> {
    if !root.join("docs/adr").exists() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(root.join("docs/adr")).map_err(|error| format!("docs/adr could not be listed: {error}"))?;
    let mut paths: Vec<String> = entries
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| is_adr(name))
        .map(|name| format!("docs/adr/{name}"))
        .collect();
    paths.sort();
    Ok(paths)
}

fn listed_glossaries(map: &str) -> Vec<&str> {
    let mut listed: Vec<&str> = Vec::new();
    for line in map.lines() {
        let mut rest = line;
        while let Some((_, after)) = rest.split_once(LINK) {
            let Some(end) = after.find(GLOSSARY_END) else { break };
            let path = &after[..end + GLOSSARY_END.len() - 1];
            if !listed.contains(&path) {
                listed.push(path);
            }
            rest = &after[end + GLOSSARY_END.len()..];
        }
    }
    listed
}

pub(super) fn read_docs(root: &Path) -> Result<Vec<DocFile>, String> {
    let root = root.canonicalize().map_err(|error| format!("The checkout could not be opened: {error}"))?;
    let mut checkout = Checkout { root: &root, bytes: 0, files: 0 };
    let mut files = adr_paths(&root)?.iter().map(|path| checkout.read(path)).collect::<Result<Vec<_>, _>>()?;
    let map = checkout.has(MAP).then(|| checkout.read(MAP)).transpose()?;
    let glossaries: Vec<String> = match &map {
        Some(map) => listed_glossaries(&map.content).into_iter().map(String::from).collect(),
        None => vec!["GLOSSARY.md".to_string()],
    };
    files.extend(map);
    for path in glossaries {
        if !is_glossary(&path) {
            return Err(format!("{path} is not a glossary path the Runner reads"));
        }
        if checkout.has(&path) {
            files.push(checkout.read(&path)?);
        }
    }
    Ok(files)
}
