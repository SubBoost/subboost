import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { join, relative, resolve } from "node:path";

const root = process.cwd();
const files = globSync("**/*.{test,spec,test-helpers,test-utils}.{ts,tsx,js,cjs,mjs,jsx}", {
  exclude: ["**/{node_modules,out,build,coverage,dist,generated}/**"],
}).map(file => resolve(file));

function checkFiles(expected, actual, label) {
  const missing = expected.filter(file => !actual.has(file));
  if (missing.length) throw new Error(label + " missing:\n" + missing.join("\n"));
}

function checkSource(file, text) {
  if (/(?:\bvi\.(?:doMock|mock)\s*\(\s*["']react(?:\/jsx-runtime)?["']|node_modules\/react\b)/.test(text)) {
    throw new Error(file + ": use the real React runtime and assert observable behavior");
  }
  if (/\b(?:it|describe|test)\.only\s*\(/.test(text)) throw new Error(file + ": focused test");
  if (/(^|\/)zz-/.test(file)) throw new Error(file + ": use a behavior-specific test name");
  const lines = text.trimEnd().split(/\r?\n/).length;
  if (lines >= 700) throw new Error(file + ": split tests by behavior");
  if (lines >= 650) console.warn(file + ": approaching the source line limit");
}

function collect(config) {
  const require = createRequire(join(root, "package.json"));
  const cli = join(require.resolve("vitest/package.json"), "..", "vitest.mjs");
  const json = execFileSync(process.execPath, [cli, "list", "--filesOnly", "--json", "--config", config],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const paths = JSON.parse(json).map(({ file }) => resolve(file));
  if (!paths.length || new Set(paths).size !== paths.length) throw new Error("Empty or duplicated test discovery");
  return new Set(paths);
}


const unit = [];
const browser = [];
const workspace = process.argv[2];
const typed = new Set();
const discoveredSpecs = new Set();
for (const cwd of workspace ? [root, resolve(workspace)] : [root]) {
  const require = createRequire(join(cwd, "package.json"));
  const cli = join(require.resolve("@playwright/test/package.json"), "..", "cli.js");
  const report = JSON.parse(execFileSync(process.execPath, [cli, "test", "--list", "--reporter=json"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }));
  if (!report.suites.length || report.errors.length) throw new Error("Browser discovery failed in " + cwd);
  for (const suite of report.suites) discoveredSpecs.add(resolve(report.config.rootDir, suite.file));

  const config = ts.getParsedCommandLineOfConfigFile(join(cwd, "tsconfig.test.json"), {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic(error) { throw new Error(String(error.messageText)); },
  });
  if (config.errors.length) throw new Error(String(config.errors[0].messageText));
  for (const file of config.fileNames) typed.add(resolve(file));
}

for (const file of files) {
  const name = relative(root, file).replaceAll("\\", "/");
  checkSource(name, readFileSync(file, "utf8"));
  if (/\.test-(helpers|utils)\.[^.]+$/.test(name)) continue;
  if (/(^|\/)test\/e2e\/.*\.spec\.tsx?$/.test(name)) browser.push(file);
  else unit.push(file);
}
checkFiles(files, typed, "TypeScript");
checkFiles(browser, discoveredSpecs, "Playwright");
checkFiles([...discoveredSpecs], new Set(browser), "Browser suite");
const tests = collect("vitest.config.ts");
checkFiles(unit, tests, "Vitest");
checkFiles([...tests], new Set(unit), "Unit suite");
if (!workspace) {
  const coverage = collect("vitest.coverage.ts");
  checkFiles(unit, coverage, "Coverage");
  checkFiles([...coverage], tests, "Unit suite");
}
console.log("Verified " + unit.length + " unit files and " + browser.length + " browser specs.");
