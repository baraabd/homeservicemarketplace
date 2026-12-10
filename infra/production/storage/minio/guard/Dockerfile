# No default image, floating tag, go install, download, or volume declaration.
# Supply reviewed immutable artifacts; this image never builds MinIO source.
# See README.md and minio-deployment.cjs before any build or hosted operation.
ARG MINIO_ARTIFACT_IMAGE
ARG NGINX_RUNTIME_IMAGE
FROM ${MINIO_ARTIFACT_IMAGE} AS minio-artifact
ARG MINIO_ARTIFACT_IMAGE
ARG MINIO_BINARY_SHA256
ARG MINIO_MODULE_VERSION
ARG MINIO_SOURCE_COMMIT
ARG MINIO_PROVENANCE_SHA256
RUN set -eu; \
    printf '%s\n' "$MINIO_ARTIFACT_IMAGE" | grep -Eq '^[a-z0-9.-]+(:[0-9]+)?/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$'
# Verify the actual copied binary and its embedded module; a label alone is
# not source identity. The retained Railway artifact layout is /go/bin/minio.
RUN set -eu; \
    printf '%s\n' "$MINIO_BINARY_SHA256" | grep -Eq '^[a-f0-9]{64}$'; \
    printf '%s\n' "$MINIO_PROVENANCE_SHA256" | grep -Eq '^[a-f0-9]{64}$'; \
    test "$MINIO_PROVENANCE_SHA256" != "$(printf '%064d' 0)"; \
    printf '%s\n' "$MINIO_SOURCE_COMMIT" | grep -Eq '^[a-f0-9]{40}$'; \
    printf '%s\n' "$MINIO_MODULE_VERSION" | grep -Eq '^v0\.0\.0-[0-9]{14}-[a-f0-9]{12}$'; \
    module_commit=${MINIO_MODULE_VERSION##*-}; \
    case "$MINIO_SOURCE_COMMIT" in "$module_commit"*) ;; *) exit 1 ;; esac; \
    printf '%s  %s\n' "$MINIO_BINARY_SHA256" /go/bin/minio | sha256sum -c -; \
    go version -m /go/bin/minio > /tmp/minio-go-module.txt; \
    test "$(awk '$1 == "mod" && $2 == "github.com/minio/minio" { print $3 }' /tmp/minio-go-module.txt)" = "$MINIO_MODULE_VERSION"

FROM ${NGINX_RUNTIME_IMAGE}
ARG NGINX_RUNTIME_IMAGE
ARG NGINX_PROVENANCE_SHA256
ARG MINIO_ARTIFACT_IMAGE
ARG MINIO_BINARY_SHA256
ARG MINIO_MODULE_VERSION
ARG MINIO_SOURCE_COMMIT
ARG MINIO_PROVENANCE_SHA256
ARG SOURCE_SHA
ARG ARTIFACT_PLAN_SHA256
ARG GUARD_CONFIG_SHA256
ARG GUARD_LAUNCHER_SHA256

COPY --from=minio-artifact /go/bin/minio /opt/hsm-minio/minio
COPY infra/production/storage/minio/guard/nginx.conf /opt/hsm-minio/nginx.conf
COPY infra/production/storage/minio/guard/start.sh /opt/hsm-minio/start.sh
RUN set -eu; \
    printf '%s\n' "$NGINX_RUNTIME_IMAGE" | grep -Eq '^[a-z0-9.-]+(:[0-9]+)?/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$'; \
    printf '%s\n' "$SOURCE_SHA" | grep -Eq '^[a-f0-9]{40}$'; \
    for checksum in "$NGINX_PROVENANCE_SHA256" "$ARTIFACT_PLAN_SHA256" "$GUARD_CONFIG_SHA256" "$GUARD_LAUNCHER_SHA256"; do \
      printf '%s\n' "$checksum" | grep -Eq '^[a-f0-9]{64}$'; \
      test "$checksum" != "$(printf '%064d' 0)"; \
    done; \
    cd /opt/hsm-minio; \
    printf '%s  %s\n' "$MINIO_BINARY_SHA256" minio "$GUARD_CONFIG_SHA256" nginx.conf "$GUARD_LAUNCHER_SHA256" start.sh | sha256sum -c -; \
    /opt/hsm-minio/minio --version > minio-version.txt; \
    /usr/sbin/nginx -v; \
    ln -s /usr/sbin/nginx nginx; \
    ln -s "$(command -v setsid)" setsid; \
    sha256sum minio nginx setsid nginx.conf start.sh > bundle.sha256; \
    chmod 0555 minio start.sh; \
    chmod 0444 nginx.conf bundle.sha256 minio-version.txt; \
    mkdir -p /data

LABEL org.opencontainers.image.revision=$SOURCE_SHA \
      io.hsm.minio.artifact-plan-sha256=$ARTIFACT_PLAN_SHA256 \
      io.hsm.minio.upstream-image=$MINIO_ARTIFACT_IMAGE \
      io.hsm.minio.binary-sha256=$MINIO_BINARY_SHA256 \
      io.hsm.minio.module=$MINIO_MODULE_VERSION \
      io.hsm.minio.source-commit=$MINIO_SOURCE_COMMIT \
      io.hsm.minio.provenance-sha256=$MINIO_PROVENANCE_SHA256 \
      io.hsm.nginx.image=$NGINX_RUNTIME_IMAGE \
      io.hsm.nginx.provenance-sha256=$NGINX_PROVENANCE_SHA256

# Existing data must already be readable/writable by this non-root identity.
# Never chown or initialize a retained volume to make this candidate boot.
USER 65532:65532
EXPOSE 9000
# Do not inherit the NGINX base's SIGQUIT: the supervisor's bounded path is TERM.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/opt/hsm-minio/start.sh"]
CMD []
