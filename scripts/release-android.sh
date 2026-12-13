#!/usr/bin/env bash
set -euo pipefail

# Hanori Android 一键规范发版脚本（独立命名空间 android-vX.Y.Z，不触发服务端 Docker 构建）
# 用法：
#   ./scripts/release-android.sh --dry-run --allow-dirty
#   ./scripts/release-android.sh --title "Hanori Android v0.1.0" --notes-file notes.md

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ANDROID_DIR="$REPO_ROOT/apps/android"
GRADLE_FILE="$ANDROID_DIR/app/build.gradle.kts"

DRY_RUN=false
ALLOW_DIRTY=false
SKIP_DELTA=false
PREV_VERSION=""
DELTA_HISTORY=5
RELEASE_TITLE=""
RELEASE_NOTES=""
NOTES_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --allow-dirty) ALLOW_DIRTY=true; shift ;;
    --skip-delta) SKIP_DELTA=true; shift ;;
    --from-version) PREV_VERSION="$2"; shift 2 ;;
    --delta-history) DELTA_HISTORY="$2"; shift 2 ;;
    --title) RELEASE_TITLE="$2"; shift 2 ;;
    --notes) RELEASE_NOTES="$2"; shift 2 ;;
    --notes-file) NOTES_FILE="$2"; shift 2 ;;
    -h|--help)
      sed -n '4,8p' "$0"
      exit 0
      ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "${JAVA_HOME:-}" && -d "/opt/homebrew/Cellar/openjdk@17" ]]; then
  LATEST_JDK17="$(ls -d /opt/homebrew/Cellar/openjdk@17/*/libexec/openjdk.jdk/Contents/Home 2>/dev/null | tail -n 1 || true)"
  if [[ -n "$LATEST_JDK17" ]]; then
    export JAVA_HOME="$LATEST_JDK17"
    export PATH="$JAVA_HOME/bin:$PATH"
  fi
fi

CURRENT_BRANCH="$(git -C "$REPO_ROOT" branch --show-current)"
if [[ "$CURRENT_BRANCH" != "main" && "$DRY_RUN" != "true" ]]; then
  echo "Release must run on main branch (current: $CURRENT_BRANCH)" >&2
  exit 1
fi
if [[ "$ALLOW_DIRTY" != "true" && -n "$(git -C "$REPO_ROOT" status --porcelain --untracked-files=no)" ]]; then
  echo "Working tree has uncommitted changes (use --allow-dirty --dry-run to preview)" >&2
  exit 1
fi

