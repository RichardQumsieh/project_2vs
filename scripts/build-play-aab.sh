#!/usr/bin/env bash
# Build a signed Google Play .aab locally with EAS (no EAS cloud build needed).
# Usage: scripts/build-play-aab.sh [output.aab]
#
# Environment:
#   ANDROID_HOME / ANDROID_SDK_ROOT   Android SDK (required)
#   JAVA_HOME                         JDK
#   BUNDLETOOL_JAR                    official bundletool-all jar (required for verification)
#   SOPHIA_UPLOAD_CREDENTIALS         JSON file OUTSIDE the repo with the separate Play upload key,
#                                     same shape as EAS credentials.json. When set, the AAB is
#                                     re-signed with that key. The EAS default key stays unchanged
#                                     and continues to sign sideloaded APKs.
#   SOPHIA_EXPECTED_UPLOAD_SHA1       expected public SHA-1 of the final AAB signer
#   SOPHIA_AAB_TEST=1                 allow a test build signed by the current EAS key (do not upload)
#   SOPHIA_ALLOW_DIRTY=1              allow building with uncommitted changes
#
# Contains no secrets. See docs/play/signing.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MOBILE="$ROOT/mobile"
OUTPUT="${1:-$HOME/sophia-play/sophia-play.aab}"

if [ -n "${JAVA_HOME:-}" ]; then export PATH="$JAVA_HOME/bin:$PATH"; fi
ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$ANDROID_HOME" ]; then echo "Set ANDROID_HOME to the Android SDK." >&2; exit 1; fi
export ANDROID_HOME ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

case "$OUTPUT" in /*) ;; *) OUTPUT="$PWD/$OUTPUT" ;; esac
case "$OUTPUT" in *.aab) ;; *) echo "Output must end in .aab." >&2; exit 1 ;; esac

BUNDLETOOL_JAR="${BUNDLETOOL_JAR:-}"
if [ ! -f "$BUNDLETOOL_JAR" ]; then
  echo "Set BUNDLETOOL_JAR to bundletool-all from https://github.com/google/bundletool/releases" >&2
  exit 1
fi

if [ -n "${SOPHIA_UPLOAD_CREDENTIALS:-}" ]; then
  [ -f "$SOPHIA_UPLOAD_CREDENTIALS" ] || { echo "SOPHIA_UPLOAD_CREDENTIALS file not found." >&2; exit 1; }
  SOPHIA_UPLOAD_CREDENTIALS="$(realpath "$SOPHIA_UPLOAD_CREDENTIALS")"
  case "$SOPHIA_UPLOAD_CREDENTIALS" in
    "$ROOT"/*) echo "Keep the upload credentials outside the repository." >&2; exit 1 ;;
  esac
elif [ "${SOPHIA_AAB_TEST:-}" != "1" ]; then
  echo "Set SOPHIA_UPLOAD_CREDENTIALS to the separate Play upload key (docs/play/signing.md)." >&2
  echo "For a test build only, set SOPHIA_AAB_TEST=1." >&2
  exit 1
fi

if [ "${SOPHIA_ALLOW_DIRTY:-}" != "1" ] && [ -n "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]; then
  echo "There are uncommitted changes. Commit them or set SOPHIA_ALLOW_DIRTY=1." >&2
  exit 1
fi

# Never run two Gradle builds at once on this machine.
if pgrep -f '[g]radle-wrapper.jar|[G]radleWrapperMain|[e]as-cli build|[e]as build' >/dev/null 2>&1; then
  echo "Another Gradle/EAS build is running. Wait for it to finish and try again." >&2
  exit 1
fi
exec 9>"${TMPDIR:-/tmp}/sophia-play-aab.lock"
if command -v flock >/dev/null 2>&1; then
  flock -n 9 || { echo "Another Play build is running." >&2; exit 1; }
fi

export GRADLE_OPTS="${SOPHIA_GRADLE_OPTS:--Xmx1g -Dorg.gradle.jvmargs=-Xmx3g -Dorg.gradle.workers.max=2 -Dkotlin.daemon.jvm.options=-Xmx1536m -Dorg.gradle.parallel=false}"
export CMAKE_BUILD_PARALLEL_LEVEL=2

cd "$MOBILE"
[ -d node_modules ] || npm ci

mkdir -p "$(dirname "$OUTPUT")"
WORK="$(mktemp -d "$(dirname "$OUTPUT")/.sophia-aab.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
TMP_AAB="$WORK/sophia.aab"

# EAS local build; the production profile sets EXPO_PUBLIC_PLAY_STORE=1.
npx eas-cli build -p android --profile production --local --non-interactive --output "$TMP_AAB"

[ -s "$TMP_AAB" ] || { echo "Build produced no AAB." >&2; exit 1; }
if [ -n "${SOPHIA_UPLOAD_CREDENTIALS:-}" ]; then
  python3 "$ROOT/scripts/resign-aab.py" "$TMP_AAB" "$SOPHIA_UPLOAD_CREDENTIALS"
fi

VERIFY=(python3 "$ROOT/scripts/verify-play-aab.py" "$TMP_AAB" --bundletool "$BUNDLETOOL_JAR")
[ "${SOPHIA_AAB_TEST:-}" != "1" ] || VERIFY+=(--test)
if ! "${VERIFY[@]}"; then
  mv -f "$TMP_AAB" "${OUTPUT%.aab}.rejected.aab"
  echo "Verification failed. The bundle was saved as ${OUTPUT%.aab}.rejected.aab; do not upload it." >&2
  exit 1
fi
mv -f "$TMP_AAB" "$OUTPUT"
ls -la "$OUTPUT"
