use super::{branch_json, branch_problem, data, invalid, query_value, refusal, repo_json, text_problem, Request, State, SCOPE_REFUSED};
use serde_json::{json, Value};

pub const BRANCH_LIMIT: usize = 25;
pub const BRANCH_LIMIT_MESSAGE: &str = "A repo can track at most 25 branches";

fn body_of(request: &Request) -> Value {
    serde_json::from_str(&request.body).unwrap_or_default()
}

fn removed(repo: &Value) -> bool {
    repo["removedAt"].is_string()
}

fn detail(state: &State, id: &str) -> Value {
    let mut repo = state.repos.iter().find(|repo| repo["id"] == id).cloned().unwrap_or_default();
    repo["branches"] = state.branches.get(id).cloned().unwrap_or_default().into();
    repo["history"] = json!([]);
    repo
}

fn is_admin(request: &Request, state: &State) -> bool {
    let token = request.bearer.clone().unwrap_or_default();
    state.access_scopes.get(&token).map(String::as_str) == Some("admin")
}

fn path_of(url: &str) -> String {
    url.trim_start_matches("https://").split_once('/').map(|(_, path)| path.to_string()).unwrap_or_default()
}

pub fn answer(request: &Request, state: &mut State, segments: &[&str], query: &str) -> Option<(u16, String)> {
    let admin_only = matches!(
        (request.method.as_str(), segments),
        ("DELETE", ["repos", _])
            | ("POST", ["repos", _, "restore"])
            | ("PUT", ["repos", _, "project"])
            | ("PUT", ["repos", _, "project-role"])
            | (_, ["projects"])
            | (_, ["projects", _])
    ) && request.method != "GET";
    if admin_only && !is_admin(request, state) {
        return Some(refusal(403, SCOPE_REFUSED));
    }
    match (request.method.as_str(), segments) {
        ("GET", ["repos"]) => {
            let wanted = query_value(query, "removed").is_some();
            let repos: Vec<&Value> = state.repos.iter().filter(|repo| removed(repo) == wanted).collect();
            Some(data(json!({ "repos": repos })))
        }
        ("POST", ["repos"]) => {
            let body = body_of(request);
            if body["provider"] == "upload" {
                return None;
            }
            state.repo_posts.push(body.clone());
            let url = body["repo"].as_str().unwrap_or_default().to_string();
            let canonical = path_of(&url);
            if let Some(repo) = state.repos.iter_mut().find(|repo| repo["canonical"] == canonical.as_str() && repo["url"] == url.as_str()) {
                repo["removedAt"] = Value::Null;
                let id = repo["id"].as_str().unwrap_or_default().to_string();
                return Some(data(detail(state, &id)));
            }
            let id = format!("c{:07}-0000-4000-8000-000000000000", state.repos.len() + 1);
            let provider = body["provider"].as_str().unwrap_or("github").to_string();
            let host = url.trim_start_matches("https://").split('/').next().map(str::to_string);
            let mut repo = repo_json(&id, &provider, host.as_deref(), &canonical);
            repo["branchNames"] = json!([]);
            repo["defaultBranch"] = Value::Null;
            state.repos.push(repo);
            Some(data(detail(state, &id)))
        }
        ("POST", ["repos", _, "branches"]) if branch_problem(&body_of(request)["name"]).is_some() => {
            Some(invalid(&branch_problem(&body_of(request)["name"]).unwrap_or_default()))
        }
        ("POST", ["projects"]) | ("PATCH", ["projects", _]) if text_problem("name", &body_of(request)["name"], 60).is_some() => {
            Some(invalid(&text_problem("name", &body_of(request)["name"], 60).unwrap_or_default()))
        }
        ("POST", ["repos", id, "branches"]) => {
            let name = body_of(request)["name"].as_str().unwrap_or_default().to_string();
            let branches = state.branches.entry(id.to_string()).or_default();
            if !branches.iter().any(|branch| branch["name"] == name.as_str()) {
                if branches.len() >= BRANCH_LIMIT {
                    return Some(refusal(409, BRANCH_LIMIT_MESSAGE));
                }
                branches.push(branch_json(&name, false, None, None));
            }
            let listed = branches.clone();
            if let Some(repo) = state.repos.iter_mut().find(|repo| repo["id"] == *id) {
                repo["branchNames"] = listed.iter().map(|branch| branch["name"].clone()).collect();
            }
            Some(data(json!({ "branches": listed })))
        }
        ("DELETE", ["repos", id]) => {
            let live = state.repos.iter_mut().find(|repo| repo["id"] == *id && !removed(repo));
            let Some(repo) = live else { return Some(refusal(404, "Repo not found")) };
            repo["removedAt"] = "2026-11-21T10:00:00.000Z".into();
            repo["projectId"] = Value::Null;
            Some(data(json!({ "removed": true })))
        }
        ("POST", ["repos", id, "restore"]) => {
            let gone = state.repos.iter_mut().find(|repo| repo["id"] == *id && removed(repo));
            let Some(repo) = gone else { return Some(refusal(404, "Repo not found")) };
            repo["removedAt"] = Value::Null;
            Some(data(detail(state, id)))
        }
        ("PUT", ["repos", id, "project"]) => {
            let project = body_of(request)["projectId"].clone();
            if !project.is_null() && !state.projects.iter().any(|known| known["id"] == project) {
                return Some(refusal(404, "Project not found"));
            }
            let Some(repo) = state.repos.iter_mut().find(|repo| repo["id"] == *id && !removed(repo)) else {
                return Some(refusal(404, "Repo not found"));
            };
            repo["projectId"] = project.clone();
            Some(data(json!({ "repoId": id, "projectId": project })))
        }
        ("PUT", ["repos", id, "project-role"]) => {
            let role = body_of(request)["role"].clone();
            let Some(repo) = state.repos.iter_mut().find(|repo| repo["id"] == *id && !removed(repo)) else {
                return Some(refusal(404, "Repo not found"));
            };
            if repo["projectId"].is_null() {
                return Some(invalid("A Repo needs a Project before it has a role"));
            }
            repo["role"] = role.clone();
            Some(data(json!({ "repoId": id, "role": role })))
        }
        ("POST", ["projects", id, "cross-check"]) => {
            let Some(project) = state.projects.iter().find(|project| project["id"] == *id) else {
                return Some(refusal(404, "Project not found"));
            };
            let inside = state.repos.iter().filter(|repo| repo["projectId"] == project["id"] && !removed(repo)).count();
            if inside < 2 {
                return Some(invalid("A Cross-check needs a Project with at least two Repos"));
            }
            let body = body_of(request);
            state.cross_check_posts.push((id.to_string(), body));
            Some((201, json!({ "data": { "jobId": "cc_test", "projectId": id, "repos": inside }, "error": null }).to_string()))
        }
        ("POST", ["projects"]) => {
            let name = body_of(request)["name"].as_str().unwrap_or_default().to_string();
            if state.projects.iter().any(|project| project["name"] == name.as_str()) {
                return Some(refusal(409, "A Project with this name already exists"));
            }
            let project = json!({ "id": format!("b{:07}-0000-4000-8000-000000000000", state.projects.len() + 2), "name": name, "createdAt": "2026-11-21T10:00:00.000Z" });
            state.projects.push(project.clone());
            Some((201, json!({ "data": project, "error": null }).to_string()))
        }
        ("PATCH", ["projects", id]) => {
            let name = body_of(request)["name"].as_str().unwrap_or_default().to_string();
            let Some(project) = state.projects.iter_mut().find(|project| project["id"] == *id) else {
                return Some(refusal(404, "Project not found"));
            };
            project["name"] = name.into();
            Some(data(project.clone()))
        }
        ("DELETE", ["projects", id]) => {
            let Some(index) = state.projects.iter().position(|project| project["id"] == *id) else {
                return Some(refusal(404, "Project not found"));
            };
            state.projects.remove(index);
            for repo in state.repos.iter_mut().filter(|repo| repo["projectId"] == *id) {
                repo["projectId"] = Value::Null;
            }
            Some(data(json!({ "id": id })))
        }
        _ => None,
    }
}
