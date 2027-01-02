// Which parts of test.yml to run, as `checks=`, `browser=` and `media=` for $GITHUB_OUTPUT.
//   checks   always
//   browser  not for a pull request that another one builds on: that one has its changes too
//   media    as `browser`, and only if something of calls, streams or bots changed
// On `main` all of them run, except for those that passed with exactly the same files before.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const MEDIA = [
  /^\.github\/(workflows\/test\.yml|actions\/)/,
  /^scripts\/tests-to-run\.mjs$/,
  /^pnpm-lock\.yaml$/,
  /^packages\/proto\//,
  /^packages\/py\//,
  /^packages\/rust\/(?!slyng-worker\/)/,
  /^packages\/ts\/(bot|bot-media|call-keys|key-trees)\//,
  /^examples\/(iptv-bot|python-bot)\//,
  /^apps\/slyng\/api\/src\/(voice|gateway|bot-[a-z]+)\//,
  /^apps\/slyng\/e2e\/(lib|infra)\//,
  /^apps\/slyng\/e2e\/playwright\.config\.ts$/,
  /^apps\/slyng\/e2e\/tests\/(bot-video|bot-calls|bot-python-calls|iptv-bot|streams|rewind)\./,
  // Wherever else the apps deal with them.
  /^(apps\/slyng\/(web|native)|packages\/ts\/(app-core|ui|types))\/src\/.*(voice|call|stream|rewind|livekit|bot)/i,
];

const { GITHUB_EVENT_NAME, GITHUB_REPOSITORY, HEAD_REPO, HEAD_REF } =
  process.env;
const run = (command, ...args) =>
  execFileSync(command, args, { encoding: "utf8", maxBuffer: 1 << 26 }).trim();

function pullRequest() {
  // The branch of a fork may be called like one of ours.
  const above =
    HEAD_REPO === GITHUB_REPOSITORY
      ? run(
          "gh",
          "api",
          "--method",
          "GET",
          `repos/${GITHUB_REPOSITORY}/pulls`,
          "-f",
          "state=open",
          "-f",
          `base=${HEAD_REF}`,
          "--jq",
          ".[].number",
        )
      : "";
  if (above) {
    console.log(
      `#${above.split("\n").join(", #")} has these changes too, and runs the browser tests`,
    );
    return { checks: true, browser: false, media: false };
  }
  // Against `main` and not its base, as it answers for the whole stack.
  const changed = run(
    "git",
    "diff",
    "--name-only",
    "--no-renames",
    "origin/main...HEAD",
  ).split("\n");
  const why = changed.find((file) => MEDIA.some((path) => path.test(file)));
  console.log(
    why
      ? `Calls and streams: because of ${why}`
      : "Nothing of calls and streams changed",
  );
  return { checks: true, browser: true, media: !!why };
}

function main() {
  const tree = run("git", "rev-parse", "HEAD^{tree}");
  const passed = (part) => {
    try {
      const found = run(
        "gh",
        "api",
        `repos/${GITHUB_REPOSITORY}/actions/artifacts?name=passed-${part}-${tree}`,
      );
      // A fork could have changed what its run does.
      return JSON.parse(found).artifacts.some(
        ({ expired, workflow_run: from }) =>
          !expired && from.head_repository_id === from.repository_id,
      );
    } catch (error) {
      console.log(`Could not look up ${part}, so it runs: ${error.message}`);
      return false;
    }
  };
  return {
    checks: !passed("checks"),
    browser: !passed("browser"),
    media: !passed("media"),
  };
}

const parts = GITHUB_EVENT_NAME === "pull_request" ? pullRequest() : main();
const lines = Object.entries(parts)
  .map(([part, runs]) => `${part}=${runs}\n`)
  .join("");
console.log(lines);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
