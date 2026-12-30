FROM postgres:16-alpine
# The three existing volumes have a shared numeric owner across images.
ARG BAMRAK_MEDIA_UID=100
RUN apk add --no-cache ca-certificates 'restic>=0.17' flock tini \
 && test "$BAMRAK_MEDIA_UID" = 100 \
 && addgroup -S vault && adduser -S -u "$BAMRAK_MEDIA_UID" -G vault vault \
 && mkdir -p /store /source/media /source/restricted \
 && chown -R vault:vault /store /source && chmod 0700 /store /source/restricted
COPY --chmod=0555 infra/bamrak/backup/backup.sh /usr/local/bin/backup
ENV GOMAXPROCS=1 GOMEMLIMIT=145MiB TMPDIR=/tmp
USER vault
ENTRYPOINT ["/sbin/tini", "-g", "--", "/usr/local/bin/backup"]
CMD ["schedule"]
