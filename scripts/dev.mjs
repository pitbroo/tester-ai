import { spawn } from "node:child_process";

const processes = [
  spawn("npx", ["tsx", "backend/src/index.ts"], { stdio: "inherit", env: process.env }),
  spawn("npx", ["vinext", "dev"], { stdio: "inherit", env: { ...process.env, WRANGLER_LOG_PATH: ".wrangler/wrangler.log" } }),
];

function stop() {
  for (const child of processes) child.kill("SIGTERM");
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const child of processes) child.on("exit", (code) => {
  if (code && code !== 130) process.exitCode = code;
});
