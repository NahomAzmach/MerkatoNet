/**
 * Sets up and tests the Python map service on Linux, macOS and Windows.
 * Usage: node scripts/geo.mjs setup | test
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const win = process.platform === "win32";
const venvPython = path.resolve("geo", ".venv", win ? "Scripts/python.exe" : "bin/python");
const run = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

/** "python" on Windows can be a stub that only opens the Microsoft Store, so each one is tried. */
function findPython() {
  const found = [];
  for (const [cmd, ...args] of win ? [["py", "-3"], ["python"], ["python3"]] : [["python3"], ["python"]]) {
    const r = spawnSync(cmd, [...args, "-c", "import sys; print('%d.%d' % sys.version_info[:2])"], { encoding: "utf8" });
    const version = r.status === 0 ? r.stdout.trim() : "";
    const [major, minor] = version.split(".").map(Number);
    if (major === 3 && minor >= 11) return [cmd, ...args];
    if (version) found.push(version);
  }
  console.error(`\nMerkatoNet needs Python 3.11 or newer${found.length ? `, and only ${found.join(", ")} was found` : ", and none was found"}.`);
  console.error(win ? "Install it from https://www.python.org/downloads/ and tick \"Add python.exe to PATH\", then open a new terminal." : "Install python3 and python3-venv, then run this again.");
  process.exit(1);
}

if (process.argv[2] === "test") {
  run(venvPython, ["-m", "pytest", "-q"], "geo");
} else {
  if (!fs.existsSync(venvPython)) {
    const [cmd, ...args] = findPython();
    run(cmd, [...args, "-m", "venv", path.join("geo", ".venv")]);
  }
  run(venvPython, ["-m", "pip", "install", "--disable-pip-version-check", "-r", path.join("geo", "requirements-dev.txt")]);
}
