"""Run the real publisher with a simulated Docker CLI, without registry access."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from release import TARGETS, UPSTREAM

SCRIPT = Path(__file__).with_name("publish.sh").resolve()
DOCKER = r"""#!/usr/bin/env bash
set -eu
if [[ $1 == login ]]; then
  [[ $(cat) == 'fixture' && $* == 'login ghcr.io -u fixture --password-stdin' ]]
  exit
fi
[[ -z ${REGISTRY_TOKEN:-} ]]
case "$1" in
  tag) [[ $2 == bamrak-*:"$GITHUB_SHA" && $3 == ghcr.io/baraabd/"${2%:*}":sha-"$GITHUB_SHA"-11-1 ]] ;;
  push)
    [[ $2 != *"$FAULT"* ]]
    printf '%s: digest: sha256:%064d size: 1024\n' "${2##*:}" 1
    ;;
  pull) [[ $2 =~ ^ghcr.io/baraabd/bamrak-[a-z]+@sha256:[a-f0-9]{64}$ ]] ;;
  image)
    case "$5" in
      postgres:*|redis:*) printf '%s@sha256:%064d\n' "${5%:*}" 2 ;;
      ghcr.io/*) if [[ $FAULT == readback ]]; then echo wrong; else echo tested; fi ;;
      bamrak-*) echo tested ;;
      *) exit 3 ;;
    esac ;;
  *) exit 4 ;;
esac
"""


class PublisherTests(unittest.TestCase):
    def test_partial_push_or_mismatched_download_never_emits_release(self):
        for fault in ("none", "bamrak-backup", "readback"):
            with self.subTest(fault=fault), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                cli = root / "docker"
                cli.write_text(DOCKER)
                cli.chmod(0o700)
                sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
                output = root / "output"
                env = dict(PATH=f'{tmp}:{os.environ["PATH"]}', GITHUB_SHA=sha, GITHUB_RUN_ID="11",
                           GITHUB_RUN_ATTEMPT="1", GITHUB_ACTOR="fixture", REGISTRY_TOKEN="fixture",
                           GITHUB_REPOSITORY="baraabd/homeservicemarketplace", GITHUB_OUTPUT=str(output),
                           GITHUB_REF="refs/heads/develop", FAULT=fault, TMPDIR=tmp)
                result = subprocess.run(["bash", SCRIPT], capture_output=True, text=True, env=env)
                self.assertEqual(list(root.glob("tmp.*")), [])
                if fault == "none":
                    self.assertEqual(result.returncode, 0, result.stderr)
                    payload = json.loads(output.read_text().removeprefix("digests="))
                    self.assertEqual(payload.keys(), TARGETS.keys() | UPSTREAM.keys())
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse(output.exists())