VERSION_NAME="$(sed -nE 's/.*versionName *= *"([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' "$GRADLE_FILE" | head -n 1)"
VERSION_CODE="$(sed -nE 's/.*versionCode *= *([0-9]+).*/\1/p' "$GRADLE_FILE" | head -n 1)"
if [[ -z "$VERSION_NAME" || -z "$VERSION_CODE" ]]; then
  echo "Could not parse versionName/versionCode from $GRADLE_FILE" >&2
  exit 1
fi

TAG="android-v${VERSION_NAME}"
VER_TAG="v${VERSION_NAME}"
if git -C "$REPO_ROOT" rev-parse "$TAG" >/dev/null 2>&1 && [[ "$DRY_RUN" != "true" ]]; then
  echo "Tag $TAG already exists. Bump versionCode and versionName in $GRADLE_FILE." >&2
  exit 1
fi

if [[ "$DRY_RUN" != "true" && ! -f "$ANDROID_DIR/keystore.properties" && -z "${HANORI_KEYSTORE_PATH:-}" ]]; then
  echo "Missing release signing config (apps/android/keystore.properties or HANORI_KEYSTORE_PATH)" >&2
  exit 1
fi

echo "Preparing $TAG (versionCode=$VERSION_CODE, dryRun=$DRY_RUN)"

(cd "$ANDROID_DIR" && ./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleRelease)

STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT

RELEASE_APK_DIR="$ANDROID_DIR/app/build/outputs/apk/release"
for abi in arm64-v8a x86_64; do
  SRC_APK="$RELEASE_APK_DIR/app-${abi}-release.apk"
  if [[ ! -f "$SRC_APK" ]]; then
    echo "Missing built APK: $SRC_APK" >&2
    exit 1
  fi
  cp "$SRC_APK" "$STAGE_DIR/hanori-android-${VER_TAG}-${abi}-release.apk"
done

if [[ "$SKIP_DELTA" != "true" ]]; then
  BASE_VERSIONS=()
  if [[ -n "$PREV_VERSION" ]]; then
    [[ "$PREV_VERSION" != "$TAG" ]] && BASE_VERSIONS=("$PREV_VERSION")
  elif [[ "$DELTA_HISTORY" -gt 0 ]]; then
    while IFS= read -r ver; do
      [[ -n "$ver" ]] && BASE_VERSIONS+=("$ver")
    done < <(gh release list --limit 40 --json tagName,isDraft,isPrerelease -q "[.[] | select(.isDraft==false and .isPrerelease==false and (.tagName | startswith(\"android-v\")) and .tagName != \"$TAG\") | .tagName][:${DELTA_HISTORY}] | .[]")
  fi

  for base_tag in "${BASE_VERSIONS[@]}"; do
    base_ver="${base_tag#android-}"
    BASE_DIR="$STAGE_DIR/prev/$base_tag"
    mkdir -p "$BASE_DIR"
    if ! gh release download "$base_tag" --dir "$BASE_DIR" -p "*.apk"; then
      echo "Skipping delta for $base_tag (failed to download APKs)" >&2
      continue
    fi
    for abi in arm64-v8a x86_64; do
      PREV_APK="$BASE_DIR/hanori-android-${base_ver}-${abi}-release.apk"
      NEW_APK="$STAGE_DIR/hanori-android-${VER_TAG}-${abi}-release.apk"
      if [[ -f "$PREV_APK" ]]; then
        python3 "$REPO_ROOT/scripts/generate-apk-delta.py" \
          "$PREV_APK" "$NEW_APK" \
          --from-version "$base_tag" --to-version "$TAG" --abi "$abi" --verify
      fi
    done
  done
fi

ls -lh "$STAGE_DIR"/hanori-android-"${VER_TAG}"-*.apk "$STAGE_DIR"/hanori-android-"${VER_TAG}"-*.ydp 2>/dev/null || true

if [[ "$DRY_RUN" == "true" ]]; then
  echo "Dry-run succeeded. No git tag or GitHub Release was created."
  exit 0
fi

TITLE_ARG="${RELEASE_TITLE:-Hanori Android ${VER_TAG}}"
git -C "$REPO_ROOT" tag -a "$TAG" -m "$TITLE_ARG"
git -C "$REPO_ROOT" push origin main "$TAG"

UPLOAD_FILES=("$STAGE_DIR"/hanori-android-"${VER_TAG}"-*.apk)
shopt -s nullglob
DELTA_FILES=("$STAGE_DIR"/hanori-android-"${VER_TAG}"-*.ydp)
shopt -u nullglob
if [[ ${#DELTA_FILES[@]} -gt 0 ]]; then
  UPLOAD_FILES+=("${DELTA_FILES[@]}")
fi

if [[ -n "$NOTES_FILE" ]]; then
  gh release create "$TAG" "${UPLOAD_FILES[@]}" --title "$TITLE_ARG" --notes-file "$NOTES_FILE"
elif [[ -n "$RELEASE_NOTES" ]]; then
  gh release create "$TAG" "${UPLOAD_FILES[@]}" --title "$TITLE_ARG" --notes "$RELEASE_NOTES"
else
  gh release create "$TAG" "${UPLOAD_FILES[@]}" --title "$TITLE_ARG" --generate-notes
fi

echo "Published $TAG successfully."
