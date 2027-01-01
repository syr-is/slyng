/**
 * Writes THIRD-PARTY-NOTICES.md into the packages for Node and Python: the
 * licenses of all that is compiled into them, on any system. Fails if something
 * comes without one, or with one that nobody has looked at.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cargo = (...args) =>
  execFileSync("cargo", [...args, "--locked"], {
    cwd: here,
    maxBuffer: 2 ** 28,
  }).toString();

/** All of these may be passed on with their text, and ask for nothing else. */
const FINE = new Set([
  ...[
    "MIT",
    "MIT-0",
    "Apache-2.0",
    "ISC",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "Unicode-3.0",
    "Zlib",
  ],
  ...[
    "CDLA-Permissive-2.0",
    "Unlicense",
    "Apache-2.0 WITH LLVM-exception",
    "0BSD",
    "BSL-1.0",
  ],
]);
/** Each part joined by AND has to have a choice that is fine. */
const isFine = (license) =>
  license
    .replaceAll(/[()]/g, "")
    .split(" AND ")
    .every((part) =>
      part.split(/ OR |\//).some((choice) => FINE.has(choice.trim())),
    );

const { packages } = JSON.parse(cargo("metadata", "--format-version", "1"));

/** The usual text, for those whose package leaves it out. */
const mit = ({ name, authors, repository }) => `MIT License

Copyright (c) ${authors.join(", ") || `the authors of ${name}`} (${repository})

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const isNotice = (name) =>
  /^(licen[cs]e|copying|notice|copyright|unlicense)/i.test(name);
function texts(crate) {
  const { name, license, manifest_path: manifest } = crate;
  const dir = dirname(manifest);
  const places = name === "aws-lc-sys" ? [dir, join(dir, "aws-lc")] : [dir];
  const found = places.flatMap((place) =>
    readdirSync(place, { withFileTypes: true })
      .filter((file) => file.isFile() && isNotice(file.name))
      .map((file) => readFileSync(join(place, file.name), "utf8").trim()),
  );
  if (found.length) return found;
  if (/\bMIT\b/.test(license)) return [mit(crate)];
  // Its text is the same for everyone, so that of another one will do.
  return license === "Apache-2.0" ? [apache()] : [];
}

function apache() {
  const { manifest_path: manifest } = packages.find(
    ({ name }) => name === "tokio-rustls",
  );
  return readFileSync(join(dirname(manifest), "LICENSE-APACHE"), "utf8").trim();
}

const problems = new Set();
for (const [crate, to] of [
  ["slyng-bot-media-node", "../../ts/bot-media"],
  ["slyng-bot-media-python", "../../py/slyng-bot-media"],
]) {
  const tree = cargo(
    ...[
      "tree",
      "-p",
      crate,
      "--target",
      "all",
      "-e",
      "normal",
      "--prefix",
      "none",
    ],
    ...["-f", "{p}"],
  );
  const used = new Set(
    tree.split("\n").map((line) => line.split(" ").slice(0, 2).join(" ")),
  );
  const theirs = packages
    .filter(
      ({ name, version, source }) => source && used.has(`${name} v${version}`),
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
    );
  /** By text, as many have the same. */
  const users = new Map();
  for (const one of theirs) {
    const { name, version, license } = one;
    if (!license || !isFine(license))
      problems.add(`${name} ${version}: ${license}`);
    const found = texts(one);
    if (!found.length)
      problems.add(`${name} ${version} has no text for ${license}`);
    for (const text of found)
      users.set(text, [...(users.get(text) ?? []), `${name} ${version}`]);
  }
  const list = theirs.map(
    (one) => `- ${one.name} ${one.version}: ${one.license}`,
  );
  const all = [...users].map(
    ([text, names]) =>
      `## ${names.join(", ")}\n\n\`\`\`\`text\n${text}\n\`\`\`\`\n`,
  );
  const head =
    "# Third-party notices\n\nThis package has the following in it.\n";
  const notices = [head, `${list.join("\n")}\n`, ...all].join("\n");
  writeFileSync(join(here, to, "THIRD-PARTY-NOTICES.md"), notices);
  console.log(`${crate}: ${theirs.length} crates, ${users.size} texts`);
}
if (problems.size) {
  console.error([...problems].join("\n"));
  process.exitCode = 1;
}
