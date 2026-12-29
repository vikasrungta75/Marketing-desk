#!/bin/bash
# Starts Marketing desk. The first start downloads Node.js and the app's parts into this folder.
set -e
cd "$(dirname "$0")"
V=v24.24.0
fail() { echo; echo "$1"; read -r -p "Press Enter to close." _; exit 1; }
trap 'fail "Something went wrong. Copy the text above and send it to Claude."' ERR
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) P=darwin-arm64; SUM=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  Darwin-x86_64) P=darwin-x64; SUM=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  Linux-x86_64) P=linux-x64; SUM=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
  Linux-aarch64) P=linux-arm64; SUM=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
  *) fail "This computer type is not supported." ;;
esac
N="$PWD/.runtime/node-$V-$P"
if [ ! -x "$N/bin/node" ]; then
  echo "Downloading Node.js. This happens once."
  mkdir -p .runtime
  curl -fL --progress-bar -o .runtime/node.tgz "https://nodejs.org/dist/$V/node-$V-$P.tar.gz"
  if command -v shasum >/dev/null; then GOT=$(shasum -a 256 .runtime/node.tgz); else GOT=$(sha256sum .runtime/node.tgz); fi
  [ "${GOT%% *}" = "$SUM" ] || fail "The Node.js download was damaged. Try again."
  tar -xzf .runtime/node.tgz -C .runtime
  rm .runtime/node.tgz
fi
export PATH="$N/bin:$PATH"
if ! cmp -s package-lock.json .runtime/installed.json; then
  echo "Installing the app's parts. This happens once for each version."
  npm ci --no-audit --no-fund --loglevel=error --no-update-notifier
  cp package-lock.json .runtime/installed.json
fi
trap - ERR
node desktop/start.js || fail "The tool closed because of a problem."
