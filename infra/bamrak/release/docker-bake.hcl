# Run from the repository root. BuildKit shares the API and migrator builder.
variable "SOURCE_SHA" {
  default = ""
}

group "default" {
  targets = ["api", "migrate", "web", "tlsinit", "backup"]
}

target "base" {
  context = "."
  platforms = ["linux/amd64"]
  labels = {
    "org.opencontainers.image.source" = "https://github.com/baraabd/homeservicemarketplace"
    "org.opencontainers.image.revision" = SOURCE_SHA
  }
}

target "node" {
  inherits = ["base"]
  dockerfile = "apps/api/Dockerfile"
  args = {
    SOURCE_SHA = SOURCE_SHA
    BAMRAK_COMPACT_BUILD = "true"
  }
}

target "api" {
  inherits = ["node"]
  target = "runner"
  args = { BAMRAK_MEDIA_UID = "100" }
  tags = ["bamrak-api:${SOURCE_SHA}"]
}

target "migrate" {
  inherits = ["node"]
  target = "migrator"
  tags = ["bamrak-migrate:${SOURCE_SHA}"]
}

target "web" {
  inherits = ["node"]
  dockerfile = "apps/web/Dockerfile"
  args = {
    VITE_API_URL = "https://api.bamrak.com"
    VITE_AUTH_COOKIE_PREFIX = "hsm"
    VITE_PROVIDER_ONBOARDING_V2 = "true"
    VITE_STRIPE_SANDBOX_ENABLED = "false"
    VITE_REALTIME_SOCKET_IO = "true"
    VITE_REALTIME_TRANSPORTS = "websocket"
    VITE_DISPUTE_INTAKE_V1 = "false"
    WEB_CONFIG_FINGERPRINT = "192c4244aaa38eb03c18dc0d2a0842e16200f0c6d7dcba797b61ad9589d51ebd"
  }
  tags = ["bamrak-web:${SOURCE_SHA}"]
}

target "tlsinit" {
  inherits = ["base"]
  dockerfile = "infra/bamrak/tls/Dockerfile"
  tags = ["bamrak-tlsinit:${SOURCE_SHA}"]
}

target "backup" {
  inherits = ["base"]
  dockerfile = "infra/bamrak/backup/Dockerfile"
  args = { BAMRAK_MEDIA_UID = "100" }
  tags = ["bamrak-backup:${SOURCE_SHA}"]
}
