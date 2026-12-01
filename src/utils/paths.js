import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

// Find the server root (the folder holding package.json) by walking up from
// this file. Works both from src/ (yarn dev) and from the bundled dist/ (yarn start).
const findRoot = (dir) => {
  if (fs.existsSync(path.join(dir, "package.json"))) return dir;
  const parent = path.dirname(dir);
  return parent === dir ? process.cwd() : findRoot(parent);
};

export const ROOT_DIR = findRoot(path.dirname(fileURLToPath(import.meta.url)));
export const PUBLIC_DIR = path.join(ROOT_DIR, "public");
