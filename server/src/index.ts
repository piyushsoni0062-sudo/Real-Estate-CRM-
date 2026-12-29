import { env } from "./config/env";
import { createApp } from "./app";
import { prisma } from "./lib/prisma";
import { execSync } from "child_process";
import path from "path";

/**
 * Optional first-boot setup for hosts without a shell step (Hostinger Node.js
 * hosting): AUTO_MIGRATE=true applies pending migrations, and seeds the
 * database when it has no roles yet.
 */
async function prepareDatabase() {
  if (process.env.AUTO_MIGRATE !== "true") return;
  const cwd = path.resolve(__dirname, "..");
  // Run the CLIs through this Node binary: hosted runtimes may not have npx on PATH.
  const run = (label: string, args: string[]) => {
    const cmd = [process.execPath, ...args].map((a) => JSON.stringify(a)).join(" ");
    try {
      const out = execSync(cmd, { cwd, env: process.env, stdio: "pipe", encoding: "utf8" });
      console.log(`${label}:\n${out}`);
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      throw new Error(`${label} failed: ${e.stderr || e.stdout || e.message}`);
    }
  };
  try {
    console.log("⏳ Applying database migrations…");
    run("prisma migrate deploy", [
      path.join(cwd, "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ]);
    const roles = await prisma.role.count();
    if (roles === 0) {
      console.log("🌱 Empty database — running seed…");
      run("seed", [path.join(cwd, "node_modules/tsx/dist/cli.mjs"), "prisma/seed.ts"]);
    }
  } catch (err) {
    console.error("❌ Database setup failed:", err instanceof Error ? err.message : err);
  }
}

let server: ReturnType<ReturnType<typeof createApp>["listen"]>;

void prepareDatabase().then(() => {
  const app = createApp();
  server = app.listen(env.PORT, () => {
    console.log(`✅ Vrindavan Property Hub CRM listening on http://localhost:${env.PORT}`);
  });
});

async function shutdown(signal: string) {
  console.log(`${signal} received — shutting down gracefully`);
  if (!server) process.exit(0);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  // Force-exit if connections refuse to drain.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
