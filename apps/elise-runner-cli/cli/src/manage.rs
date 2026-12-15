use crate::access::{self, Resolved};
use crate::commands::{confirm, fail};
use crate::json;
use crate::manage_args::Request;
use crate::repos::{print_table, repo_json};
use crate::scan::choose_runner;
use crate::scan_args::ScanArgs;
use crate::store::Store;
use crate::Exit;
use elise_runner_core::cli_manage::{self, FoundProject};
use elise_runner_core::cli_repos::{self, ProjectRow, RepoRow};
use elise_runner_core::engine_client::{EngineClient, Scope};
use elise_runner_core::repo_name::Found;
use elise_runner_core::scan_start;
use serde_json::{json, Value};

pub async fn run(store: &Store, request: Request, interactive: bool) -> Exit {
    match request {
        Request::ReposAdd { url, json } => repos_add(store, &url, json).await,
        Request::ReposRemove { repo, yes, json } => repos_remove(store, &repo, yes, interactive, json).await,
        Request::ReposRestore { repo, json } => repos_restore(store, &repo, json).await,
        Request::ReposMove { repo, project, json } => repos_move(store, &repo, project.as_deref(), json).await,
        Request::BranchesAdd { repo, name, json } => branches_add(store, &repo, &name, json).await,
        Request::ProjectsList { json } => projects_list(store, json).await,
        Request::ProjectsCreate { name, json } => projects_create(store, &name, json).await,
        Request::ProjectsRename { project, name, json } => projects_rename(store, &project, &name, json).await,
        Request::ProjectsDelete { project, yes, json } => projects_delete(store, &project, yes, interactive, json).await,
        Request::ProjectsRole { repo, role, json } => projects_role(store, &repo, role.as_deref(), json).await,
        Request::ProjectsCrosscheck { project, runner, json } => projects_crosscheck(store, &project, runner, json).await,
    }
}

async fn projects_role(store: &Store, text: &str, role: Option<&str>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let repo = match access::repo(&client, text, json).await {
        Ok(target) => target.repo,
        Err(exit) => return exit,
    };
    let set = match cli_manage::set_role(&client, &repo.id, role.map(str::trim)).await {
        Ok(set) => set,
        Err(why) => return access::denied(json, why),
    };
    match &set.role {
        Some(role) => json::say(json, &format!("{} is the {role} of its Project.", repo.name())),
        None => json::say(json, &format!("Cleared the role of {}.", repo.name())),
    }
    if json {
        return json::emit(Exit::Ok, json!({ "repo": short_repo(&repo), "role": set.role }), None);
    }
    Exit::Ok
}

async fn projects_crosscheck(store: &Store, text: &str, runner: Option<String>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let project = match project_of(&client, text, json).await {
        Ok(project) => project,
        Err(exit) => return exit,
    };
    let args = ScanArgs { runner, json, ..ScanArgs::default() };
    let runner = match choose_runner(store, &client, &args).await {
        Ok(runner) => runner,
        Err(exit) => return exit,
    };
    let started = match cli_manage::start_cross_check(&client, &project.id, &runner.id).await {
        Ok(started) => started,
        Err(why) => return access::denied(json, why),
    };
    json::say(
        json,
        &format!("Cross-check of {} queued for {} on {} repos. Its Runner reads them together.", project.name, runner.name, started.repos),
    );
    if json {
        let shown = json!({
            "jobId": started.job_id,
            "project": short_project(&project),
            "runner": { "id": runner.id, "name": runner.name },
            "repos": started.repos,
        });
        return json::emit(Exit::Ok, shown, None);
    }
    Exit::Ok
}

fn needs_yes(json: bool, command: &str) -> Exit {
    let message = format!("`{command}` asks before it changes anything, and no question can be asked here. Add `--yes` to go ahead.");
    fail(json, Exit::Usage, "needs_yes", &message, &format!("elise {command} --yes"))
}

fn short_repo(repo: &RepoRow) -> Value {
    json!({ "id": repo.id, "name": repo.name() })
}

fn short_project(project: &ProjectRow) -> Value {
    json!({ "id": project.id, "name": project.name })
}

async fn project_of(client: &EngineClient<'_>, text: &str, json: bool) -> Result<ProjectRow, Exit> {
    let projects = cli_repos::list_projects(client).await.map_err(|why| access::denied(json, why))?;
    match cli_manage::find_project(&projects, text) {
        FoundProject::One(project) => Ok(project.clone()),
        FoundProject::None => Err(fail(
            json,
            Exit::Error,
            "project_not_found",
            &format!("No Project in this Account matches `{text}`. `elise projects list` lists them."),
            "elise projects list",
        )),
        FoundProject::Many(found) => {
            let mut message = format!("`{text}` matches {} Projects. Name one by its ID:", found.len());
            let listed: Vec<Value> = found
                .iter()
                .map(|project| {
                    message.push_str(&format!("\n  {}  {}", project.id, project.name));
                    short_project(project)
                })
                .collect();
            Err(access::refuse_with(json, Exit::Usage, "ambiguous_project", &message, "elise projects list", listed))
        }
    }
}

