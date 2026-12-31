import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

export const publicRoot = path.resolve(__dirname, "../..");

export function shellTimeout(defaultMs: number): number {
  return process.platform === "win32" ? 120_000 : defaultMs;
}

// A piped stdin alone still permits the installer to reopen the caller's terminal.
export function runWithoutTerminal(script: string) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn("bash", ["-s"], {
      cwd: publicRoot,
      detached: true,
      windowsHide: true,
      timeout: shellTimeout(5_000),
      env: { ...process.env, LC_ALL: "C.UTF-8" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.stdin.once("error", reject);
    child.once("close", status => resolve({ status, stdout, stderr }));
    child.stdin.end(script);
  });
}

export function runBash(script: string) {
  return spawnSync("bash", ["-lc", 'exec "$BASH" -s'], {
    cwd: publicRoot,
    encoding: "utf8",
    input: script,
    timeout: shellTimeout(30_000),
    env: { ...process.env, LC_ALL: "C.UTF-8" },
  });
}
