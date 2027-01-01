/**
 * Builds the module for this computer, or puts one built elsewhere in its place:
 * `node build.mjs [file] [system]`, such as `linux-x64-musl`.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const crate = join(here, "../../rust/slyng-bot-media");

function systemHere() {
  const system = [process.platform, process.arch];
  if (process.platform === "linux") {
    system.push(
      process.report.getReport().header.glibcVersionRuntime ? "gnu" : "musl",
    );
  }
  return system.join("-");
}

function build() {
  const args = ["build", "--release", "--locked", "-p", "slyng-bot-media-node"];
  execFileSync("cargo", args, { cwd: crate, stdio: "inherit" });
  const file = {
    darwin: "libslyng_bot_media_node.dylib",
    win32: "slyng_bot_media_node.dll",
  }[process.platform];
  return join(crate, "target/release", file ?? "libslyng_bot_media_node.so");
}

const [file = build(), system = systemHere()] = process.argv.slice(2);
const to = join(here, `slyng-bot-media.${system}.node`);
// A new file each time, as macOS remembers what was signed under the old one.
rmSync(to, { force: true });
copyFileSync(file, to);
console.log(to);
