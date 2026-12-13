package ren.cosine.hanori.core.update

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File

enum class UpdateStatusKind {
    NEUTRAL,
    NEW_VERSION,
    UP_TO_DATE,
    ERROR,
}

sealed interface ApkDownloadState {
    data object Idle : ApkDownloadState
    data class Downloading(
        val tagName: String,
        val downloadedBytes: Long,
        val totalBytes: Long,
        val isDelta: Boolean,
    ) : ApkDownloadState {
        val fraction: Float
            get() = if (totalBytes > 0L) (downloadedBytes.toFloat() / totalBytes.toFloat()).coerceIn(0f, 1f) else 0f
    }

    data class Patching(val tagName: String, val fraction: Float) : ApkDownloadState
    data class Ready(val tagName: String, val apkFile: File) : ApkDownloadState
    data class Failed(val tagName: String, val message: String) : ApkDownloadState
}

data class AppUpdateUiState(
    val checking: Boolean = false,
    val releaseInfo: ReleaseUpdateInfo? = null,
    val statusMessage: String? = null,
    val statusKind: UpdateStatusKind = UpdateStatusKind.NEUTRAL,
    val downloadState: ApkDownloadState = ApkDownloadState.Idle,
)

/**
 * Process-scoped update manager ported from Yorozuya:
 * survives navigation/sheet dismissal and prefers .ydp delta patches with automatic full-APK fallback.
 */
class AppUpdateManager(
    private val updatesDir: File,
    private val updater: AppUpdater = AppUpdater(),
    private val installedApkFile: File? = null,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var checkJob: Job? = null
    private var downloadJob: Job? = null

    private val _state = MutableStateFlow(AppUpdateUiState())
    val state: StateFlow<AppUpdateUiState> = _state.asStateFlow()

    init {
        updatesDir.mkdirs()
    }

    fun checkForUpdate(
        serverBaseUrl: String,
        repoSlug: String,
        currentVersionName: String,
    ) {
        if (_state.value.checking) return
        checkJob?.cancel()
        checkJob = scope.launch {
            _state.update {
                it.copy(checking = true, statusMessage = "正在检查更新…", statusKind = UpdateStatusKind.NEUTRAL)
            }
            val sha8 = installedApkFile?.takeIf { it.exists() }?.let {
                runCatching { ApkDeltaPatcher.sha256Hex(it).take(8) }.getOrNull()
            }
            val serverResult = if (serverBaseUrl.isNotBlank()) {
                updater.checkLatestFromServer(serverBaseUrl, currentVersionName, sha8)
            } else {
                Result.failure(IllegalStateException("no_server"))
            }
            val finalResult = serverResult.recoverCatching {
                updater.checkLatestFromGitHub(repoSlug, currentVersionName, sha8).getOrThrow()
            }
            finalResult.fold(
                onSuccess = { info ->
                    when {
                        info == null -> _state.update {
                            it.copy(
                                checking = false,
                                releaseInfo = null,
                                statusMessage = "暂无已发布的 Android 正式版（当前 $currentVersionName）",
                                statusKind = UpdateStatusKind.UP_TO_DATE,
                            )
                        }

                        info.hasUpdate -> _state.update {
                            it.copy(
                                checking = false,
                                releaseInfo = info,
                                statusMessage = "发现新版本 ${info.tagName}（来源：${info.sourceLabel}）",
                                statusKind = UpdateStatusKind.NEW_VERSION,
                            )
                        }

                        else -> _state.update {
                            it.copy(
                                checking = false,
                                releaseInfo = info,
                                statusMessage = "已是最新版本（${info.tagName}）",
                                statusKind = UpdateStatusKind.UP_TO_DATE,
                            )
                        }
                    }
                },
                onFailure = { error ->
                    _state.update {
                        it.copy(
                            checking = false,
                            statusMessage = "检查更新失败：${error.message ?: "网络异常"}",
                            statusKind = UpdateStatusKind.ERROR,
                        )
                    }
                },
            )
        }
    }

    fun downloadUpdate(info: ReleaseUpdateInfo) {
        downloadJob?.cancel()
        downloadJob = scope.launch {
            val targetApk = File(updatesDir, info.apkAssetName ?: "hanori-${info.tagName}.apk")
            if (targetApk.exists() && targetApk.length() > 0L && info.apkSizeBytes > 0L && targetApk.length() == info.apkSizeBytes) {
                _state.update { it.copy(downloadState = ApkDownloadState.Ready(info.tagName, targetApk)) }
                return@launch
            }

            try {
                val baseApk = installedApkFile?.takeIf { it.exists() && it.isFile }
                val deltaUrl = info.deltaPatchUrl
                if (baseApk != null && !deltaUrl.isNullOrBlank()) {
                    val patchFile = File(updatesDir, info.deltaPatchName ?: "${info.tagName}.ydp")
                    val deltaResult = runCatching {
                        updater.downloadFileResumable(deltaUrl, patchFile, info.deltaPatchSizeBytes) { done, total ->
                            _state.update {
                                it.copy(downloadState = ApkDownloadState.Downloading(info.tagName, done, total, isDelta = true))
                            }
                        }
                        _state.update { it.copy(downloadState = ApkDownloadState.Patching(info.tagName, 0f)) }
                        ApkDeltaPatcher.applyPatch(baseApk, patchFile, targetApk) { fraction ->
                            _state.update { it.copy(downloadState = ApkDownloadState.Patching(info.tagName, fraction)) }
                        }
                        patchFile.delete()
                        targetApk
                    }
                    if (deltaResult.isSuccess) {
                        _state.update { it.copy(downloadState = ApkDownloadState.Ready(info.tagName, targetApk)) }
                        return@launch
                    }
                }

                val apkUrl = info.apkDownloadUrl ?: throw IllegalStateException("该版本缺少当前架构 APK")
                updater.downloadFileResumable(apkUrl, targetApk, info.apkSizeBytes) { done, total ->
                    _state.update {
                        it.copy(downloadState = ApkDownloadState.Downloading(info.tagName, done, total, isDelta = false))
                    }
                }
                _state.update { it.copy(downloadState = ApkDownloadState.Ready(info.tagName, targetApk)) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update {
                    it.copy(downloadState = ApkDownloadState.Failed(info.tagName, e.message ?: "下载失败"))
                }
            }
        }
    }
}
