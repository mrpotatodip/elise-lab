use super::*;
use serde_json::json;
use std::path::PathBuf;

fn repo(name: &str, files: &[(&str, &str)]) -> (PathBuf, PathBuf) {
    let root = std::env::temp_dir().join(format!("eliselab-routes-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let repo = root.join("repo");
    fs::create_dir_all(&repo).unwrap();
    for (path, text) in files {
        let path = repo.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    (root, repo)
}

pub(super) fn surfaces(name: &str, files: &[(&str, &str)]) -> Vec<String> {
    let (root, repo) = repo(name, files);
    let found = list_routes(&repo, &[]).unwrap().iter().map(Route::surface).collect();
    let _ = fs::remove_dir_all(&root);
    found
}

#[test]
fn hono_routes_are_listed_in_their_common_forms() {
    let source = r#"
import { Hono } from "hono";
import { createRoute } from "@hono/zod-openapi";
const app = new Hono<{ Bindings: Env }>().get("/chained", one).post('/chained', two);
app.get<"/typed">(
    "/typed",
    handler,
);
app.on(["GET", "PUT"], "/both", handler);
app.all(`/any/*`, handler);
const spec = createRoute({ request: { params: schema }, method: "delete", path: "/items/{id}" });
const a = 1; // app.get("/commented", handler);
const b = 2; /* app.get("/blocked", handler); */
const quote = /["']/;
const url = `${base}/x ${app.patch("/inside", handler)}`;
c.get("user");
app.get(PATHS.dynamic, handler);
"#;

    assert_eq!(
        surfaces("hono", &[("src/index.ts", source)]),
        [
            "src/index.ts#GET /chained",
            "src/index.ts#POST /chained",
            "src/index.ts#GET /typed",
            "src/index.ts#GET /both",
            "src/index.ts#PUT /both",
            "src/index.ts#ALL /any/*",
            "src/index.ts#DELETE /items/{id}",
            "src/index.ts#PATCH /inside",
        ]
    );
}

#[test]
fn express_routes_are_listed_in_their_common_forms() {
    let source = r#"
const express = require('express');
const router = express.Router();
router.get('/users/:id', auth, show);
router.route("/books").get(list).post(auth, create);
app.delete("/users/:id", (req, res) => res.send(`gone ${req.params.id}`));
app.get("env");
app.use("/static", express.static("public"));
"#;

    assert_eq!(
        surfaces("express", &[("server.js", source)]),
        ["server.js#GET /users/:id", "server.js#GET /books", "server.js#POST /books", "server.js#DELETE /users/:id"]
    );
}

#[test]
fn a_router_made_elsewhere_counts_in_a_package_that_depends_on_the_framework() {
    let found = surfaces(
        "depends",
        &[
            ("apps/api/package.json", r#"{"dependencies":{"hono":"4"}}"#),
            ("apps/api/src/users.ts", "userRoutes.get('/users', list); client.get('/remote', options);"),
            ("apps/web/src/users.ts", "userRoutes.get('/users', list);"),
        ],
    );

    assert_eq!(found, ["apps/api/src/users.ts#GET /users"]);
}

#[test]
fn next_route_handlers_and_api_pages_are_listed_by_their_address() {
    let found = surfaces(
        "next",
        &[
            ("web/package.json", r#"{"dependencies":{"next":"15"}}"#),
            ("web/app/(shop)/orders/[id]/route.ts", "export async function GET() {}\nexport const DELETE = withAuth(remove);"),
            ("web/src/app/api/auth/route.ts", "export { handler as GET, handler as POST };"),
            ("web/app/api/next/route.ts", "export const { GET, PUT } = handlers;"),
            ("web/app/api/_private/route.ts", "export function GET() {}"),
            ("web/pages/api/users/index.ts", "export default function handler() {}"),
            ("web/app/page.tsx", "export default function Page() { return <p>Don't</p>; }"),
            ("other/app/api/route.ts", "export function GET() {}"),
        ],
    );

    assert_eq!(
        found,
        [
            "web/app/(shop)/orders/[id]/route.ts#GET /orders/[id]",
            "web/app/(shop)/orders/[id]/route.ts#DELETE /orders/[id]",
            "web/app/api/next/route.ts#GET /api/next",
            "web/app/api/next/route.ts#PUT /api/next",
            "web/pages/api/users/index.ts#ALL /api/users",
            "web/src/app/api/auth/route.ts#GET /api/auth",
            "web/src/app/api/auth/route.ts#POST /api/auth",
        ]
    );
}

#[test]
fn tanstack_start_server_routes_and_server_functions_are_listed() {
    let found = surfaces(
        "start",
        &[
            (
                "src/routes/api/users.ts",
                "export const Route = createFileRoute('/api/users')({ server: { handlers: { GET: async () => json({ method: 'PUT' }), POST } } })",
            ),
            (
                "src/routes/api/files.ts",
                "export const Route = createFileRoute('/api/files')({ server: { handlers: ({ createHandlers }) => createHandlers({ DELETE: { handler } }) } })",
            ),
            ("src/routes/api/old.ts", "export const ServerRoute = createServerFileRoute('/api/old').methods({ GET: show })"),
            ("src/routes/api/older.ts", "export const Route = createAPIFileRoute('/api/older')({ PATCH: change })"),
            ("src/routes/index.tsx", "export const Route = createFileRoute('/')({ component: Home })"),
            ("src/server.ts", "export const read = createServerFn().handler(h);\nconst save = createServerFn({ method: 'POST' }).handler(h);"),
        ],
    );

    assert_eq!(
        found,
        [
            "src/routes/api/files.ts#DELETE /api/files",
            "src/routes/api/old.ts#GET /api/old",
            "src/routes/api/older.ts#PATCH /api/older",
            "src/routes/api/users.ts#GET /api/users",
            "src/routes/api/users.ts#POST /api/users",
            "src/server.ts#GET serverFn:read",
            "src/server.ts#POST serverFn:save",
        ]
    );
}

const ONE_ROUTE: &str = "import { Hono } from 'hono';\napp.get('/a', h);";

#[test]
fn test_files_installed_packages_and_other_frameworks_list_nothing() {
    let found = surfaces(
        "nothing",
        &[
            ("src/a.test.ts", ONE_ROUTE),
            ("src/__tests__/a.ts", ONE_ROUTE),
            ("node_modules/x/a.ts", ONE_ROUTE),
            ("src/koa.ts", "import Router from 'koa-router';\nrouter.get('/a', h);"),
            ("app.py", "@app.get('/a')"),
        ],
    );

    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn only_files_inside_the_scope_are_listed() {
    let (root, repo) = repo("scope", &[("apps/api/a.ts", ONE_ROUTE), ("apps/api-old/a.ts", ONE_ROUTE)]);

    let found: Vec<String> = list_routes(&repo, &["apps/api".to_string()]).unwrap().iter().map(Route::surface).collect();

    assert_eq!(found, ["apps/api/a.ts#GET /a"]);
    let _ = fs::remove_dir_all(&root);
}

#[cfg(unix)]
#[test]
fn a_link_that_leaves_the_repo_is_not_read() {
    use std::os::unix::fs::symlink;
    let (root, repo) = repo("links", &[]);
    fs::create_dir_all(root.join("elsewhere")).unwrap();
    fs::write(root.join("elsewhere/a.ts"), ONE_ROUTE).unwrap();
    symlink(root.join("elsewhere/a.ts"), repo.join("link.ts")).unwrap();
    symlink(root.join("elsewhere"), repo.join("linked")).unwrap();

    assert!(list_routes(&repo, &[]).unwrap().is_empty());
    let _ = fs::remove_dir_all(&root);
}

fn found(method: &str, path: &str, file: &str) -> Route {
    Route { framework: Framework::Hono, method: method.into(), path: path.into(), file: file.into(), package: "apps/api".into(), line: 1 }
}

#[test]
fn a_forgotten_route_is_added_to_the_map_as_an_entry() {
    let mut map = json!({"entries": []});

    let added = add_forgotten_routes(&mut map, &[found("GET", "/a", "src/a.ts")]);

    assert_eq!(added, 1);
    assert_eq!(
        map["entries"],
        json!([{"surface": "src/a.ts#GET /a", "boundary": "src/a.ts#GET /a", "subsystem": "apps/api", "paths": ["src/a.ts"]}])
    );
}

#[test]
fn a_route_the_map_names_in_another_spelling_is_not_added_again() {
    for (route, surface) in [
        (found("GET", "/users/:id", "src/a.ts"), "src/a.ts#get /users/{id}/"),
        (found("POST", "/users", "src/a.ts"), "./src/a.ts#/users"),
        (found("ALL", "/users", "src/a.ts"), "src/a.ts#POST /users"),
        (found("GET", "/orders", "app/orders/route.ts"), "app/orders/route.ts#GET"),
        (found("POST", "serverFn:save", "src/s.ts"), "src/s.ts#save"),
    ] {
        let mut map = json!({"entries": [{"surface": surface}]});

        assert_eq!(add_forgotten_routes(&mut map, &[route]), 0, "{surface}");
    }
}

#[test]
fn another_method_or_file_is_still_forgotten() {
    for surface in ["src/a.ts#POST /users", "src/b.ts#GET /users", "src/a.ts#GET /users/:id", "src/a.ts#listUsers"] {
        let mut map = json!({"entries": [{"surface": surface}]});

        assert_eq!(add_forgotten_routes(&mut map, &[found("GET", "/users", "src/a.ts")]), 1, "{surface}");
    }
}

#[test]
fn a_route_left_out_with_a_reason_is_not_added_and_keeps_the_reason() {
    for (reason, added) in [("a fixed text", 0), (" ", 1)] {
        let mut map = json!({"entries": [], "routes_left_out": [{"surface": "src/a.ts#GET /a", "reason": reason}]});

        assert_eq!(add_forgotten_routes(&mut map, &[found("GET", "/a", "src/a.ts")]), added, "{reason:?}");
        assert_eq!(map["routes_left_out"][0]["reason"], reason);
    }
}

#[test]
fn past_a_hundred_forgotten_routes_each_file_gets_one_entry_and_adding_again_changes_nothing() {
    let routes: Vec<Route> = (0..150).map(|n| found("GET", &format!("/r{n}"), &format!("src/f{}.ts", n % 3))).collect();
    let mut map = json!({"entries": []});

    add_forgotten_routes(&mut map, &routes);

    assert_eq!(map["entries"].as_array().unwrap().len(), 3);
    assert_eq!(add_forgotten_routes(&mut map, &routes), 0);
}
