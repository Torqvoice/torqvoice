#!/usr/bin/env bash
# Validates the e-invoice fixtures (or the files given) against the official
# rules: OASIS UBL 2.1 schema + Peppol BIS Billing 3.0 schematron, run by
# DFØ's VEFA validator, the engine OpenPeppol builds its own releases with.
# Needs Docker. Downloads are pinned and cached between runs.
#
#   scripts/einvoice/validate.sh               # every fixture
#   scripts/einvoice/validate.sh path/to.xml   # just these
set -euo pipefail

BIS_TAG=3.0.22
VEFA_IMAGE=phelger/vefa-validator:2.4.3
JDK_IMAGE=eclipse-temurin:21-jdk
UBL_URL=https://docs.oasis-open.org/ubl/os-UBL-2.1/UBL-2.1.zip
UBL_SHA256=60b80d76394a8a2add90723ecb8e0e2e9d826775de9749df37a72d60703f86ed

repo=$(cd "$(dirname "$0")/../.." && pwd)
cache=${EINVOICE_VALIDATOR_CACHE:-$HOME/.cache/torqvoice-einvoice-validator}
mkdir -p "$cache"
user="$(id -u):$(id -g)"

if [ ! -d "$cache/bis-$BIS_TAG/target/validator" ]; then
  echo "Building the Peppol BIS $BIS_TAG validator package…"
  rm -rf "$cache/bis-$BIS_TAG"
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$BIS_TAG" https://github.com/OpenPEPPOL/peppol-bis-invoice-3.git "$cache/bis-$BIS_TAG"
  # -t runs the release's own rule tests, so a broken package never gets used.
  docker run --rm --user "$user" -e HOME=/tmp -v "$cache/bis-$BIS_TAG:/src" "$VEFA_IMAGE" \
    build -x -t -n eu.peppol.postaward.v3.billing -a rules -target target/validator /src >"$cache/build.log" 2>&1 ||
    { tail -40 "$cache/build.log"; exit 1; }
fi

if [ ! -f "$cache/ubl/xsd/maindoc/UBL-Invoice-2.1.xsd" ]; then
  echo "Fetching the UBL 2.1 schema…"
  mkdir -p "$cache/ubl"
  curl -sSfL -o "$cache/ubl/UBL-2.1.zip" "$UBL_URL"
  echo "$UBL_SHA256  $cache/ubl/UBL-2.1.zip" | sha256sum -c --quiet
  (cd "$cache/ubl" && unzip -q -o UBL-2.1.zip 'xsd/*')
fi

if [ ! -d "$cache/vefa-lib" ]; then
  mkdir -p "$cache/vefa-lib"
  docker run --rm --user "$user" -v "$cache/vefa-lib:/out" --entrypoint sh "$VEFA_IMAGE" -c 'cp /vefa-validator/lib/*.jar /out/'
fi

if [ "$#" -gt 0 ]; then
  files=()
  for f in "$@"; do files+=("/repo/$(realpath --relative-to="$repo" "$f")"); done
else
  mapfile -t files < <(cd "$repo" && ls src/__tests__/features/einvoice/fixtures/*.xml | sed 's#^#/repo/#')
fi

mkdir -p "$cache/runner"
cp "$repo/scripts/einvoice/Validate.java" "$cache/runner/"
docker run --rm --user "$user" -e HOME=/tmp -v "$cache:/cache" -v "$repo:/repo:ro" --entrypoint bash "$JDK_IMAGE" -c '
  cd /cache/runner && javac -cp "/cache/vefa-lib/*" -d . Validate.java &&
  java -cp ".:/cache/vefa-lib/*" -Dorg.slf4j.simpleLogger.defaultLogLevel=warn Validate \
    /cache/bis-'"$BIS_TAG"'/target/validator /cache/ubl/xsd "$@" 2>&1 |
    grep -v -E "^[0-9:.]+ \[main\] (INFO|DEBUG)|^[0-9:,]+ \|-|logback"
  exit "${PIPESTATUS[0]}"
' bash "${files[@]}"
