// Tells docker.yml which images to build, as `images=["slyng-api"]`. For a pull
// request those with a changed file in them, otherwise all. Keep the lists in
// step with what the files in docker/prod copy.
import { execFileSync } from "node:child_process";

const workspace = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".npmrc",
];
const ts = (...names) => names.map((name) => `packages/ts/${name}/`);
const rust = ["packages/rust/"];

const IMAGES = {
  slyng: [
    ...workspace,
    ...ts("app-core", "call-keys", "client", "key-trees", "types", "ui"),
    ...rust,
    "apps/slyng/web/",
    "docker/prod/serve-web.mjs",
    "scripts/install-wasm-bindgen.sh",
  ],
  "slyng-api": [
    ...workspace,
    ...ts("idp-crypto", "key-trees", "types"),
    // Of these only the manifest is copied, for the install.
    ...["app-core", "call-keys", "client", "ui"].map(
      (name) => `packages/ts/${name}/package.json`,
    ),
    ...rust,
    "apps/slyng/api/",
    "scripts/install-wasm-bindgen.sh",
  ],
  "slyng-worker": [...rust, "packages/proto/"],
  "slyng-landing": [
    ...workspace,
    "apps/slyng/landing/",
    // The smallest image, to try out changes to the workflow.
    ".github/workflows/docker.yml",
    "scripts/changed-images.mjs",
  ],
  "slyng-docs": [...workspace, "apps/slyng/docs/", "packages/proto/bot.proto"],
};

/** Files that no image has use of, although they are in the folders above. */
const isUnused = (file) =>
  /^packages\/rust\/slyng-bot-/.test(file) ||
  /\.(test|spec)\.ts$/.test(file) ||
  (file.endsWith(".md") && !file.startsWith("apps/slyng/docs/"));

let images = Object.keys(IMAGES);
if (process.env.GITHUB_EVENT_NAME === "pull_request") {
  const diff = ["diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"];
  const output = execFileSync("git", diff, {
    maxBuffer: 64 * 1024 * 1024,
  }).toString();
  const files = output.split("\0").filter((file) => file && !isUnused(file));
  images = images.filter((image) =>
    files.some(
      (file) =>
        file === `docker/prod/${image}.dockerfile` ||
        file === `docker/prod/${image}.dockerfile.dockerignore` ||
        IMAGES[image].some((path) =>
          path.endsWith("/") ? file.startsWith(path) : file === path,
        ),
    ),
  );
}
console.log(`images=${JSON.stringify(images)}`);
