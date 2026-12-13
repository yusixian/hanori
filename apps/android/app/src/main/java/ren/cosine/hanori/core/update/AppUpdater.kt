package ren.cosine.hanori.core.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.TimeUnit

const val HANORI_ANDROID_TAG_PREFIX = "android-v"

data class ReleaseUpdateInfo(
    val tagName: String,
    val versionName: String,
    val title: String,
    val notes: String,
    val htmlUrl: String,
    val publishedAt: String?,
    val apkAssetName: String?,
    val apkDownloadUrl: String?,
    val apkSizeBytes: Long,
    val deltaPatchName: String? = null,
    val deltaPatchUrl: String? = null,
    val deltaPatchSizeBytes: Long = 0L,
    val hasUpdate: Boolean,
    val sourceLabel: String,
)

@Serializable
private data class GitHubReleaseDto(
    @SerialName("tag_name") val tagName: String = "",
    val name: String = "",
    val body: String = "",
    val draft: Boolean = false,
    val prerelease: Boolean = false,
    @SerialName("published_at") val publishedAt: String? = null,
    @SerialName("html_url") val htmlUrl: String = "",
    val assets: List<GitHubAssetDto> = emptyList(),
)

@Serializable
private data class GitHubAssetDto(
    val name: String = "",
    val size: Long = 0L,
    @SerialName("browser_download_url") val browserDownloadUrl: String = "",
)

@Serializable
private data class ServerLatestReleaseEnvelope(
    val ok: Boolean = false,
    val release: ServerReleaseDto? = null,
)

@Serializable
private data class ServerReleaseDto(
    val tagName: String = "",
    val versionName: String = "",
    val name: String = "",
    val body: String = "",
    val publishedAt: String? = null,
    val htmlUrl: String = "",
    val assets: List<ServerAssetDto> = emptyList(),
)

@Serializable
private data class ServerAssetDto(
    val name: String = "",
    val size: Long = 0L,
    val downloadUrl: String = "",
)

