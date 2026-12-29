#!/usr/bin/env bash
set -euo pipefail

windows_asset="NexOrca-${APP_VERSION}-windows-x64.exe"
if [[ ! -s "$windows_asset" ]]; then
  # Keep recovery of previously built legacy installers possible.
  windows_asset="NexOrca-${APP_VERSION}-x64-slim.exe"
fi
assets=(
  "$windows_asset"
  "NexOrca-${APP_VERSION}-macos-x64.dmg"
)
arm_asset="NexOrca-${APP_VERSION}-macos-arm64.dmg"
for asset in "${assets[@]}"; do
  test -s "$asset"
done
if [[ -s "$arm_asset" ]]; then
  assets+=("$arm_asset")
elif [[ "${ALLOW_PARTIAL:-false}" != true ]]; then
  echo "Missing required installer: $arm_asset" >&2
  exit 1
fi

tag="nexorca-v${APP_VERSION}-nexhub-v${PLUGIN_VERSION}-${SOURCE_COMMIT:0:12}"
title="NexOrca ${APP_VERSION} (NexHub plugin ${PLUGIN_VERSION})"
release=''
if view=$(gh release view "$tag" --json isDraft,assets 2>/dev/null); then
  release=$(jq -c '{draft: .isDraft, assets}' <<< "$view")
  if [[ $(jq -r .draft <<< "$release") == false ]]; then
    release=$(gh api "repos/${GH_REPO}/releases/tags/${tag}")
  fi
fi

# Published installers are immutable. A later recovery run may add a missing architecture.
if [[ -n "$release" ]] && [[ $(jq -r .draft <<< "$release") == false ]]; then
  tag_commit=$(gh api "repos/${GH_REPO}/git/ref/tags/${tag}" --jq .object.sha)
  test "$tag_commit" = "$SOURCE_COMMIT"
  for asset in "${assets[@]}"; do
    existing=$(jq -r --arg name "$asset" '.assets[] | select(.name == $name) | .digest' <<< "$release")
    if [[ -n "$existing" ]]; then
      test "$existing" = "sha256:$(sha256sum "$asset" | cut -d' ' -f1)"
    fi
  done
  if [[ ! -s "$arm_asset" ]] && jq -e --arg name "$arm_asset" '.assets | any(.name == $name)' <<< "$release" > /dev/null; then
    echo "Release $tag already includes Apple Silicon."
    exit 0
  fi
fi

sha256sum "${assets[@]}" > SHA256SUMS.txt
notes=$(mktemp)
cat > "$notes" <<EOF
NexOrca **${APP_VERSION}** with NexHub plugin **${PLUGIN_VERSION}**.

Source commit: \`${SOURCE_COMMIT}\`

- Windows x64: \`${assets[0]}\`
- macOS Intel (x64): \`${assets[1]}\`
EOF
if [[ -s "$arm_asset" ]]; then
  echo "- macOS Apple Silicon (arm64): \`$arm_asset\`" >> "$notes"
else
  echo '- macOS Apple Silicon (arm64): pending GitHub runner availability.' >> "$notes"
fi
cat >> "$notes" <<'EOF'
- Verify downloads using `SHA256SUMS.txt`.

Signing: Windows installer is unsigned. macOS is ad-hoc signed and has not been notarized by Apple.
EOF

if [[ -z "$release" ]]; then
  gh release create "$tag" --target "$SOURCE_COMMIT" --draft --title "$title" --notes-file "$notes"
  release='{"draft":true,"assets":[]}'
fi

if [[ $(jq -r .draft <<< "$release") == true ]]; then
  gh release upload "$tag" "${assets[@]}" SHA256SUMS.txt --clobber
else
  for asset in "${assets[@]}"; do
    if ! jq -e --arg name "$asset" '.assets | any(.name == $name)' <<< "$release" > /dev/null; then
      gh release upload "$tag" "$asset"
    fi
  done
  checksum_digest=$(jq -r '.assets[] | select(.name == "SHA256SUMS.txt") | .digest' <<< "$release")
  if [[ "$checksum_digest" != "sha256:$(sha256sum SHA256SUMS.txt | cut -d' ' -f1)" ]]; then
    gh release upload "$tag" SHA256SUMS.txt --clobber
  fi
fi
gh release edit "$tag" --notes-file "$notes" --draft=false --latest
