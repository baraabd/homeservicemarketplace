"""Offline release contract and real, isolated promotion checks."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import yaml

from release import FILES, render, validate_plan


ROOT = Path(__file__).resolve().parents[3]
PROMOTE = Path(__file__).with_name("promote.sh").resolve()
SHA = "a" * 40
APPS = ("api", "migrate", "web", "backup", "tlsinit")
DIGESTS = {name: f"sha256:{i:064x}" for i, name in enumerate((*APPS, "postgres", "redis"), 1)}


def bake_fixture():
    # The real build validates bake --print. Exercise the validator independently of Docker.
    node = {"SOURCE_SHA": SHA, "BAMRAK_COMPACT_BUILD": "true"}
    media = {"BAMRAK_MEDIA_UID": "100"}
    web = dict(node, VITE_API_URL="https://api.bamrak.com", VITE_AUTH_COOKIE_PREFIX="hsm",
               VITE_PROVIDER_ONBOARDING_V2="true", VITE_STRIPE_SANDBOX_ENABLED="false",
               VITE_REALTIME_SOCKET_IO="true", VITE_REALTIME_TRANSPORTS="websocket",
               VITE_DISPUTE_INTAKE_V1="false",
               WEB_CONFIG_FINGERPRINT="192c4244aaa38eb03c18dc0d2a0842e16200f0c6d7dcba797b61ad9589d51ebd")
    targets = {}
    for name, folder, stage, args in (
        ("api", "apps/api", "runner", {**node, **media}),
        ("migrate", "apps/api", "migrator", node),
        ("web", "apps/web", None, web),
        ("backup", "infra/bamrak/backup", None, media),
        ("tlsinit", "infra/bamrak/tls", None, {}),
    ):
        targets[name] = {
            "context": ".", "dockerfile": folder + "/Dockerfile", "target": stage, "args": args,
            "platforms": ["linux/amd64"], "tags": [f"bamrak-{name}:{SHA}"],
            "labels": {"org.opencontainers.image.revision": SHA,
                       "org.opencontainers.image.source": "https://github.com/baraabd/homeservicemarketplace"},
        }
    return {"target": targets}


class ReleaseTests(unittest.TestCase):
    def test_build_plan_rejects_drift_and_credentials(self):
        validate_plan(SHA, bake_fixture())
        for field, value in (
            ("tags", ["bamrak-api:latest"]), ("platforms", ["linux/arm64"]),
            ("target", "builder"), ("secret", ["id=token"]), ("output", ["type=registry"]),
            ("labels", {"org.opencontainers.image.revision": SHA,
                        "org.opencontainers.image.source": "https://github.com/other/project"}),
            ("args", {**bake_fixture()["target"]["api"]["args"], "SMTP_PASS": "unexpected"}),
        ):
            with self.subTest(field=field), self.assertRaises(ValueError):
                plan = bake_fixture()
                plan["target"]["api"][field] = value
                validate_plan(SHA, plan)

    def test_all_images_pinned_without_rendering_runtime_secrets(self):
        with patch.dict(os.environ, BAMRAK_SMTP_PASS="never-export-this"):
            files = render(SHA, DIGESTS, ROOT)
        self.assertEqual(set(files), {*FILES, "release.json"})
        self.assertNotIn("never-export-this", "".join(files.values()))
        self.assertIn("${BAMRAK_SMTP_PASS:-}", files[FILES[0]])
        record = json.loads(files["release.json"])
        self.assertEqual(record["sourceSha"], SHA)
        expected = {name: f"ghcr.io/baraabd/bamrak-{name}@{DIGESTS[name]}" for name in APPS}
        expected.update(postgres="postgres:16-alpine@" + DIGESTS["postgres"],
                        redis="redis:7-alpine@" + DIGESTS["redis"])
        self.assertEqual(record["images"], expected)
        for filename in FILES:
            original = yaml.safe_load((ROOT / filename).read_text())
            for name, service in original["services"].items():
                family = "postgres" if name in ("pg", "roles", "grants") else name
                if family in expected:
                    service["image"] = expected[family]
                self.assertRegex(service["image"], r"@sha256:[a-f0-9]{64}$")
                self.assertNotIn("build", service)
            self.assertEqual(yaml.safe_load(files[filename]), original)

    def test_owner_protection_uses_one_runtime_identity(self):
        with patch.dict(os.environ, PRIMARY_ADMIN_USER_ID="synthetic-owner"):
            backend = render(SHA, DIGESTS, ROOT)[FILES[0]]
        self.assertNotIn("synthetic-owner", backend)
        services = yaml.safe_load(backend)["services"]
        refs = {name: spec["environment"]["PRIMARY_ADMIN_USER_ID"]
                for name, spec in services.items() if "PRIMARY_ADMIN_USER_ID" in spec.get("environment", {})}
        self.assertEqual(refs, {"api": "${PRIMARY_ADMIN_USER_ID:-}", "migrate": "${PRIMARY_ADMIN_USER_ID:-}"})

    def test_incomplete_unknown_or_untrusted_release(self):
        for digests in ({k: v for k, v in DIGESTS.items() if k != "tlsinit"},
                        dict(DIGESTS, extra=DIGESTS["api"]), dict(DIGESTS, web="latest"),
                        dict(DIGESTS, api="other/repo@" + DIGESTS["api"])):
            with self.subTest(keys=digests.keys()), self.assertRaises(ValueError):
                render(SHA, digests, ROOT)
        with self.assertRaises(ValueError):
            render(SHA[:7], DIGESTS, ROOT)
        with tempfile.TemporaryDirectory() as tmp:
            for filename in FILES:
                text = (ROOT / filename).read_text().replace("ghcr.io/baraabd/", "ghcr.io/other/")
                (Path(tmp) / filename).write_text(text)
            with self.assertRaises(ValueError):
                render(SHA, DIGESTS, Path(tmp))


class PromotionTests(unittest.TestCase):
    def test_atomic_linear_idempotent_and_current_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            remote, bundle = base / "remote.git", base / "bundle"
            bundle.mkdir()
            env = {"PATH": os.environ["PATH"], "HOME": tmp, "GIT_CONFIG_NOSYSTEM": "1",
                   "GIT_ALLOW_PROTOCOL": "file", "GITHUB_STEP_SUMMARY": str(base / "summary")}

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=base, env=env, text=True).strip()

            def deploy(*args):
                return git("--git-dir", str(remote), *args, "refs/heads/deploy/bamrak")

            def promote(sha, *, success=True):
                files = render(sha, DIGESTS, ROOT)
                for name, contents in files.items():
                    (bundle / name).write_text(contents)
                result = subprocess.run(["bash", PROMOTE, bundle], cwd=base, text=True,
                                        capture_output=True, env=dict(env, GITHUB_SHA=sha))
                self.assertEqual(result.returncode == 0, success, result.stderr)
                if success:
                    tip = deploy("rev-parse")
                    self.assertEqual(set(deploy("ls-tree", "--name-only").splitlines()), set(files))
                    for name, contents in files.items():
                        self.assertEqual(git("--git-dir", str(remote), "show", f"{tip}:{name}"),
                                         contents.strip())
                    return tip
                self.assertIn("refusing stale release", result.stderr)

            git("init", "--bare", "-q", str(remote))
            git("init", "-q", "-b", "develop")
            git("remote", "add", "origin", str(remote))
            git("config", "user.email", "fixture@example.com")
            git("config", "user.name", "Release fixture")
            git("commit", "-q", "--allow-empty", "-m", "first")
            git("push", "-q", "origin", "develop")
            first = git("rev-parse", "HEAD")
            previous = promote(first)
            self.assertEqual(promote(first), previous)
            git("commit", "-q", "--allow-empty", "-m", "second")
            git("push", "-q", "origin", "develop")
            current = promote(git("rev-parse", "HEAD"))
            self.assertEqual(deploy("rev-list", "--parents").splitlines(),
                             [f"{current} {previous}", previous])
            git("checkout", "-q", "--detach", first)
            promote(first, success=False)
            self.assertEqual(deploy("rev-parse"), current)
