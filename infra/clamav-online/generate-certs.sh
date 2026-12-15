#!/usr/bin/env bash
# Run on a trusted offline machine. Never copy authority/ to either endpoint.
set -euo pipefail
umask 077
if [[ $# != 2 || $2 != /* ]]; then
  echo 'Usage: bash generate-certs.sh scanner.example.org /absolute/new/directory' >&2
  exit 2
fi
host=$1
out=$2
if [[ ${#host} -gt 253 || ${host,,} =~ \.(local|localhost)$ || ! $host =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]]; then
  echo 'Use a fully qualified DNS name, without schemes, ports or wildcards.' >&2
  exit 2
fi

# Refuse to overwrite any existing trust material.
mkdir "$out"
cd "$out"
mkdir authority server client
openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -keyout authority/ca.key -out authority/ca.pem -days 730 -sha256 \
  -subj '/CN=HSM dedicated scanner CA' \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign'

issue_leaf() {
  local role=$1 purpose=$2
  cp authority/ca.pem "$role/ca.pem"
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -keyout "$role/$role.key" -out "authority/$role.csr" -subj "/CN=hsm-scanner-$role"
  {
    echo 'basicConstraints=critical,CA:FALSE'
    echo 'keyUsage=critical,digitalSignature'
    echo "extendedKeyUsage=${role}Auth"
    if [[ $role == server ]]; then
      echo "subjectAltName=DNS:$host"
    fi
  } >"authority/$role.ext"
  openssl x509 -req -sha256 -days 90 -in "authority/$role.csr" -out "$role/$role.pem" \
    -CA authority/ca.pem -CAkey authority/ca.key -CAcreateserial -extfile "authority/$role.ext"
  openssl verify -CAfile authority/ca.pem -purpose "$purpose" "$role/$role.pem"
}
issue_leaf server sslserver
issue_leaf client sslclient
openssl verify -CAfile authority/ca.pem -verify_hostname "$host" server/server.pem
