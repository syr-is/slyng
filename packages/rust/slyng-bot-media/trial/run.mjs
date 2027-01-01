// The same as src/bin/trial.rs, from Node.
import { createRequire } from "node:module";

const { Broadcast, join } = createRequire(import.meta.url)(
  "../slyng-bot-media.node",
);
const plan = JSON.parse(process.argv[2]);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const source = Broadcast.testPicture(plan.codecs.split(","), plan.bitrate);
const calls = [];
for (const { token, key, theirKey, index } of plan.calls) {
  const call = await join({
    ...{ url: plan.url, token, keyIndex: index, onlyTcp: plan.onlyTcp },
    ...{ key: Buffer.from(key), theirKey: Buffer.from(theirKey) },
  });
  await call.attach(source);
  call.tell("trial", Buffer.from("hello"));
  calls.push(call);
}
const end = performance.now() + plan.seconds * 1000;
await wait(3000);
let cpu = process.cpuUsage();
let since = performance.now();
while (performance.now() < end) {
  await wait(2000);
  const { user, system } = process.cpuUsage(cpu);
  const load = (user + system) / 10 / (performance.now() - since);
  [cpu, since] = [process.cpuUsage(), performance.now()];
  const memory = process.memoryUsage.rss() / 1e6;
  console.log(
    JSON.stringify({
      load,
      memory,
      calls: calls.map((c) => JSON.parse(c.stats())),
    }),
  );
}
for (const call of calls) call.leave();
source.stop();
await wait(300);
process.exit(0);
