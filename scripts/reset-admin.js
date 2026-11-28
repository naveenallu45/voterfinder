#!/usr/bin/env node
/**
 * Syncs AdminUser to ADMIN_USERNAME / ADMIN_PASSWORD from .env
 * Usage: node scripts/reset-admin.js
 */
const fs = require("fs");
const path = require("path");

function loadEnv() {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) throw new Error("Missing .env");
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

async function main() {
  loadEnv();
  const { PrismaClient } = require("@prisma/client");
  const bcrypt = require("bcryptjs");
  const prisma = new PrismaClient();
  const username = process.env.ADMIN_USERNAME || "admin";
  const password = process.env.ADMIN_PASSWORD;
  if (!password) throw new Error("ADMIN_PASSWORD is empty in .env");

  const passwordHash = await bcrypt.hash(password, 12);
  const existing = await prisma.adminUser.findFirst();
  if (existing) {
    await prisma.adminUser.update({
      where: { id: existing.id },
      data: { username, passwordHash },
    });
    console.log(`Updated admin user to username="${username}"`);
  } else {
    await prisma.adminUser.create({ data: { username, passwordHash } });
    console.log(`Created admin user username="${username}"`);
  }
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
