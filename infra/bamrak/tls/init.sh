#!/bin/sh
# Local issuing key exists only in this network-isolated task's tmpfs.
set -eu
umask 077
cd /tmp
fresh() {
  test -s "/$1/server.key" &&
  openssl x509 -in "/$1/server.crt" -noout -checkend 2592000 &&
  openssl verify -CAfile /trust/ca.crt -verify_hostname "$1" "/$1/server.crt" &&
  openssl x509 -in "/$1/server.crt" -pubkey -noout > pub &&
  openssl pkey -in "/$1/server.key" -pubout > actual &&
  cmp -s pub actual
}
cat >/pg/pg_hba.conf <<'PG'
local   all   all               trust
hostssl all   all   all         scram-sha-256
PG
chmod 644 /pg/pg_hba.conf
if test -s /trust/ca.crt && fresh pg && fresh redis; then exit 0; fi
openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -keyout ca.key -out ca.crt -days 730 -subj '/CN=Bamrak internal services' \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' -addext 'keyUsage=critical,keyCertSign,cRLSign'
for n in pg redis; do
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -keyout "$n.key" -out "$n.csr" -subj "/CN=$n"
  printf 'subjectAltName=DNS:%s\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n' "$n" > extensions
  openssl x509 -req -in "$n.csr" -CA ca.crt -CAkey ca.key -CAcreateserial \
    -out "$n.crt" -extfile extensions -days 397
  openssl verify -CAfile ca.crt -verify_hostname "$n" "$n.crt"
done
for n in pg redis; do
  cp "$n.key" "/$n/server.key"
  cp "$n.crt" "/$n/server.crt"
  chmod 644 "/$n/server.crt"
done
# postgres:16-alpine runs as uid 70. Each service mounts only its own key.
chown 70:70 /pg/server.key
chmod 600 /pg/server.key
chown 999:1000 /redis/server.key
chmod 600 /redis/server.key
cp ca.crt /trust/ca.crt
chmod 644 /trust/ca.crt
