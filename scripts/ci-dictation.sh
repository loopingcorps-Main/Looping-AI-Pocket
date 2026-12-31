#!/usr/bin/env bash
# Runs only on the explicitly approved disposable GitHub-hosted CI runner.
# No secrets, real audio, customer files, release publishing, or model artifact upload.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_OS:-}" == Linux ]]
repo="$PWD"
scratch="$(mktemp -d "$RUNNER_TEMP/pocket-dictation.XXXXXXXX")"
evidence="$repo/dictation-ci-evidence"
pack="$repo/release-prep/dictation"
mkdir -p "$evidence" "$pack"
trap 'rm -f "$pack/ggml-tiny.bin" "$pack/ggml-tiny.bin.partial" "$scratch/english.wav" "$scratch/french.wav" "$scratch/english-original.wav" "$scratch/french-original.wav"' EXIT
exec > >(tee "$evidence/build.log") 2>&1
node_bin="$(command -v node)"
node --version
uname -a
echo "GitHub commit: $GITHUB_SHA"

fetch_exact() {
  local remote="$1" commit="$2" destination="$3"
  git init -q "$destination"
  git -C "$destination" remote add origin "$remote"
  git -C "$destination" fetch --depth 1 origin "$commit"
  git -C "$destination" checkout --detach FETCH_HEAD
  test "$(git -C "$destination" rev-parse HEAD)" = "$commit"
}
fetch_exact https://github.com/ggml-org/whisper.cpp.git 4979e04f5dcaccb36057e059bbaed8a2f5288315 "$scratch/whisper"
fetch_exact https://github.com/emscripten-core/emsdk.git 389a68bc35dcff7ebae4614e1615099dafda00d1 "$scratch/emsdk"
"$scratch/emsdk/emsdk" install 4.0.15
"$scratch/emsdk/emsdk" activate 4.0.15
# Emscripten setup shell scripts may refer to unset variables.
set +u
source "$scratch/emsdk/emsdk_env.sh"
set -u
emcc --version
cmake --version
emcmake cmake -S "$repo/native/dictation" -B "$scratch/build" -DWHISPER_SOURCE="$scratch/whisper" -DCMAKE_BUILD_TYPE=Release
cmake --build "$scratch/build" --config Release --parallel 2

# Reject unexpected emitted runtime code rather than silently accepting it.
mapfile -t glue < <(find "$scratch/build" -type f -name pocket-whisper.mjs)
mapfile -t wasm < <(find "$scratch/build" -type f -name pocket-whisper.wasm)
test "${#glue[@]}" = 1 && test "${#wasm[@]}" = 1
cp "${glue[0]}" "$pack/pocket-whisper.mjs"
cp "${wasm[0]}" "$pack/pocket-whisper.wasm"
cp "$repo/native/dictation/worker.mjs" "$pack/worker.mjs"
{
  printf 'whisper.cpp v1.8.2 - upstream licence\n\n'
  cat "$scratch/whisper/LICENSE"
  printf '\n\nEmscripten compiler/runtime - upstream licence\n\n'
  cat "$scratch/emsdk/upstream/emscripten/LICENSE"
  printf '\n\nEmscripten SDK - upstream licence\n\n'
  cat "$scratch/emsdk/LICENSE"
  printf '\n\nDevelopment candidate only; full redistribution notice review pending.\n'
} > "$pack/LICENSE.txt"
mkdir -p "$evidence/engine"
cp "$pack/"{pocket-whisper.mjs,pocket-whisper.wasm,worker.mjs,LICENSE.txt} "$evidence/engine/"
(cd "$evidence/engine" && sha256sum pocket-whisper.mjs pocket-whisper.wasm worker.mjs LICENSE.txt) > "$evidence/engine-sha256.txt"

# The model is verified and used strictly in this temporary test pack.
cd "$repo"
"$node_bin" --experimental-strip-types scripts/prepare-dictation-model.mjs --owner-approved
# Synthetic speech generation is a CI test dependency only.
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends espeak-ng ffmpeg
espeak-ng --version
ffmpeg -version | head -n 1
espeak-ng -v en-us -s 135 -w "$scratch/english-original.wav" 'The blue train is ready.'
espeak-ng -v fr-fr -s 135 -w "$scratch/french-original.wav" 'Le train bleu est pr�t.'
ffmpeg -v error -y -i "$scratch/english-original.wav" -ar 16000 -ac 1 -c:a pcm_s16le "$scratch/english.wav"
ffmpeg -v error -y -i "$scratch/french-original.wav" -ar 16000 -ac 1 -c:a pcm_s16le "$scratch/french.wav"

# The only transcription runs occur in a new network namespace, without
# external network interfaces. Drop privileges before launching the worker.
run_offline() {
  sudo unshare --net --setuid "$(id -u)" --setgid "$(id -g)" -- \
    env -i HOME="$scratch" PATH="/usr/bin:/bin" "$node_bin" --experimental-strip-types \
    "$repo/scripts/validate-dictation-runtime.mjs" "$pack" "$1" "$2" "$3" --reviewed-development-pack --report-fixture-text
}
# Run both tests even if one fails, and preserve their exact outcomes.
set +e
run_offline "$scratch/english.wav" en 'blue train' | tee "$evidence/offline-en.json"
en_status=${PIPESTATUS[0]}
run_offline "$scratch/french.wav" fr 'train bleu' | tee "$evidence/offline-fr.json"
fr_status=${PIPESTATUS[0]}
set -e
printf 'English exit: %s\nFrench exit: %s\nLinux development host only; Windows/macOS/USB/microphone untested.\n' "$en_status" "$fr_status" | tee "$evidence/summary.txt"
test "$en_status" -eq 0 && test "$fr_status" -eq 0
