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
  try {
    console.log("⏳ Applying database migrations…");
    execSync("npx prisma migrate deploy", { cwd, stdio: "inherit" });
    const roles = await prisma.role.count();
    if (roles === 0) {
      console.log("🌱 Empty database — running seed…");
      execSync("npx tsx prisma/seed.ts", { cwd, stdio: "inherit" });
    }
  } catch (err) {
    console.error("❌ Database setup failed:", err);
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
