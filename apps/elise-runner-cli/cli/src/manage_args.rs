use crate::args::Parsed;
use crate::line::{typed_name, Line};

#[derive(Debug, PartialEq)]
pub enum Request {
    ReposAdd { url: String, json: bool },
    ReposRemove { repo: String, yes: bool, json: bool },
    ReposRestore { repo: String, json: bool },
    ReposMove { repo: String, project: Option<String>, json: bool },
    BranchesAdd { repo: String, name: String, json: bool },
    ProjectsList { json: bool },
    ProjectsCreate { name: String, json: bool },
    ProjectsRename { project: String, name: String, json: bool },
    ProjectsDelete { project: String, yes: bool, json: bool },
}

pub const COMMANDS: [&str; 9] = [
    "repos-add",
    "repos-remove",
    "repos-restore",
    "repos-move",
    "branches-add",
    "projects-list",
    "projects-create",
    "projects-rename",
    "projects-delete",
];

fn build(command: &str, line: &Line) -> Result<Request, String> {
    let json = line.switch("--json");
    let yes = line.switch("--yes");
    let words = line.words();
    let positional: Vec<&str> = words.iter().map(String::as_str).collect();
    let usage = |text: &str| Err(text.to_string());
    match (command, positional.as_slice()) {
        ("repos-add", [url]) => Ok(Request::ReposAdd { url: url.to_string(), json }),
        ("repos-add", _) => usage("`repos add` needs one repo address: `elise repos add <url>`"),
        ("repos-remove", [repo]) => Ok(Request::ReposRemove { repo: repo.to_string(), yes, json }),
        ("repos-remove", _) => usage("`repos remove` needs one repo: `elise repos remove <repo>`"),
        ("repos-restore", [repo]) => Ok(Request::ReposRestore { repo: repo.to_string(), json }),
        ("repos-restore", _) => usage("`repos restore` needs one removed repo: `elise repos restore <repo>`"),
        ("repos-move", [repo, project]) if !line.switch("--none") => {
            Ok(Request::ReposMove { repo: repo.to_string(), project: Some(project.to_string()), json })
        }
        ("repos-move", [repo]) if line.switch("--none") => Ok(Request::ReposMove { repo: repo.to_string(), project: None, json }),
        ("repos-move", _) => usage("`repos move` needs a repo and a Project, or a repo and `--none`: `elise repos move <repo> <project>`"),
        ("branches-add", [repo, name]) => Ok(Request::BranchesAdd { repo: repo.to_string(), name: name.to_string(), json }),
        ("branches-add", _) => usage("`branches add` needs a repo and a branch name: `elise branches add <repo> <name>`"),
        ("projects-list", []) => Ok(Request::ProjectsList { json }),
        ("projects-create", [name]) => Ok(Request::ProjectsCreate { name: name.to_string(), json }),
        ("projects-create", _) => usage("`projects create` needs a name: `elise projects create <name>`"),
        ("projects-rename", [project, name]) => Ok(Request::ProjectsRename { project: project.to_string(), name: name.to_string(), json }),
        ("projects-rename", _) => usage("`projects rename` needs a Project and a new name: `elise projects rename <project> <name>`"),
        ("projects-delete", [project]) => Ok(Request::ProjectsDelete { project: project.to_string(), yes, json }),
        ("projects-delete", _) => usage("`projects delete` needs one Project: `elise projects delete <project>`"),
        _ => Err(format!("too many arguments for `{}`", typed_name(command))),
    }
}

pub fn parse(command: &str, line: &Line) -> Option<Parsed> {
    if !COMMANDS.contains(&command) {
        return None;
    }
    Some(match build(command, line) {
        Ok(request) => Parsed::Command(crate::args::Command::Manage(request)),
        Err(problem) => Parsed::Usage(problem),
    })
}
