"""Validate the public Bake contract and materialize an immutable Coolify release."""
import json
import re
import sys
from pathlib import Path

import yaml

REPOSITORY = "baraabd/homeservicemarketplace"
PREFIX = "ghcr.io/baraabd/bamrak-"
TARGETS = {
    "api": ("apps/api/Dockerfile", "runner"),
    "migrate": ("apps/api/Dockerfile", "migrator"),
    "web": ("apps/web/Dockerfile", None),
    "backup": ("infra/bamrak/backup/Dockerfile", None),
    "tlsinit": ("infra/bamrak/tls/Dockerfile", None),
}
UPSTREAM = {"postgres": "postgres:16-alpine", "redis": "redis:7-alpine"}
FILES = ("compose.hetzner-trial.yaml", "compose.hetzner-web.yaml")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def validate_sha(sha):
    require(re.fullmatch(r"[a-f0-9]{40}", sha), "Full source SHA required")


def validate_plan(sha, plan):
    validate_sha(sha)
    targets = plan["target"]
    require(targets.keys() == TARGETS.keys(), "Unexpected Bake targets")
    for service, (dockerfile, stage) in TARGETS.items():
        spec = targets[service]
        args = spec.get("args", {})
        require(spec["context"] == "." and spec["dockerfile"] == dockerfile
                and spec.get("target") == stage, f"Wrong {service} build source")
        require(spec["tags"] == [f"bamrak-{service}:{sha}"]
                and spec["platforms"] == ["linux/amd64"], f"Wrong {service} identity")
        require(spec["labels"]["org.opencontainers.image.revision"] == sha
                and spec["labels"]["org.opencontainers.image.source"] == "https://github.com/" + REPOSITORY,
                f"Incorrect {service} labels")
        require(not any(spec.get(key) for key in ("secret", "ssh", "output", "entitlements")),
                "Build inputs must be public and output must be local")
        expected = {}
        if service in ("api", "migrate", "web"):
            expected.update(SOURCE_SHA=sha, BAMRAK_COMPACT_BUILD="true")
        if service in ("api", "backup"):
            expected["BAMRAK_MEDIA_UID"] = "100"
        if service == "web":
            # The web Dockerfile independently recalculates and checks the public fingerprint.
            for key in ("VITE_API_URL", "VITE_AUTH_COOKIE_PREFIX", "VITE_PROVIDER_ONBOARDING_V2",
                        "VITE_STRIPE_SANDBOX_ENABLED", "VITE_REALTIME_SOCKET_IO",
                        "VITE_REALTIME_TRANSPORTS", "VITE_DISPUTE_INTAKE_V1", "WEB_CONFIG_FINGERPRINT"):
                expected[key] = args[key]
            require(args["VITE_API_URL"] == "https://api.bamrak.com", "Unexpected public API")
        require(args == expected, f"Review {service} build arguments")


def render(sha, digests, source=Path(".")):
    validate_sha(sha)
    require(digests.keys() == TARGETS.keys() | UPSTREAM.keys(), "Incomplete or unknown release targets")
    for digest in digests.values():
        require(isinstance(digest, str) and re.fullmatch(r"sha256:[a-f0-9]{64}", digest),
                "Only immutable sha256 digests are permitted")
    images = {name: f"{UPSTREAM.get(name, PREFIX + name)}@{digest}" for name, digest in digests.items()}
    files = {}
    seen = set()
    for filename in FILES:
        text = (source / filename).read_text()
        # Text substitution leaves Coolify extensions, runtime interpolation, SQL
        # and volume names byte-for-byte unchanged. Never expand environment values.
        before = yaml.safe_load(text)
        expected = {"web"} if filename == FILES[1] else {
            "tlsinit", "pg", "roles", "migrate", "grants", "redis", "api", "updates", "clamav", "backup"
        }
        require(before["services"].keys() == expected, f"Incomplete service graph in {filename}")
        for service, spec in before["services"].items():
            require(not ({"build", "ports", "extends"} & spec.keys()), f"Unsafe service {service}")
            image = spec["image"]
            if service in TARGETS:
                require(service not in seen and (service == "web") == (filename == FILES[1]),
                        "Unexpected service placement")
                seen.add(service)
                marker = PREFIX + service + "@${BAMRAK_" + service.upper() + "_DIGEST:?Use a verified Bamrak release}"
                require(image == marker and text.count(marker) == 1, f"Unexpected {service} image")
                text = text.replace(marker, images[service])
                spec["image"] = images[service]
            elif service in ("pg", "roles", "grants", "redis"):
                family = "redis" if service == "redis" else "postgres"
                require(image == UPSTREAM[family], f"Unexpected {service} base")
                spec["image"] = images[family]
            else:
                require(service in ("clamav", "updates") and
                        re.fullmatch(r"clamav/clamav:stable@sha256:[0-9a-f]{64}", image),
                        f"Unpinned or unexpected service {service}")
        for family, tag in UPSTREAM.items():
            text = text.replace(f"image: {tag}\n", f"image: {images[family]}\n")
        require(yaml.safe_load(text) == before, "Release changed the runtime contract")
        files[filename] = text
    require(seen == TARGETS.keys(), "Missing application service")
    record = {"schema": 1, "repository": REPOSITORY, "sourceSha": sha, "images": images}
    files["release.json"] = json.dumps(record, sort_keys=True, indent=2) + "\n"
    return files


if __name__ == "__main__":
    command, revision, *rest = sys.argv[1:]
    data = json.load(sys.stdin)
    if command == "plan":
        validate_plan(revision, data)
    elif command == "render":
        result = render(revision, data)
        destination = Path(rest[0])
        destination.mkdir(exist_ok=False)
        for name, contents in result.items():
            (destination / name).write_text(contents)
    else:
        raise SystemExit("Expected plan or render")
