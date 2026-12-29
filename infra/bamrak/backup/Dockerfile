# Match the non-root UID in apps/api/Dockerfile for its mode-0700 restricted volume.
FROM node:24.21.0-alpine AS identity
RUN addgroup -S app && adduser -S -G app app && id -u app > /uid

FROM postgres:16-alpine
COPY --from=identity /uid /uid
RUN apk add --no-cache ca-certificates 'restic>=0.17' flock tini \
 && addgroup -S vault && adduser -S -u "$(cat /uid)" -G vault vault \
 && mkdir -p /store /source/media /source/restricted \
 && chown -R vault:vault /store /source && chmod 0700 /store /source/restricted
COPY --chmod=0555 infra/bamrak/backup/backup.sh /usr/local/bin/backup
ENV GOMAXPROCS=1 GOMEMLIMIT=145MiB TMPDIR=/tmp
USER vault
ENTRYPOINT ["/sbin/tini", "-g", "--", "/usr/local/bin/backup"]
CMD ["schedule"]
