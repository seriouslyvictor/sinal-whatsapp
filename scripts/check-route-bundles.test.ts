import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { checkRouteBundles } from "./check-route-bundles.mjs";

const tempDirs: string[] = [];

function createMockNextBuild(routes: Record<string, Record<string, string>>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "route-bundle-check-"));
  tempDirs.push(dir);

  for (const [manifestRelPath, chunks] of Object.entries(routes)) {
    const chunkList: string[] = [];
    for (const [chunkName, content] of Object.entries(chunks)) {
      const chunkRel = `static/chunks/${chunkName}`;
      const chunkFull = path.join(dir, chunkRel);
      fs.mkdirSync(path.dirname(chunkFull), { recursive: true });
      fs.writeFileSync(chunkFull, content, "utf8");
      chunkList.push(chunkRel);
    }

    const manifestFull = path.join(dir, manifestRelPath);
    fs.mkdirSync(path.dirname(manifestFull), { recursive: true });
    const manifestSource = `globalThis.__RSC_MANIFEST = { ${JSON.stringify(manifestRelPath)}: { clientModules: { "mod": { chunks: ${JSON.stringify(chunkList)} } } } };`;
    fs.writeFileSync(manifestFull, manifestSource, "utf8");
  }

  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("checkRouteBundles", () => {
  it("passes when / and /nao-enviar-para stay within budget and exclude heavy libraries", () => {
    const nextDir = createMockNextBuild({
      "server/app/page_client-reference-manifest.js": {
        "home.js": "console.log('home');",
      },
      "server/app/nao-enviar-para/page_client-reference-manifest.js": {
        "blocklist.js": "console.log('blocklist');",
      },
    });

    const { failures, results } = checkRouteBundles(nextDir);
    expect(failures).toEqual([]);
    expect(results).toHaveLength(2);
  });

  it("fails if exceljs re-enters an initial manifest", () => {
    const nextDir = createMockNextBuild({
      "server/app/page_client-reference-manifest.js": { "ok.js": "" },
      "server/app/nao-enviar-para/page_client-reference-manifest.js": {
        "excel-leak.js": "const path = 'xl/workbook.xml';",
      },
    });

    const { failures } = checkRouteBundles(nextDir);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('forbidden library "exceljs"');
    expect(failures[0]).toContain("/nao-enviar-para:");
  });

  it("fails when a route exceeds the raw JS budget", () => {
    const nextDir = createMockNextBuild({
      "server/app/page_client-reference-manifest.js": {
        "huge.js": "a".repeat(560 * 1024),
      },
      "server/app/nao-enviar-para/page_client-reference-manifest.js": {
        "ok.js": "console.log('ok');",
      },
    });

    const { failures } = checkRouteBundles(nextDir);
    expect(failures.some((f) => f.includes("/:") && f.includes("exceeds budget of 550 KB raw"))).toBe(true);
  });
});
