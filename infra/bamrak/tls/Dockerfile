FROM alpine:3.23
RUN apk add --no-cache openssl
COPY infra/bamrak/tls/init.sh /init.sh
ENTRYPOINT ["/bin/sh", "/init.sh"]
