#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
root=$PWD
mkdir -p .cache
cd .cache
wheel=ziglang-0.14.1-py3-none-manylinux_2_12_x86_64.manylinux2010_x86_64.musllinux_1_1_x86_64.whl
test -f "$wheel" || python3 -m pip download --only-binary=:all: --no-deps --platform manylinux2010_x86_64 ziglang==0.14.1
test -f webp.tar.gz || curl -fsSL https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0.tar.gz -o webp.tar.gz
echo "6eb9d4d759b292c83810dbee2e9e8e3fbfbf01d864e6e9811bae711fd74e1c2f  $wheel
e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564  webp.tar.gz" | sha256sum -c -
dir=$(mktemp -d "$PWD/build.XXXXXX")
trap 'rm -rf "$dir"' EXIT
unzip -q "$wheel" -d "$dir"
tar xf webp.tar.gz -C "$dir"
cd "$dir/libwebp-1.6.0"
export ZIG_GLOBAL_CACHE_DIR="$dir/cache" ZIG_LOCAL_CACHE_DIR="$dir/local"
mapfile -t sources < <(printf '%s\n' src/{enc,dsp,utils}/*.c sharpyuv/*.c | grep -Ev 'sse|neon|mips|msa|avx')
../ziglang/zig cc -target wasm32-wasi -mexec-model=reactor -Oz -flto -s -I. \
 -Wl,--max-memory=134217728 -Wl,--export=prepare,--export=encode,--export=output,--export=WebPGetEncoderVersion \
 "$root/scripts/encoder.c" "${sources[@]}" -o "$root/.cache/encoder.wasm"
echo "80cecab2f7bc2edda6b938a2e3b6a449f113ffa315000b1704447da7fc6dc24f  $root/.cache/encoder.wasm" | sha256sum -c -
{
 echo 'libwebp 1.6.0 (4fa21912338357f89e4fd51cf2368325b59e9bd9)'
 cat COPYING PATENTS
 echo 'Zig 0.14.1 and WASI libc'
 cat ../ziglang/LICENSE
 cd ../ziglang/lib/libc/wasi
 cat LICENSE LICENSE-MIT LICENSE-APACHE LICENSE-APACHE-LLVM libc-top-half/musl/COPYRIGHT libc-bottom-half/cloudlibc/LICENSE
 head -5 emmalloc/emmalloc.c; echo " */"
 cat LICENSE-MIT
 echo 'fast-png 8.0.0 (scanline decoding)'
 cat "$root/node_modules/fast-png/LICENSE"
} > "$root/THIRD_PARTY_NOTICES"
