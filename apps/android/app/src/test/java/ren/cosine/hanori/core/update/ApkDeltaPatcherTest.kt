package ren.cosine.hanori.core.update

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException

class ApkDeltaPatcherTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `createPatch and applyPatch reconstruct target apk byte for byte`() {
        val baseBytes = ByteArray(128 * 1024) { ((it * 31) and 0xFF).toByte() }
        val targetBytes = baseBytes.copyOf()
        for (i in 40_000 until 42_500) {
            targetBytes[i] = ((i * 7 + 13) and 0xFF).toByte()
        }

        val baseFile = tempFolder.newFile("base.apk").apply { writeBytes(baseBytes) }
        val targetFile = tempFolder.newFile("target.apk").apply { writeBytes(targetBytes) }
        val patchFile = tempFolder.newFile("delta.ydp")
        val outputFile = tempFolder.newFile("rebuilt.apk")

        ApkDeltaPatcher.createPatch(baseFile, targetFile, patchFile)
        assertTrue("Patch should be significantly smaller than full APK", patchFile.length() < targetFile.length() / 4)

        val rebuilt = ApkDeltaPatcher.applyPatch(baseFile, patchFile, outputFile)
        assertArrayEquals(targetBytes, rebuilt.readBytes())
        assertEquals(ApkDeltaPatcher.sha256Hex(targetFile), ApkDeltaPatcher.sha256Hex(rebuilt))
    }

    @Test(expected = IOException::class)
    fun `applyPatch rejects mismatched base apk`() {
        val baseFile = tempFolder.newFile("base2.apk").apply { writeBytes(ByteArray(16_384) { 1 }) }
        val wrongBase = tempFolder.newFile("wrong.apk").apply { writeBytes(ByteArray(16_384) { 2 }) }
        val targetFile = tempFolder.newFile("target2.apk").apply { writeBytes(ByteArray(16_384) { 3 }) }
        val patchFile = tempFolder.newFile("delta2.ydp")
        val outputFile = tempFolder.newFile("rebuilt2.apk")

        ApkDeltaPatcher.createPatch(baseFile, targetFile, patchFile)
        ApkDeltaPatcher.applyPatch(wrongBase, patchFile, outputFile)
    }
}
