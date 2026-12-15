use crate::cli_archives;
use crate::cli_repos::{BranchRow, ProjectRow, RepoDetailRow, RepoRow};
use crate::engine_client::{Denied, EngineClient};
use crate::repo_name::{self, Found, RepoName};
use crate::scan_start::NewRepo;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct Removed {
    repos: Vec<RepoRow>,
}

#[derive(Deserialize)]
struct Branches {
    branches: Vec<BranchRow>,
}

pub async fn list_removed_repos(client: &EngineClient<'_>) -> Result<Vec<RepoRow>, Denied> {
    Ok(client.get::<Removed>("/repos", &[("removed", "true".to_string())]).await?.repos)
}

pub fn find_removed<'a>(removed: &'a [RepoRow], text: &str) -> Result<Found<'a>, String> {
    if let Some(app) = cli_archives::find_app(removed, text) {
        return Ok(Found::One(app));
    }
    match repo_name::parse(text) {
        Ok(RepoName::Current) => Err("`.` cannot name a removed repo. Name it by URL, owner/name, Upload app name or ID.".to_string()),
        Ok(name) => Ok(repo_name::find(removed, &name)),
        Err(_) if cli_archives::app_name_problem(text.trim()).is_none() => Ok(Found::None),
        Err(message) => Err(message),
    }
}

pub async fn add_repo(client: &EngineClient<'_>, repo: &NewRepo) -> Result<RepoDetailRow, Denied> {
    client.post("/repos", &json!({ "provider": repo.provider, "repo": repo.url })).await
}

pub async fn add_branch(client: &EngineClient<'_>, repo_id: &str, name: &str) -> Result<Vec<BranchRow>, Denied> {
    Ok(client.post::<Branches>(&format!("/repos/{repo_id}/branches"), &json!({ "name": name })).await?.branches)
}

pub async fn remove_repo(client: &EngineClient<'_>, repo_id: &str) -> Result<(), Denied> {
    client.delete::<Value>(&format!("/repos/{repo_id}")).await.map(|_| ())
}

pub async fn restore_repo(client: &EngineClient<'_>, repo_id: &str) -> Result<RepoDetailRow, Denied> {
    client.post(&format!("/repos/{repo_id}/restore"), &json!({})).await
}

pub async fn create_project(client: &EngineClient<'_>, name: &str) -> Result<ProjectRow, Denied> {
    client.post("/projects", &json!({ "name": name })).await
}

pub async fn rename_project(client: &EngineClient<'_>, project_id: &str, name: &str) -> Result<ProjectRow, Denied> {
    client.patch(&format!("/projects/{project_id}"), &json!({ "name": name })).await
}

pub async fn delete_project(client: &EngineClient<'_>, project_id: &str) -> Result<(), Denied> {
    client.delete::<Value>(&format!("/projects/{project_id}")).await.map(|_| ())
}

pub async fn move_repo(client: &EngineClient<'_>, repo_id: &str, project_id: Option<&str>) -> Result<(), Denied> {
    client.put::<Value>(&format!("/repos/{repo_id}/project"), &json!({ "projectId": project_id })).await.map(|_| ())
}

#[derive(Deserialize)]
pub struct RoleSet {
    pub role: Option<String>,
}

pub async fn set_role(client: &EngineClient<'_>, repo_id: &str, role: Option<&str>) -> Result<RoleSet, Denied> {
    client.put(&format!("/repos/{repo_id}/project-role"), &json!({ "role": role })).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrossCheckStarted {
    pub job_id: String,
    pub repos: u64,
}

pub async fn start_cross_check(client: &EngineClient<'_>, project_id: &str, runner_id: &str) -> Result<CrossCheckStarted, Denied> {
    client.post(&format!("/projects/{project_id}/cross-check"), &json!({ "runner_id": runner_id })).await
}

#[derive(Debug, PartialEq)]
pub enum FoundProject<'a> {
    One(&'a ProjectRow),
    None,
    Many(Vec<&'a ProjectRow>),
}

pub fn find_project<'a>(projects: &'a [ProjectRow], text: &str) -> FoundProject<'a> {
    let text = text.trim();
    if let Some(project) = projects.iter().find(|project| project.id.eq_ignore_ascii_case(text)) {
        return FoundProject::One(project);
    }
    let named: Vec<&ProjectRow> = projects.iter().filter(|project| project.name.to_lowercase() == text.to_lowercase()).collect();
    match named.len() {
        0 => FoundProject::None,
        1 => FoundProject::One(named[0]),
        _ => FoundProject::Many(named),
    }
}

#[cfg(test)]
mod tests {
    use super::{find_project, FoundProject};
    use crate::cli_repos::ProjectRow;

    fn project(id: &str, name: &str) -> ProjectRow {
        ProjectRow { id: id.to_string(), name: name.to_string() }
    }

    #[test]
    fn a_project_is_named_by_id_or_by_name_with_case_ignored() {
        let projects = [project("b1", "Core platform"), project("b2", "Mobile")];

        assert_eq!(find_project(&projects, "b2"), FoundProject::One(&projects[1]));
        assert_eq!(find_project(&projects, " core PLATFORM "), FoundProject::One(&projects[0]));
        assert_eq!(find_project(&projects, "web"), FoundProject::None);
    }

    #[test]
    fn two_projects_with_one_name_are_ambiguous() {
        let projects = [project("b1", "Core"), project("b2", "core")];

        assert!(matches!(find_project(&projects, "Core"), FoundProject::Many(found) if found.len() == 2));
    }
}
