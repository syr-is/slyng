"""The same as src/bin/trial.rs, from Python."""

import json
import pathlib
import resource
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
from slyng_bot_media import Broadcast, join  # noqa: E402

plan = json.loads(sys.argv[1])
source = Broadcast.test_picture(plan["codecs"].split(","), plan["bitrate"])
calls = []
for one in plan["calls"]:
    call = join(
        plan["url"],
        one["token"],
        bytes(one["key"]),
        one["index"],
        their_key=bytes(one["theirKey"]),
        only_tcp=plan["onlyTcp"],
    )
    call.attach(source)
    call.tell("trial", b"hello")
    calls.append(call)


def used():
    usage = resource.getrusage(resource.RUSAGE_SELF)
    return usage.ru_utime + usage.ru_stime


end = time.monotonic() + plan["seconds"]
time.sleep(3)
cpu, since = used(), time.monotonic()
while time.monotonic() < end:
    time.sleep(2)
    now, at = used(), time.monotonic()
    load = (now - cpu) / (at - since) * 100
    cpu, since = now, at
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1e6 if sys.platform == "darwin" else 1e3)
    stats = [json.loads(call.stats()) for call in calls]
    print(json.dumps({"load": load, "memory": peak, "calls": stats}), flush=True)
for call in calls:
    call.leave()
source.stop()
time.sleep(0.3)