async fn repos_add(store: &Store, url: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let (added, repo) = match access::resolve_repo(&client, url, json).await {
        Ok(Resolved::Known(target)) => (false, target.repo),
        Ok(Resolved::New { name, .. }) => {
            let Some(new) = scan_start::new_repo(&name) else {
                return fail(json, Exit::Usage, "bad_repo_name", &format!("`{url}` is not a repo address."), "elise help repos");
            };
            match cli_manage::add_repo(&client, &new).await {
                Ok(detail) => (true, detail.repo),
                Err(why) => return access::denied(json, why),
            }
        }
        Err(exit) => return exit,
    };
    let projects = match cli_repos::list_projects(&client).await {
        Ok(projects) => projects,
        Err(why) => return access::denied(json, why),
    };
    let said = if added { "Added" } else { "Already added:" };
    json::say(json, &format!("{said} {}.", repo.name()));
    if json {
        let mut shown = repo_json(&repo, &projects);
        shown["branches"] = json!(repo.branch_names);
        return json::emit(Exit::Ok, json!({ "added": added, "repo": shown }), None);
    }
    Exit::Ok
}

async fn repos_remove(store: &Store, text: &str, yes: bool, interactive: bool, json: bool) -> Exit {
    if !yes && !interactive {
        return needs_yes(json, "repos remove");
    }
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let repo = match access::repo(&client, text, json).await {
        Ok(target) => target.repo,
        Err(exit) => return exit,
    };
    let name = repo.name();
    if !yes {
        let zips = if repo.provider() == "upload" { " Its zips are deleted for good." } else { "" };
        let question = format!(
            "Remove {name}? It leaves your list, the overview's Repo count and open findings. Its Scans stay and adding it again brings them back.{zips}"
        );
        if !confirm(&question) {
            return fail(json, Exit::Error, "declined", "Nothing was removed.", "elise repos");
        }
    }
    if let Err(why) = cli_manage::remove_repo(&client, &repo.id).await {
        return access::denied(json, why);
    }
    let typed = if name.contains(char::is_whitespace) { format!("\"{name}\"") } else { name.clone() };
    json::say(json, &format!("Removed {name}. `elise repos restore {typed}` brings it back."));
    if json {
        return json::emit(Exit::Ok, json!({ "repo": short_repo(&repo), "removed": true }), None);
    }
    Exit::Ok
}

async fn repos_restore(store: &Store, text: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let removed = match cli_manage::list_removed_repos(&client).await {
        Ok(removed) => removed,
        Err(why) => return access::denied(json, why),
    };
    let found = match cli_manage::find_removed(&removed, text) {
        Ok(found) => found,
        Err(message) => return fail(json, Exit::Usage, "bad_repo_name", &message, "elise help repos"),
    };
    let repo = match found {
        Found::One(repo) => repo.clone(),
        Found::None => {
            let message = format!("No removed repo matches `{text}`. Removed repos are the ones `elise repos` no longer lists.");
            return fail(json, Exit::Error, "repo_not_found", &message, "elise repos");
        }
        Found::Many(found) => {
            let mut message = format!("`{text}` matches {} removed repos. Name one by its ID:", found.len());
            let listed: Vec<Value> = found
                .iter()
                .map(|repo| {
                    message.push_str(&format!("\n  {}  {}  ({})", repo.id, repo.name(), repo.host()));
                    json!({ "id": repo.id, "name": repo.name(), "provider": repo.provider(), "host": repo.host() })
                })
                .collect();
            return access::refuse_with(json, Exit::Usage, "ambiguous_repo", &message, "elise repos", listed);
        }
    };
    let restored = match cli_manage::restore_repo(&client, &repo.id).await {
        Ok(detail) => detail.repo,
        Err(why) => return access::denied(json, why),
    };
    json::say(json, &format!("Restored {}.", restored.name()));
    if json {
        return json::emit(Exit::Ok, json!({ "repo": short_repo(&restored), "restored": true }), None);
    }
    Exit::Ok
}

