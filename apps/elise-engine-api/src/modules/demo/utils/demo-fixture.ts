import { demoFiles, demoFindings, demoJson } from "#/modules/demo/fixture";
import { DemoFixtureSchema } from "#/modules/demo/schemas";
import { demoRepoUrlOf } from "./demo-repo";

export const demoFixture = () => {
  const fixture = DemoFixtureSchema.parse({ ...demoJson, findings: demoFindings, files: demoFiles });
  const { slug, ...app } = fixture.app;
  return { ...fixture, app, repoUrl: demoRepoUrlOf(slug), findingsText: JSON.stringify(demoFindings, null, 2) };
};
