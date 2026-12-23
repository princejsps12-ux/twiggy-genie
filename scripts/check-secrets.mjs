import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";

const git = (...args) => execFileSync("git", args, { maxBuffer: 32 * 1024 * 1024 });
const local = existsSync(".env.local") ? parseEnv(readFileSync(".env.local", "utf8")) : {};
const privateValues = [local.DATABASE_URL, local.GEMINI_API_KEY, local.MODEL_DIAGNOSTICS_TOKEN].filter(Boolean);
if (local.DATABASE_URL) {
  try {
    const password = new URL(local.DATABASE_URL).password;
    if (password) privateValues.push(decodeURIComponent(password));
  } catch {
    console.warn("DATABASE_URL could not be parsed. The scanner still checks its exact value.");
  }
}

const credentialPatterns = [
  /postgres(?:ql)?:\/\/[^\s/:]+:[^\s/@]+@/i,
  /\bAIza[A-Za-z0-9_-]{35}\b/,
  /\bAQ\.[A-Za-z0-9_-]{35,}\b/,
  /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/,
];
const seen = new Set();
const flaggedPaths = new Set();

function containsCredential(content) {
  return privateValues.some((value) => content.includes(value))
    || credentialPatterns.some((pattern) => pattern.test(content));
}

function scanEntries(entries) {
  for (const entry of entries.toString().split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    const envFile = basename(path).startsWith(".env") && path !== ".env.example";
    if (envFile) flaggedPaths.add(path);
    const hash = entry.slice(0, tab).match(/[0-9a-f]{40,64}/)?.[0];
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);
    if (containsCredential(git("cat-file", "blob", hash).toString("utf8"))) flaggedPaths.add(path);
  }
}

scanEntries(git("ls-files", "--stage", "-z"));
const workingPaths = new Set(git("ls-files", "--cached", "--others", "--exclude-standard", "-z")
  .toString().split("\0").filter(Boolean));
for (const path of workingPaths) {
  if (existsSync(path) && containsCredential(readFileSync(path, "utf8"))) flaggedPaths.add(path);
}
const commits = git("rev-list", "--all").toString().trim().split(/\s+/).filter(Boolean);
for (const commit of commits) {
  scanEntries(git("ls-tree", "-r", "-z", commit));
  if (containsCredential(git("show", "-s", "--format=%B", commit).toString("utf8"))) {
    flaggedPaths.add(`commit message ${commit.slice(0, 12)}`);
  }
}

if (flaggedPaths.size) {
  console.error("Potential secret or private env file detected in Git:", [...flaggedPaths]);
  process.exitCode = 1;
} else {
  console.log(`Secret check passed for ${seen.size} indexed or committed blobs and ${workingPaths.size} working paths.`);
}
