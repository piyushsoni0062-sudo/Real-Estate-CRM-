// All business dates ("today", "this month", report ranges) are India time, whatever the host clock.
process.env.TZ = process.env.TZ || "Asia/Kolkata";

import { env } from "./config/env";
import { adoptLegacyUploads } from "./lib/uploader";
import { createApp } from "./app";
import { prisma } from "./lib/prisma";
import { startReminderTimer } from "./jobs/reminders";
import { purgeDemoDataIfRequested } from "./jobs/purgeDemo";
import { execFile } from "child_process";
import { promisify } from "util";

import path from "path";
import fs from "fs";

const execFileAsync = promisify(execFile);

/**
 * Optional first-boot setup for hosts without a shell step (Hostinger Node.js
 * hosting): AUTO_MIGRATE=true applies pending migrations, and seeds the
 * database when it has no roles yet.
 */
async function prepareDatabase() {
  if (process.env.AUTO_MIGRATE !== "true") return;
  const cwd = path.resolve(__dirname, "..");
  // Run the CLIs through this Node binary: hosted runtimes may not have npx on PATH.
  const run = async (label: string, args: string[]) => {
    try {
      const { stdout } = await execFileAsync(process.execPath, args, {
        cwd,
        env: process.env,
        maxBuffer: 10 * 1024 * 1024,
      });
      console.log(`${label}:\n${stdout}`);
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      throw new Error(`${label} failed: ${e.stderr || e.stdout || e.message}`);
    }
  };
  try {
    console.log("⏳ Applying database migrations…");
    await run("prisma migrate deploy", [
      path.join(cwd, "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ]);
    const roles = await prisma.role.count();
    if (roles === 0) {
      console.log("🌱 Empty database — running seed…");
      await run("seed", [path.join(cwd, "node_modules/tsx/dist/cli.mjs"), "prisma/seed.ts"]);
    }
  } catch (err) {
    console.error("❌ Database setup failed:", err instanceof Error ? err.message : err);
  }
}

/**
 * STATIC_MIRROR_DIR (e.g. the site's public_html on Hostinger/LiteSpeed): copy the
 * built React assets there so the web server serves them directly and only API
 * calls reach Node. index.html stays with Node so a new deploy is picked up at once.
 */
const NODE_ONLY = new Set(["index.html", "sw.js", "registerSW.js", "manifest.webmanifest", "push-sw.js"]);

function mirrorStaticAssets() {
  const target = process.env.STATIC_MIRROR_DIR;
  if (!target) return;
  const source = process.env.CLIENT_DIST
    ? path.resolve(process.env.CLIENT_DIST)
    : path.resolve(__dirname, "../../client/dist");
  try {
    if (!fs.existsSync(path.join(source, "index.html")) || !fs.existsSync(target)) return;
    fs.cpSync(source, target, {
      recursive: true,
      force: true,
      filter: (src) => !NODE_ONLY.has(path.relative(source, src)),
    });
    // LiteSpeed caches static files for 7 days. The service worker and manifest
    // must stay fresh so installed apps update, so Node (no-cache) serves them.
    for (const f of NODE_ONLY) {
      if (f !== "index.html") fs.rmSync(path.join(target, f), { force: true });
    }
    console.log(`📦 Static assets mirrored to ${target}`);
  } catch (err) {
    console.error("⚠️  Static asset mirror failed:", err instanceof Error ? err.message : err);
  }
}

// Listen first (hosts such as Hostinger require listen() within a few seconds),
// then apply migrations / first-boot seed in the background.
const app = createApp();
const server = app.listen(env.PORT, () => {
  console.log(`✅ Vrindavan Property Hub CRM listening on http://localhost:${env.PORT}`);
  setImmediate(mirrorStaticAssets);
  setImmediate(adoptLegacyUploads);
  void prepareDatabase()
    .then(purgeDemoDataIfRequested)
    .catch((err) => console.error("❌ Demo purge failed:", err))
    .finally(startReminderTimer);
});

async function shutdown(signal: string) {
  console.log(`${signal} received — shutting down gracefully`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  // Force-exit if connections refuse to drain.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
