#!/usr/bin/env python3
"""
YDP1 APK 增量补丁生成与校验工具（零外部依赖，移植自 yorozuya）。

用法示例：
  python3 scripts/generate-apk-delta.py old.apk new.apk \
      --from-version android-v0.1.0 --to-version android-v0.1.1 --abi arm64-v8a --verify

输出文件名规范（客户端 AppUpdater 按 base-<sha8> 或 from-v<ver> + ABI 匹配）：
  hanori-android-v<to>-from-v<from>-base-<base_sha8>-<abi>.ydp
"""

import argparse
import gzip
import hashlib
import io
import os
import struct
import sys

MAGIC = b"YDP1"
OP_EOF = 0
OP_COPY = 1
OP_INSERT = 2


def sha256_bytes(data: bytes) -> bytes:
    return hashlib.sha256(data).digest()


def normalize_semver(raw: str) -> str:
    text = raw.strip()
    if text.startswith("android-"):
        text = text[len("android-") :]
    return text.lstrip("vV")


def build_block_index(base_data: bytes, block_size: int) -> dict[bytes, list[int]]:
    index: dict[bytes, list[int]] = {}
    limit = len(base_data) - block_size
    pos = 0
    while pos <= limit:
        key = base_data[pos : pos + 32]
        bucket = index.get(key)
        if bucket is None:
            index[key] = [pos]
        elif len(bucket) < 8:
            bucket.append(pos)
        pos += block_size
    return index


