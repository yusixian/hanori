package ren.cosine.hanori.core.update

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/**
 * YDP1 zero-dependency binary delta patch engine ported from Yorozuya.
 *
 * Reconstructs target APKs byte-for-byte (preserving APK V2/V3 signature blocks)
 * with double SHA-256 verification on both base and target APKs.
 */
object ApkDeltaPatcher {
    private val MAGIC = byteArrayOf('Y'.code.toByte(), 'D'.code.toByte(), 'P'.code.toByte(), '1'.code.toByte())
    private const val OP_EOF = 0
    private const val OP_COPY = 1
    private const val OP_INSERT = 2
    private const val IO_BUFFER_SIZE = 64 * 1024

    data class PatchHeader(
        val baseSize: Long,
        val baseSha256Hex: String,
        val targetSize: Long,
        val targetSha256Hex: String,
    )

    fun sha256Hex(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(IO_BUFFER_SIZE)
        FileInputStream(file).use { input ->
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().toHexString()
    }

    fun readHeader(patchFile: File): PatchHeader {
        DataInputStream(BufferedInputStream(FileInputStream(patchFile), IO_BUFFER_SIZE)).use { dis ->
            return readHeaderFromStream(dis)
        }
    }

    fun applyPatch(
        baseApk: File,
        patchFile: File,
        outputApk: File,
        onProgress: ((Float) -> Unit)? = null,
    ): File {
        if (!baseApk.exists() || !baseApk.isFile) {
            throw IOException("基线安装包不存在：${baseApk.absolutePath}")
        }
        if (!patchFile.exists() || !patchFile.isFile) {
            throw IOException("增量补丁文件不存在：${patchFile.absolutePath}")
        }

        val tempOut = File(outputApk.parentFile ?: patchFile.parentFile, "${outputApk.name}.patching")
        tempOut.parentFile?.mkdirs()
        tempOut.delete()

        try {
            FileInputStream(patchFile).use { rawFis ->
                val bis = BufferedInputStream(rawFis, IO_BUFFER_SIZE)
                val headerDis = DataInputStream(bis)
                val header = readHeaderFromStream(headerDis)

                val actualBaseSize = baseApk.length()
                if (actualBaseSize != header.baseSize) {
                    throw IOException("基线 APK 大小不匹配（本机 $actualBaseSize vs 补丁 ${header.baseSize}）")
                }
                val actualBaseSha = sha256Hex(baseApk)
                if (!actualBaseSha.equals(header.baseSha256Hex, ignoreCase = true)) {
                    throw IOException("基线 APK 校验和不匹配")
                }

                val targetDigest = MessageDigest.getInstance("SHA-256")
                val buf = ByteArray(IO_BUFFER_SIZE)
                var written = 0L
                var lastReportedFraction = -1f

                RandomAccessFile(baseApk, "r").use { baseRaf ->
                    BufferedOutputStream(FileOutputStream(tempOut), IO_BUFFER_SIZE).use { out ->
                        DataInputStream(GZIPInputStream(bis, IO_BUFFER_SIZE)).use { ops ->
                            while (true) {
                                val op = ops.read()
                                if (op == -1 || op == OP_EOF) break
                                when (op) {
                                    OP_COPY -> {
                                        val offset = ops.readLong()
                                        val length = ops.readInt()
                                        if (offset < 0L || length < 0 || offset + length > actualBaseSize) {
                                            throw IOException("补丁 COPY 偏移越界")
                                        }
                                        baseRaf.seek(offset)
                                        var remaining = length
                                        while (remaining > 0) {
                                            val chunk = minOf(remaining, buf.size)
                                            baseRaf.readFully(buf, 0, chunk)
                                            out.write(buf, 0, chunk)
                                            targetDigest.update(buf, 0, chunk)
                                            remaining -= chunk
                                            written += chunk
                                        }
                                    }

                                    OP_INSERT -> {
                                        val length = ops.readInt()
                                        if (length < 0) throw IOException("补丁 INSERT 长度非法：$length")
                                        var remaining = length
                                        while (remaining > 0) {
                                            val chunk = minOf(remaining, buf.size)
                                            ops.readFully(buf, 0, chunk)
                                            out.write(buf, 0, chunk)
                                            targetDigest.update(buf, 0, chunk)
                                            remaining -= chunk
                                            written += chunk
                                        }
                                    }

                                    else -> throw IOException("未知补丁指令：0x${op.toString(16)}")
                                }

                                if (onProgress != null && header.targetSize > 0L) {
                                    val fraction = (written.toFloat() / header.targetSize.toFloat()).coerceIn(0f, 1f)
                                    if (fraction - lastReportedFraction >= 0.02f || fraction >= 1f) {
                                        lastReportedFraction = fraction
                                        onProgress(fraction)
                                    }
                                }
                            }
                        }
                        out.flush()
                    }
                }

                if (written != header.targetSize) {
                    throw IOException("合成 APK 大小不匹配（实际 $written vs 预期 ${header.targetSize}）")
                }
                val actualTargetSha = targetDigest.digest().toHexString()
                if (!actualTargetSha.equals(header.targetSha256Hex, ignoreCase = true)) {
                    throw IOException("合成 APK SHA-256 校验失败")
                }
            }

            if (outputApk.exists()) outputApk.delete()
            if (!tempOut.renameTo(outputApk)) {
                tempOut.copyTo(outputApk, overwrite = true)
                tempOut.delete()
            }
            return outputApk
        } catch (e: Exception) {
            tempOut.delete()
            throw e
        }
    }

    internal fun createPatch(
        baseApk: File,
        targetApk: File,
        patchOut: File,
        blockSize: Int = 4096,
    ): File {
        val baseBytes = baseApk.readBytes()
        val targetBytes = targetApk.readBytes()
        val baseSha = MessageDigest.getInstance("SHA-256").digest(baseBytes)
        val targetSha = MessageDigest.getInstance("SHA-256").digest(targetBytes)

        val index = HashMap<Long, ArrayList<Int>>(baseBytes.size / blockSize + 16)
        if (baseBytes.size >= blockSize) {
            var pos = 0
            while (pos + blockSize <= baseBytes.size) {
                val h = fnv64(baseBytes, pos, blockSize)
                val list = index.getOrPut(h) { ArrayList(2) }
                if (list.size < 8) list.add(pos)
                pos += blockSize
            }
        }

        patchOut.parentFile?.mkdirs()
        BufferedOutputStream(FileOutputStream(patchOut), IO_BUFFER_SIZE).use { rawOut ->
            val headerOut = DataOutputStream(rawOut)
            headerOut.write(MAGIC)
            headerOut.writeLong(baseBytes.size.toLong())
            headerOut.write(baseSha)
            headerOut.writeLong(targetBytes.size.toLong())
            headerOut.write(targetSha)
            headerOut.flush()

            DataOutputStream(GZIPOutputStream(rawOut, IO_BUFFER_SIZE)).use { ops ->
                var cursor = 0
                var pendingInsertStart = 0

                fun flushInsert(end: Int) {
                    val len = end - pendingInsertStart
                    if (len > 0) {
                        ops.writeByte(OP_INSERT)
                        ops.writeInt(len)
                        ops.write(targetBytes, pendingInsertStart, len)
                    }
                    pendingInsertStart = end
                }

                while (cursor + blockSize <= targetBytes.size) {
                    val h = fnv64(targetBytes, cursor, blockSize)
                    val candidates = index[h]
                    var bestBaseStart = -1
                    var bestMatchLen = 0

                    if (candidates != null) {
                        for (cand in candidates) {
                            if (!regionEquals(baseBytes, cand, targetBytes, cursor, blockSize)) continue
                            var len = blockSize
                            val maxRight = minOf(baseBytes.size - cand, targetBytes.size - cursor)
                            while (len < maxRight && baseBytes[cand + len] == targetBytes[cursor + len]) {
                                len++
                            }
                            if (len > bestMatchLen) {
                                bestMatchLen = len
                                bestBaseStart = cand
                            }
                        }
                    }

                    if (bestMatchLen >= blockSize) {
                        var back = 0
                        while (cursor - back > pendingInsertStart &&
                            bestBaseStart - back > 0 &&
                            baseBytes[bestBaseStart - back - 1] == targetBytes[cursor - back - 1]
                        ) {
                            back++
                        }
                        val matchTargetStart = cursor - back
                        val matchBaseStart = bestBaseStart - back
                        val matchLen = bestMatchLen + back

                        flushInsert(matchTargetStart)
                        ops.writeByte(OP_COPY)
                        ops.writeLong(matchBaseStart.toLong())
                        ops.writeInt(matchLen)

                        cursor = matchTargetStart + matchLen
                        pendingInsertStart = cursor
                    } else {
                        cursor += 1
                    }
                }

                flushInsert(targetBytes.size)
                ops.writeByte(OP_EOF)
                ops.flush()
            }
        }
        return patchOut
    }

    private fun readHeaderFromStream(dis: DataInputStream): PatchHeader {
        val magic = ByteArray(4)
        dis.readFully(magic)
        if (!magic.contentEquals(MAGIC)) throw IOException("无效的增量补丁格式")
        val baseSize = dis.readLong()
        val baseSha = ByteArray(32)
        dis.readFully(baseSha)
        val targetSize = dis.readLong()
        val targetSha = ByteArray(32)
        dis.readFully(targetSha)
        if (baseSize < 0L || targetSize < 0L) throw IOException("增量补丁头部尺寸非法")
        return PatchHeader(
            baseSize = baseSize,
            baseSha256Hex = baseSha.toHexString(),
            targetSize = targetSize,
            targetSha256Hex = targetSha.toHexString(),
        )
    }

    private fun fnv64(data: ByteArray, offset: Int, length: Int): Long {
        var h = -3750763034362895579L
        val end = offset + length
        var i = offset
        while (i < end) {
            h = (h xor (data[i].toLong() and 0xFFL)) * 1099511628211L
            i++
        }
        return h
    }

    private fun regionEquals(a: ByteArray, aOff: Int, b: ByteArray, bOff: Int, len: Int): Boolean {
        var i = 0
        while (i < len) {
            if (a[aOff + i] != b[bOff + i]) return false
            i++
        }
        return true
    }

    private fun ByteArray.toHexString(): String {
        val hexChars = "0123456789abcdef"
        val out = StringBuilder(size * 2)
        for (b in this) {
            val v = b.toInt() and 0xFF
            out.append(hexChars[v ushr 4])
            out.append(hexChars[v and 0x0F])
        }
        return out.toString()
    }
}
