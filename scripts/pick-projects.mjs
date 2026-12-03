#!/usr/bin/env node
// CI picks the projects once; the Ubuntu and Windows jobs both use this answer.
import { selectProjects } from "./check-projects.mjs";

const { projects } = selectProjects(process.argv.slice(2));
console.log(`projects=${JSON.stringify(projects)}`);
console.log(`runner=${projects.includes("apps/elise-runner-cli")}`);
