"""The samples in the docs have to fit the library, as those for TypeScript do."""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).parents[4]
PAGES = ["apps/slyng/docs/content/bots/python.md", "packages/py/slyng-bot/README.md"]


def test_samples(tmp_path: Path) -> None:
    for page in PAGES:
        text = (ROOT / page).read_text("utf-8")
        for i, code in enumerate(re.findall(r"^```python.*\n([\s\S]*?)^```$", text, re.M)):
            (tmp_path / f"{Path(page).stem.lower()}_{i}.py").write_text(code, "utf-8")
    samples = sorted(map(str, tmp_path.iterdir()))
    assert len(samples) > 8
    for check in (
        ["mypy", "--strict", "--config-file=", *samples],
        ["ruff", "check", "--isolated", *samples],
        ["ruff", "format", "--isolated", "--line-length=100", "--check", *samples],
    ):
        done = subprocess.run(
            [sys.executable, "-m", *check],
            capture_output=True,
            text=True,
            cwd=ROOT / "packages/py/slyng-bot",
        )
        assert done.returncode == 0, done.stdout + done.stderr
