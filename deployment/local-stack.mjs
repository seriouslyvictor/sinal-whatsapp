// Runs docker compose for the local environment: docker-compose.yaml (what
// Coolify deploys) plus deployment/docker-compose.local.yml. Usage:
//   node deployment/local-stack.mjs up -d --build --wait
//
// docker-compose.yaml carries Coolify-only keys (exclude_from_hc) that plain
// Docker Compose rejects, so the file is passed on stdin without them. The
// production file stays exactly what Coolify deploys.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const COOLIFY_ONLY_KEYS = /^\s*exclude_from_hc:.*$/gm;

const productionCompose = readFileSync("docker-compose.yaml", "utf8").replace(
  COOLIFY_ONLY_KEYS,
  "",
);

const compose = spawn(
  "docker",
  [
    "compose",
    "--project-directory", ".",
    "--env-file", ".env",
    "-f", "-",
    "-f", "deployment/docker-compose.local.yml",
    ...process.argv.slice(2),
  ],
  { stdio: ["pipe", "inherit", "inherit"] },
);

compose.stdin.end(productionCompose);
compose.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
