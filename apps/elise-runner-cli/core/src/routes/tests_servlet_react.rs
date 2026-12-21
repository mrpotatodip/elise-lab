use super::tests::surfaces;

const SERVLET_IMPORT: &str = "import jakarta.servlet.annotation.WebServlet;\nimport jakarta.servlet.http.HttpServlet;\n";

#[test]
fn servlet_annotations_and_web_xml_mappings_are_listed() {
    let user = format!("{SERVLET_IMPORT}@WebServlet(\"/users\")\npublic class UserServlet extends HttpServlet {{\n  protected void doGet(Req r, Res s) {{}}\n  protected void doPost(Req r, Res s) {{}}\n}}\n");
    let admin = format!("{SERVLET_IMPORT}@WebServlet(name = \"admin\", urlPatterns = {{\"/admin\", \"/admin/*\"}})\npublic class AdminServlet extends HttpServlet {{\n  protected void service(Req r, Res s) {{}}\n}}\n");
    let web_xml = "<web-app>\n<!-- <servlet-mapping><servlet-name>old</servlet-name><url-pattern>/old</url-pattern></servlet-mapping> -->\n<servlet-mapping>\n<servlet-name>legacy</servlet-name>\n<url-pattern>/legacy/*</url-pattern>\n<url-pattern>*.do</url-pattern>\n</servlet-mapping>\n<servlet-mapping><servlet-name>x</servlet-name><url-pattern>nothing</url-pattern></servlet-mapping>\n</web-app>";

    let found = surfaces(
        "servlets",
        &[
            ("src/main/java/app/UserServlet.java", &user),
            ("src/main/java/app/AdminServlet.java", &admin),
            ("src/main/webapp/WEB-INF/web.xml", web_xml),
        ],
    );

    assert_eq!(
        found,
        [
            "src/main/java/app/AdminServlet.java#ALL /admin",
            "src/main/java/app/AdminServlet.java#ALL /admin/*",
            "src/main/java/app/UserServlet.java#GET /users",
            "src/main/java/app/UserServlet.java#POST /users",
            "src/main/webapp/WEB-INF/web.xml#ALL /legacy/*",
            "src/main/webapp/WEB-INF/web.xml#ALL *.do",
        ]
    );
}

#[test]
fn files_that_only_look_like_a_servlet_route_list_nothing() {
    let commented = format!("{SERVLET_IMPORT}// @WebServlet(\"/commented\")\n/* @WebServlet(\"/blocked\") */\nclass A {{ String s = \"@WebServlet(\\\"/text\\\")\"; }}\n");
    let mapping = "<web-app><servlet-mapping><servlet-name>x</servlet-name><url-pattern>/x</url-pattern></servlet-mapping></web-app>";

    let found = surfaces(
        "servlet-lookalikes",
        &[
            ("src/main/java/NoImport.java", "@WebServlet(\"/fake\")\nclass B { void doGet() {} }"),
            ("src/main/java/Commented.java", &commented),
            ("src/test/java/T.java", &format!("{SERVLET_IMPORT}@WebServlet(\"/t\")\nclass T {{}}")),
            ("docs/web.xml", mapping),
            ("target/classes/WEB-INF/web.xml", mapping),
        ],
    );

    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn react_router_elements_and_route_objects_are_listed() {
    let app = "import { Routes, Route } from \"react-router-dom\";\nexport const A = () => (<Routes>\n<Route path=\"/\" element={<Home />} />\n<Route index element={<Index />} />\n<Route path=\"/users/:id\" element={<User />}></Route>\n{/* <Route path=\"/commented\" /> */}\n</Routes>);\n";
    let router = "import { createBrowserRouter } from \"react-router\";\nconst other = { path: \"/outside\" };\nexport const r = createBrowserRouter([{ path: \"/dash\", children: [{ path: \"settings\", element: x }] }, { path: \"*\" }]);\n";

    let found = surfaces("react", &[("src/App.tsx", app), ("src/router.ts", router)]);

    assert_eq!(
        found,
        ["src/App.tsx#GET /", "src/App.tsx#GET /users/:id", "src/router.ts#GET /dash", "src/router.ts#GET settings", "src/router.ts#GET *",]
    );
}

#[test]
fn files_that_only_look_like_a_react_router_route_list_nothing() {
    let found = surfaces(
        "react-lookalikes",
        &[
            ("src/Map.tsx", "import { Route } from \"map-lib\";\nexport const M = () => <Route path=\"/looks-like\" />;"),
            ("src/lib.ts", "import { useNavigate } from \"react-router\";\nconst cfg = { path: \"/tmp/data\" };"),
        ],
    );

    assert!(found.is_empty(), "{found:?}");
}