def generate_patch(
    base_path: str,
    target_path: str,
    out_path: str,
    block_size: int = 4096,
) -> tuple[int, int, int, str, str]:
    with open(base_path, "rb") as f:
        base_data = f.read()
    with open(target_path, "rb") as f:
        target_data = f.read()

    base_sha = sha256_bytes(base_data)
    target_sha = sha256_bytes(target_data)
    base_mv = memoryview(base_data)
    target_mv = memoryview(target_data)

    index = build_block_index(base_data, block_size)

    ops_buf = io.BytesIO()
    cursor = 0
    pending_insert_start = 0
    n_base = len(base_data)
    n_target = len(target_data)
    copied_total = 0
    inserted_total = 0

    def flush_insert(end: int) -> None:
        nonlocal pending_insert_start, inserted_total
        length = end - pending_insert_start
        if length > 0:
            ops_buf.write(struct.pack(">BI", OP_INSERT, length))
            ops_buf.write(target_mv[pending_insert_start:end])
            inserted_total += length
        pending_insert_start = end

    probe_step = max(256, block_size // 4)
    while cursor + block_size <= n_target:
        key = target_data[cursor : cursor + 32]
        candidates = index.get(key)
        best_base = -1
        best_len = 0

        if not candidates:
            found_positions: list[int] = []
            search_from = 0
            while len(found_positions) < 4:
                hit = base_data.find(key, search_from)
                if hit < 0 or hit + block_size > n_base:
                    break
                found_positions.append(hit)
                search_from = hit + 1
            if found_positions:
                candidates = found_positions

        if candidates:
            for cand in candidates:
                if base_mv[cand : cand + block_size] != target_mv[cursor : cursor + block_size]:
                    continue
                length = block_size
                max_right = min(n_base - cand, n_target - cursor)
                while (
                    length + 65536 <= max_right
                    and base_mv[cand + length : cand + length + 65536]
                    == target_mv[cursor + length : cursor + length + 65536]
                ):
                    length += 65536
                while (
                    length + 1024 <= max_right
                    and base_mv[cand + length : cand + length + 1024]
                    == target_mv[cursor + length : cursor + length + 1024]
                ):
                    length += 1024
                while length < max_right and base_data[cand + length] == target_data[cursor + length]:
                    length += 1
                if length > best_len:
                    best_len = length
                    best_base = cand

        if best_len >= block_size:
            back = 0
            max_back = min(cursor - pending_insert_start, best_base)
            while back < max_back and base_data[best_base - back - 1] == target_data[cursor - back - 1]:
                back += 1
            match_target_start = cursor - back
            match_base_start = best_base - back
            match_len = best_len + back

            flush_insert(match_target_start)
            ops_buf.write(struct.pack(">BQI", OP_COPY, match_base_start, match_len))
            copied_total += match_len

            cursor = match_target_start + match_len
            pending_insert_start = cursor
        else:
            cursor += probe_step

    flush_insert(n_target)
    ops_buf.write(struct.pack(">B", OP_EOF))

    compressed_ops = gzip.compress(ops_buf.getvalue(), compresslevel=9)
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(MAGIC)
        f.write(struct.pack(">Q", n_base))
        f.write(base_sha)
        f.write(struct.pack(">Q", n_target))
        f.write(target_sha)
        f.write(compressed_ops)

    patch_size = os.path.getsize(out_path)
    return patch_size, copied_total, inserted_total, base_sha.hex(), target_sha.hex()


def verify_patch(base_path: str, patch_path: str, expected_target_path: str) -> None:
    with open(base_path, "rb") as f:
        base_data = f.read()
    with open(expected_target_path, "rb") as f:
        expected_target = f.read()

    with open(patch_path, "rb") as f:
        magic = f.read(4)
        assert magic == MAGIC, f"Bad magic: {magic!r}"
        base_size = struct.unpack(">Q", f.read(8))[0]
        base_sha = f.read(32)
        target_size = struct.unpack(">Q", f.read(8))[0]
        target_sha = f.read(32)
        assert base_size == len(base_data), "Base size mismatch"
        assert base_sha == sha256_bytes(base_data), "Base SHA-256 mismatch"
        ops = io.BytesIO(gzip.decompress(f.read()))

    out = bytearray()
    while True:
        b = ops.read(1)
        if not b or b[0] == OP_EOF:
            break
        op = b[0]
        if op == OP_COPY:
            offset, length = struct.unpack(">QI", ops.read(12))
            out.extend(base_data[offset : offset + length])
        elif op == OP_INSERT:
            length = struct.unpack(">I", ops.read(4))[0]
            out.extend(ops.read(length))
        else:
            raise ValueError(f"Unknown opcode: {op}")

    assert len(out) == target_size, f"Target size mismatch: {len(out)} != {target_size}"
    assert sha256_bytes(bytes(out)) == target_sha, "Target SHA-256 mismatch"
    assert bytes(out) == expected_target, "Reconstructed bytes differ from target APK"


def main() -> int:
    parser = argparse.ArgumentParser(description="生成 Hanori Android YDP1 APK 增量补丁")
    parser.add_argument("base_apk", help="旧版本基准 APK 路径")
    parser.add_argument("target_apk", help="新版本目标 APK 路径")
    parser.add_argument("-o", "--output", help="输出 .ydp 文件路径（留空则按标准规范自动命名）")
    parser.add_argument("--from-version", default="prev", help="旧版本标签，如 android-v0.1.0")
    parser.add_argument("--to-version", default="next", help="新版本标签，如 android-v0.1.1")
    parser.add_argument("--abi", default="arm64-v8a", help="目标 ABI，如 arm64-v8a / x86_64")
    parser.add_argument("--block-size", type=int, default=4096, help="块索引大小（默认 4096）")
    parser.add_argument("--verify", action="store_true", help="生成后立即做完整逐字节还原校验")
    args = parser.parse_args()

    with open(args.base_apk, "rb") as f:
        base_sha8 = hashlib.sha256(f.read()).hexdigest()[:8]

    out_path = args.output
    if not out_path:
        from_v = normalize_semver(args.from_version)
        to_v = normalize_semver(args.to_version)
        out_name = f"hanori-android-v{to_v}-from-v{from_v}-base-{base_sha8}-{args.abi}.ydp"
        out_path = os.path.join(os.path.dirname(os.path.abspath(args.target_apk)), out_name)

    target_size = os.path.getsize(args.target_apk)
    patch_size, copied, inserted, base_sha, target_sha = generate_patch(
        args.base_apk, args.target_apk, out_path, block_size=args.block_size
    )
    saved_pct = (1.0 - patch_size / target_size) * 100.0 if target_size > 0 else 0.0

    print(f"Patch generated: {out_path}")
    print(f"  Base SHA-256  : {base_sha[:16]}...")
    print(f"  Target SHA-256: {target_sha[:16]}...")
    print(f"  Target APK    : {target_size / 1048576:.2f} MB")
    print(f"  Delta Patch   : {patch_size / 1048576:.2f} MB (saved {saved_pct:.1f}%)")
    print(f"  Reused (COPY) : {copied / 1048576:.2f} MB | New (INSERT): {inserted / 1048576:.2f} MB")

    if args.verify:
        verify_patch(args.base_apk, out_path, args.target_apk)
        print("  Verify        : OK (100% byte-for-byte identical)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
