import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import zlib from "node:zlib";

export const ROUTE_BUDGETS = [
  {
    route: "/",
    manifestRelPath: "server/app/page_client-reference-manifest.js",
    maxRawKB: 550,
    maxGzipKB: 180,
  },
  {
    route: "/nao-enviar-para",
    manifestRelPath: "server/app/nao-enviar-para/page_client-reference-manifest.js",
    maxRawKB: 550,
    maxGzipKB: 180,
  },
];

export const FORBIDDEN_LIBRARIES = [
  {
    name: "exceljs",
    patterns: ["xlsx/xform", "sharedStrings", "xl/workbook.xml"],
  },
];

export function inspectRouteManifest(nextDir, manifestRelPath) {
  const manifestPath = path.join(nextDir, manifestRelPath);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing client-reference manifest: ${manifestPath}`);
  }

  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(manifestPath, "utf8"), sandbox, { filename: manifestPath });

  const manifests = sandbox.__RSC_MANIFEST || {};
  const manifestKey = Object.keys(manifests)[0];
  const manifest = manifestKey ? manifests[manifestKey] : null;
  if (!manifest || !manifest.clientModules) {
    throw new Error(`Invalid client-reference manifest format in ${manifestPath}`);
  }

  const chunkPaths = new Set();
  for (const mod of Object.values(manifest.clientModules)) {
    for (const chunk of mod.chunks || []) {
      if (typeof chunk === "string" && chunk.endsWith(".js")) {
        // A base path comes before /_next/.
        chunkPaths.add(chunk.replace(/^.*?_next\//, ""));
      }
    }
  }

  let totalRawBytes = 0;
  let totalGzipBytes = 0;
  const forbiddenHits = [];

  for (const relChunk of chunkPaths) {
    const chunkPath = path.join(nextDir, relChunk);
    if (!fs.existsSync(chunkPath)) {
      throw new Error(`Referenced chunk not found on disk: ${chunkPath}`);
    }
    const buf = fs.readFileSync(chunkPath);
    totalRawBytes += buf.length;
    totalGzipBytes += zlib.gzipSync(buf).length;

    const text = buf.toString("utf8");
    for (const lib of FORBIDDEN_LIBRARIES) {
      if (lib.patterns.some((pattern) => text.includes(pattern))) {
        forbiddenHits.push({ library: lib.name, chunk: relChunk });
      }
    }
  }

  return {
    chunkCount: chunkPaths.size,
    rawKB: totalRawBytes / 1024,
    gzipKB: totalGzipBytes / 1024,
    forbiddenHits,
  };
}

export function checkRouteBundles(nextDir, budgets = ROUTE_BUDGETS) {
  const results = [];
  const failures = [];

  for (const budget of budgets) {
    const stats = inspectRouteManifest(nextDir, budget.manifestRelPath);
    results.push({ route: budget.route, ...stats });

    if (stats.rawKB > budget.maxRawKB) {
      failures.push(
        `${budget.route}: initial JS ${stats.rawKB.toFixed(1)} KB raw exceeds budget of ${budget.maxRawKB} KB raw`,
      );
    }
    if (stats.gzipKB > budget.maxGzipKB) {
      failures.push(
        `${budget.route}: initial JS ${stats.gzipKB.toFixed(1)} KB gzip exceeds budget of ${budget.maxGzipKB} KB gzip`,
      );
    }
    for (const hit of stats.forbiddenHits) {
      failures.push(
        `${budget.route}: forbidden library "${hit.library}" found in initial client chunk ${hit.chunk}`,
      );
    }
  }

  return { results, failures };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const nextDir = path.resolve(process.cwd(), ".next");
  const { results, failures } = checkRouteBundles(nextDir);

  for (const r of results) {
    console.log(
      `[bundle-check] ${r.route}: ${r.rawKB.toFixed(1)} KB raw / ${r.gzipKB.toFixed(1)} KB gzip (${r.chunkCount} chunks)`,
    );
  }

  if (failures.length > 0) {
    console.error("\nRoute bundle budget check failed:");
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    process.exit(1);
  }
}
