#!/bin/sh
# Builds cast-send (cli.c) from the firmware's own sources: build.sh GAMBELI_DIR MBEDTLS_SRC MBEDTLS_BUILD CJSON_DIR OUT
#   GAMBELI_DIR    a checkout of clavarium-gambeli (main/cast.c, main/castmsg.c)
#   MBEDTLS_SRC    the mbedTLS sources of its ESP-IDF (components/mbedtls/mbedtls, 3.6)
#   MBEDTLS_BUILD  where its libraries were built (cmake -DENABLE_PROGRAMS=OFF -DENABLE_TESTING=OFF; make mbedtls)
#   CJSON_DIR      components/json/cJSON of the same ESP-IDF
# Then: CLAVARIUM_CAST_SENDER=OUT npm test -- test/cast-e2e.test.mjs runs the e2e with it.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cp "$1/main/cast.c" "$1/main/castmsg.c" "$1/main/castmsg.h" "$tmp/"
cc -std=gnu11 -O1 -Wall -Wno-unused-function -o "$5" -I"$here/idf" -I"$tmp" -I"$2/include" -I"$4" \
    "$here/cli.c" "$tmp/cast.c" "$tmp/castmsg.c" "$4/cJSON.c" \
    "$3/library/libmbedtls.a" "$3/library/libmbedx509.a" "$3/library/libmbedcrypto.a"
