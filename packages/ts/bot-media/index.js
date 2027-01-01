"use strict";

const { existsSync } = require("node:fs");
const { join } = require("node:path");

/** Alpine and the like have another C library, which needs a build of its own. */
function usesMusl() {
  const { header } = process.report.getReport();
  return !header.glibcVersionRuntime;
}

const system = [process.platform, process.arch];
if (process.platform === "linux") system.push(usesMusl() ? "musl" : "gnu");
const file = join(__dirname, `slyng-bot-media.${system.join("-")}.node`);
if (!existsSync(file)) {
  const { version } = require("./package.json");
  throw new Error(
    `This copy of @slyng/bot-media isn't for ${system.join("-")}. Install slyng-bot-media-${version}-${system.join("-")}.tgz from the release, if there is one.`,
  );
}
module.exports = require(file);