async fn repos_move(store: &Store, text: &str, project: Option<&str>, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let repo = match access::repo(&client, text, json).await {
        Ok(target) => target.repo,
        Err(exit) => return exit,
    };
    let project = match project {
        Some(text) => match project_of(&client, text, json).await {
            Ok(project) => Some(project),
            Err(exit) => return exit,
        },
        None => None,
    };
    if let Err(why) = cli_manage::move_repo(&client, &repo.id, project.as_ref().map(|project| project.id.as_str())).await {
        return access::denied(json, why);
    }
    match &project {
        Some(project) => json::say(json, &format!("Moved {} to {}.", repo.name(), project.name)),
        None => json::say(json, &format!("Moved {} out of its Project.", repo.name())),
    }
    if json {
        let shown = json!({ "repo": short_repo(&repo), "project": project.as_ref().map(short_project) });
        return json::emit(Exit::Ok, shown, None);
    }
    Exit::Ok
}

async fn branches_add(store: &Store, text: &str, branch: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Start, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let repo = match access::repo(&client, text, json).await {
        Ok(target) => target.repo,
        Err(exit) => return exit,
    };
    let branches = match cli_manage::add_branch(&client, &repo.id, branch).await {
        Ok(branches) => branches,
        Err(why) => return access::denied(json, why),
    };
    json::say(json, &format!("Added branch {branch} to {}. It tracks {} branches.", repo.name(), branches.len()));
    if json {
        let names: Vec<&str> = branches.iter().map(|branch| branch.name.as_str()).collect();
        return json::emit(Exit::Ok, json!({ "repo": short_repo(&repo), "branch": branch, "branches": names }), None);
    }
    Exit::Ok
}

async fn projects_list(store: &Store, json: bool) -> Exit {
    let client = match access::client(store, Scope::Read, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let (projects, repos) = match (cli_repos::list_projects(&client).await, cli_repos::list_repos(&client).await) {
        (Ok(projects), Ok(repos)) => (projects, repos),
        (Err(why), _) | (_, Err(why)) => return access::denied(json, why),
    };
    let count = |project: &ProjectRow| repos.iter().filter(|repo| repo.project_id.as_deref() == Some(project.id.as_str())).count();
    if json {
        let listed: Vec<Value> =
            projects.iter().map(|project| json!({ "id": project.id, "name": project.name, "repos": count(project) })).collect();
        return json::emit(Exit::Ok, json!({ "projects": listed }), None);
    }
    if projects.is_empty() {
        println!("No Projects in this Account yet. `elise projects create <name>` makes one.");
        return Exit::Ok;
    }
    let mut rows = vec![["PROJECT", "REPOS", "ID"].map(String::from).to_vec()];
    for project in &projects {
        rows.push(vec![project.name.clone(), count(project).to_string(), project.id.clone()]);
    }
    print_table(&rows);
    Exit::Ok
}

async fn projects_create(store: &Store, name: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let project = match cli_manage::create_project(&client, name.trim()).await {
        Ok(project) => project,
        Err(why) => return access::denied(json, why),
    };
    json::say(json, &format!("Created Project {}.", project.name));
    if json {
        return json::emit(Exit::Ok, json!({ "project": short_project(&project), "created": true }), None);
    }
    Exit::Ok
}

async fn projects_rename(store: &Store, text: &str, name: &str, json: bool) -> Exit {
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let project = match project_of(&client, text, json).await {
        Ok(project) => project,
        Err(exit) => return exit,
    };
    let renamed = match cli_manage::rename_project(&client, &project.id, name.trim()).await {
        Ok(renamed) => renamed,
        Err(why) => return access::denied(json, why),
    };
    json::say(json, &format!("Renamed {} to {}.", project.name, renamed.name));
    if json {
        let shown = json!({ "project": short_project(&renamed), "previousName": project.name, "renamed": true });
        return json::emit(Exit::Ok, shown, None);
    }
    Exit::Ok
}

async fn projects_delete(store: &Store, text: &str, yes: bool, interactive: bool, json: bool) -> Exit {
    if !yes && !interactive {
        return needs_yes(json, "projects delete");
    }
    let client = match access::client(store, Scope::Admin, json) {
        Ok(client) => client,
        Err(exit) => return exit,
    };
    let project = match project_of(&client, text, json).await {
        Ok(project) => project,
        Err(exit) => return exit,
    };
    if !yes
        && !confirm(&format!("Delete {}? Its repos are not deleted. They move to Ungrouped, with every Scan they have had.", project.name))
    {
        return fail(json, Exit::Error, "declined", "Nothing was deleted.", "elise projects list");
    }
    if let Err(why) = cli_manage::delete_project(&client, &project.id).await {
        return access::denied(json, why);
    }
    json::say(json, &format!("Deleted Project {}.", project.name));
    if json {
        return json::emit(Exit::Ok, json!({ "project": short_project(&project), "deleted": true }), None);
    }
    Exit::Ok
}