class AppUpdater(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .build(),
    private val githubApiBaseUrl: String = "https://api.github.com",
) {
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun checkLatestFromServer(
        serverBaseUrl: String,
        currentVersionName: String,
        installedApkSha8: String? = null,
        supportedAbis: List<String> = deviceAbis(),
    ): Result<ReleaseUpdateInfo?> = withContext(Dispatchers.IO) {
        runCatching {
            val base = serverBaseUrl.trim().trimEnd('/')
            if (base.isBlank()) throw IOException("未配置 Hanori 服务器地址")
            val request = Request.Builder()
                .url("$base/api/mobile/releases/latest")
                .header("Accept", "application/json")
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    throw IOException("服务器更新接口返回 HTTP ${response.code}")
                }
                val body = response.body?.string().orEmpty()
                val envelope = json.decodeFromString(ServerLatestReleaseEnvelope.serializer(), body)
                val release = envelope.release ?: return@use null
                buildUpdateInfo(
                    tagName = release.tagName,
                    title = release.name,
                    notes = release.body,
                    htmlUrl = release.htmlUrl,
                    publishedAt = release.publishedAt,
                    assets = release.assets.map { AssetCandidate(it.name, it.downloadUrl, it.size) },
                    currentVersionName = currentVersionName,
                    installedApkSha8 = installedApkSha8,
                    supportedAbis = supportedAbis,
                    sourceLabel = "Hanori Server",
                )
            }
        }
    }

    suspend fun checkLatestFromGitHub(
        repoSlug: String,
        currentVersionName: String,
        installedApkSha8: String? = null,
        supportedAbis: List<String> = deviceAbis(),
    ): Result<ReleaseUpdateInfo?> = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder()
                .url("${githubApiBaseUrl.trimEnd('/')}/repos/$repoSlug/releases?per_page=20")
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "Hanori-Android")
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    throw IOException("GitHub Releases 返回 HTTP ${response.code}")
                }
                val body = response.body?.string().orEmpty()
                val releases = json.decodeFromString<List<GitHubReleaseDto>>(body)
                val latest = releases.firstOrNull { dto ->
                    !dto.draft && !dto.prerelease && parseAndroidVersion(dto.tagName) != null
                } ?: return@use null

                buildUpdateInfo(
                    tagName = latest.tagName,
                    title = latest.name,
                    notes = latest.body,
                    htmlUrl = latest.htmlUrl,
                    publishedAt = latest.publishedAt,
                    assets = latest.assets.map { AssetCandidate(it.name, it.browserDownloadUrl, it.size) },
                    currentVersionName = currentVersionName,
                    installedApkSha8 = installedApkSha8,
                    supportedAbis = supportedAbis,
                    sourceLabel = "GitHub Releases",
                )
            }
        }
    }

    suspend fun downloadFileResumable(
        url: String,
        targetFile: File,
        expectedSizeBytes: Long = 0L,
        onProgress: (downloadedBytes: Long, totalBytes: Long) -> Unit = { _, _ -> },
    ): File = withContext(Dispatchers.IO) {
        targetFile.parentFile?.mkdirs()
        val partFile = File(targetFile.parentFile, "${targetFile.name}.part")
        var existingBytes = if (partFile.exists()) partFile.length() else 0L
        if (expectedSizeBytes > 0L && existingBytes > expectedSizeBytes) {
            partFile.delete()
            existingBytes = 0L
        }

        val reqBuilder = Request.Builder()
            .url(url)
            .header("User-Agent", "Hanori-Android")
        if (existingBytes > 0L) {
            reqBuilder.header("Range", "bytes=$existingBytes-")
        }

        client.newCall(reqBuilder.build()).execute().use { response ->
            if (!response.isSuccessful && response.code != 206) {
                throw IOException("下载失败（HTTP ${response.code}）")
            }
            val isPartial = response.code == 206 && existingBytes > 0L
            if (!isPartial && existingBytes > 0L) {
                partFile.delete()
                existingBytes = 0L
            }
            val body = response.body ?: throw IOException("下载响应体为空")
            val contentLength = body.contentLength()
            val totalBytes = when {
                contentLength > 0L -> existingBytes + contentLength
                expectedSizeBytes > 0L -> expectedSizeBytes
                else -> -1L
            }

            var downloaded = existingBytes
            onProgress(downloaded, totalBytes)

            RandomAccessFile(partFile, "rw").use { raf ->
                raf.seek(existingBytes)
                val buf = ByteArray(32 * 1024)
                body.byteStream().use { input ->
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val read = input.read(buf)
                        if (read < 0) break
                        if (read == 0) continue
                        raf.write(buf, 0, read)
                        downloaded += read
                        onProgress(downloaded, totalBytes)
                    }
                }
            }

            if (targetFile.exists()) targetFile.delete()
            if (!partFile.renameTo(targetFile)) {
                partFile.copyTo(targetFile, overwrite = true)
                partFile.delete()
            }
            targetFile
        }
    }

    private data class AssetCandidate(
        val name: String,
        val url: String,
        val size: Long,
    )

    private fun buildUpdateInfo(
        tagName: String,
        title: String,
        notes: String,
        htmlUrl: String,
        publishedAt: String?,
        assets: List<AssetCandidate>,
        currentVersionName: String,
        installedApkSha8: String?,
        supportedAbis: List<String>,
        sourceLabel: String,
    ): ReleaseUpdateInfo? {
        val versionName = parseAndroidVersion(tagName) ?: return null
        val selectedAbi = supportedAbis.firstOrNull { abi ->
            assets.any { it.name.endsWith(".apk") && it.name.contains(abi) }
        }
        val apkAsset = assets.firstOrNull { asset ->
            asset.name.endsWith(".apk") && (selectedAbi == null || asset.name.contains(selectedAbi))
        }
        val normalizedCurrent = currentVersionName.trim().removePrefix("v")
        val deltaAsset = assets.firstOrNull { asset ->
            if (!asset.name.endsWith(".ydp")) return@firstOrNull false
            if (selectedAbi != null && !asset.name.contains(selectedAbi)) return@firstOrNull false
            val matchesSha = !installedApkSha8.isNullOrBlank() && asset.name.contains("base-${installedApkSha8.lowercase()}")
            val matchesVer = asset.name.contains("from-v$normalizedCurrent") ||
                asset.name.contains("from-$HANORI_ANDROID_TAG_PREFIX$normalizedCurrent")
            matchesSha || matchesVer
        }

        return ReleaseUpdateInfo(
            tagName = tagName,
            versionName = versionName,
            title = title.ifBlank { tagName },
            notes = notes,
            htmlUrl = htmlUrl,
            publishedAt = publishedAt,
            apkAssetName = apkAsset?.name,
            apkDownloadUrl = apkAsset?.url,
            apkSizeBytes = apkAsset?.size ?: 0L,
            deltaPatchName = deltaAsset?.name,
            deltaPatchUrl = deltaAsset?.url,
            deltaPatchSizeBytes = deltaAsset?.size ?: 0L,
            hasUpdate = compareSemVer(versionName, currentVersionName) > 0,
            sourceLabel = sourceLabel,
        )
    }

    companion object {
        fun parseAndroidVersion(tagName: String): String? {
            val trimmed = tagName.trim()
            if (!trimmed.startsWith(HANORI_ANDROID_TAG_PREFIX)) return null
            val version = trimmed.removePrefix(HANORI_ANDROID_TAG_PREFIX)
            return if (Regex("^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$").matches(version)) version else null
        }

        fun compareSemVer(a: String, b: String): Int {
            val partsA = a.trim().removePrefix(HANORI_ANDROID_TAG_PREFIX).removePrefix("v")
                .substringBefore('-').split('.').map { it.toIntOrNull() ?: 0 }
            val partsB = b.trim().removePrefix(HANORI_ANDROID_TAG_PREFIX).removePrefix("v")
                .substringBefore('-').split('.').map { it.toIntOrNull() ?: 0 }
            val maxLen = maxOf(partsA.size, partsB.size, 3)
            for (i in 0 until maxLen) {
                val va = partsA.getOrElse(i) { 0 }
                val vb = partsB.getOrElse(i) { 0 }
                if (va != vb) return va.compareTo(vb)
            }
            return 0
        }

        fun deviceAbis(): List<String> = Build.SUPPORTED_ABIS?.toList().orEmpty().ifEmpty { listOf("arm64-v8a") }

        fun installApk(context: Context, apkFile: File): Result<Unit> = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
                val settingsIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}"),
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(settingsIntent)
                throw IllegalStateException("请先允许「花织 Hanori」安装未知应用后重试")
            }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(intent)
        }
    }
}
