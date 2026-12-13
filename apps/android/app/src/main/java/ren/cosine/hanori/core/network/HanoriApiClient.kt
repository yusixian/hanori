package ren.cosine.hanori.core.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

@Serializable
data class MobileCapabilitiesDto(
    val bots: Boolean = true,
    val tgSynergy: Boolean = true,
    val affinity: Boolean = true,
    val memory: Boolean = true,
    val imageGen: Boolean = true,
    val asr: Boolean = true,
    val timers: Boolean = true,
    val rss: Boolean = true,
    val pairing: Boolean = false,
)

@Serializable
data class MobileBootstrapDto(
    val ok: Boolean = false,
    val apiVersion: Int = 1,
    val serverVersion: String = "",
    val minAndroidVersionCode: Int = 1,
    val androidTagPrefix: String = "android-v",
    val capabilities: MobileCapabilitiesDto = MobileCapabilitiesDto(),
)

@Serializable
data class MobileBotSummaryDto(
    val id: String,
    val name: String,
    val running: Boolean,
    val model: String? = null,
)

@Serializable
data class MobileTimerSummaryDto(
    val id: String,
    val botId: String,
    val chatId: Long,
    val label: String,
    val type: String = "ai",
    val firesAt: String = "",
)

@Serializable
data class MobileOverviewDto(
    val ok: Boolean = false,
    val serverVersion: String = "",
    val bots: List<MobileBotSummaryDto> = emptyList(),
    val runningBotCount: Int = 0,
    val totalBotCount: Int = 0,
    val activeTimerCount: Int = 0,
    val activeTimers: List<MobileTimerSummaryDto> = emptyList(),
    val totalMemoryCount: Int = 0,
    val totalAffinityCount: Int = 0,
    val totalRssCount: Int = 0,
)

@Serializable
data class MobileTgChatDto(
    val chatId: Long,
    val title: String,
    val type: String = "group",
    val username: String? = null,
    val lastObservedAt: String = "",
)

@Serializable
data class MobileMemoryDto(
    val id: Int,
    val content: String,
    val category: String? = null,
    val kind: String? = null,
    val createdAt: String = "",
)

@Serializable
data class MobileAffinityDto(
    val telegramId: Long,
    val displayName: String,
    val score: Int,
    val transientState: String = "normal",
    val sulkingReason: String? = null,
    val updatedAt: String = "",
)

@Serializable
data class MobileGenerationDto(
    val id: String,
    val prompt: String,
    val provider: String,
    val state: String,
    val imagePath: String? = null,
    val createdAt: String = "",
)

@Serializable
data class MobileRssCollectionDto(
    val id: Int,
    val name: String,
    val isActive: Boolean = true,
    val digestHour: Int = 9,
    val digestMinute: Int = 0,
    val lastDigestAt: String? = null,
)

@Serializable
data class MobileBotWorkspaceDto(
    val ok: Boolean = false,
    val botId: String = "",
    val chats: List<MobileTgChatDto> = emptyList(),
    val memories: List<MobileMemoryDto> = emptyList(),
    val affinities: List<MobileAffinityDto> = emptyList(),
    val generations: List<MobileGenerationDto> = emptyList(),
    val rssCollections: List<MobileRssCollectionDto> = emptyList(),
    val timers: List<MobileTimerSummaryDto> = emptyList(),
)

@Serializable
private data class EmailSignInPayload(
    val email: String,
    val password: String,
)

@Serializable
private data class PairingExchangePayload(
    val code: String,
    val deviceName: String,
)

@Serializable
private data class PairingExchangeResponseDto(
    val ok: Boolean = false,
    val sessionCookie: String = "",
)

@Serializable
private data class CreateMemoryPayload(
    val content: String,
    val category: String = "mobile",
)

@Serializable
private data class SendTgMessagePayload(
    val chatId: Long,
    val content: String,
)

@Serializable
private data class PatchAffinityPayload(
    val score: Int,
    val reason: String = "Android 移动端微调",
    val operatorNote: String = "Android 移动端微调",
)

class HanoriApiClient(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build(),
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun fetchBootstrap(serverBaseUrl: String): Result<MobileBootstrapDto> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val request = Request.Builder()
                .url("$base/api/mobile/bootstrap")
                .header("Accept", "application/json")
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("连接失败（HTTP ${response.code}）")
                json.decodeFromString(MobileBootstrapDto.serializer(), response.body?.string().orEmpty())
            }
        }
    }

    suspend fun signInWithEmail(
        serverBaseUrl: String,
        email: String,
        password: String,
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val payload = json.encodeToString(EmailSignInPayload(email.trim(), password))
            val request = Request.Builder()
                .url("$base/api/auth/sign-in/email")
                .header("Accept", "application/json")
                .header("Origin", base)
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("登录失败（HTTP ${response.code}）")
                val cookies = response.headers("Set-Cookie")
                    .mapNotNull { header -> header.substringBefore(';').trim().takeIf { it.contains('=') } }
                if (cookies.isEmpty()) throw IOException("登录成功但未收到会话 Cookie")
                cookies.joinToString("; ")
            }
        }
    }

    suspend fun exchangePairingCode(
        serverBaseUrl: String,
        code: String,
        deviceName: String,
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val payload = json.encodeToString(PairingExchangePayload(code.trim(), deviceName))
            val request = Request.Builder()
                .url("$base/api/mobile/pairing-codes/exchange")
                .header("Accept", "application/json")
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("配对失败（HTTP ${response.code}）")
                val dto = json.decodeFromString(
                    PairingExchangeResponseDto.serializer(),
                    response.body?.string().orEmpty(),
                )
                dto.sessionCookie.ifBlank {
                    response.headers("Set-Cookie")
                        .mapNotNull { it.substringBefore(';').trim().takeIf { c -> c.contains('=') } }
                        .joinToString("; ")
                }.ifBlank { throw IOException("未返回有效设备会话") }
            }
        }
    }

    suspend fun fetchOverview(serverBaseUrl: String, sessionCookie: String): Result<MobileOverviewDto> =
        withContext(Dispatchers.IO) {
            runCatching {
                val base = normalizeBaseUrl(serverBaseUrl)
                val request = authedRequest("$base/api/mobile/overview", sessionCookie).build()
                client.newCall(request).execute().use { response ->
                    if (response.code == 401 || response.code == 403) throw IOException("会话已失效，请重新登录")
                    if (!response.isSuccessful) throw IOException("拉取概览失败（HTTP ${response.code}）")
                    json.decodeFromString(MobileOverviewDto.serializer(), response.body?.string().orEmpty())
                }
            }
        }

    suspend fun fetchBotWorkspace(
        serverBaseUrl: String,
        sessionCookie: String,
        botId: String,
    ): Result<MobileBotWorkspaceDto> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val request = authedRequest("$base/api/mobile/bots/$botId/workspace", sessionCookie).build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("拉取 Bot 数据失败（HTTP ${response.code}）")
                json.decodeFromString(MobileBotWorkspaceDto.serializer(), response.body?.string().orEmpty())
            }
        }
    }

    suspend fun toggleBotPower(
        serverBaseUrl: String,
        sessionCookie: String,
        botId: String,
        start: Boolean,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val action = if (start) "start" else "stop"
            val request = authedRequest("$base/api/bots/$botId/$action", sessionCookie)
                .post("{}".toRequestBody(jsonMediaType))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("操作失败（HTTP ${response.code}）")
            }
        }
    }

    suspend fun sendTgMessage(
        serverBaseUrl: String,
        sessionCookie: String,
        botId: String,
        chatId: Long,
        content: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val payload = json.encodeToString(SendTgMessagePayload(chatId, content))
            val request = authedRequest("$base/api/mobile/bots/$botId/tg/send", sessionCookie)
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("发送群消息失败（HTTP ${response.code}）")
            }
        }
    }

    suspend fun createMemory(
        serverBaseUrl: String,
        sessionCookie: String,
        botId: String,
        content: String,
        category: String = "mobile",
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val payload = json.encodeToString(CreateMemoryPayload(content, category))
            val request = authedRequest("$base/api/mobile/bots/$botId/memories", sessionCookie)
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("写入记忆失败（HTTP ${response.code}）")
            }
        }
    }

    suspend fun adjustAffinity(
        serverBaseUrl: String,
        sessionCookie: String,
        botId: String,
        telegramId: Long,
        newScore: Int,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val clamped = newScore.coerceIn(-100, 100)
            val payload = json.encodeToString(PatchAffinityPayload(score = clamped))
            val request = authedRequest("$base/api/bots/$botId/affinities/$telegramId", sessionCookie)
                .patch(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("调整好感失败（HTTP ${response.code}）")
            }
        }
    }

    suspend fun cancelTimer(
        serverBaseUrl: String,
        sessionCookie: String,
        timerId: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeBaseUrl(serverBaseUrl)
            val request = authedRequest("$base/api/timers/$timerId", sessionCookie)
                .delete()
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("取消定时任务失败（HTTP ${response.code}）")
            }
        }
    }

    private fun authedRequest(url: String, sessionCookie: String): Request.Builder {
        val origin = runCatching {
            val uri = java.net.URI(url)
            val portPart = if (uri.port != -1) ":${uri.port}" else ""
            "${uri.scheme}://${uri.host}$portPart"
        }.getOrNull()
        return Request.Builder()
            .url(url)
            .header("Accept", "application/json")
            .header("Cookie", sessionCookie)
            .apply { if (origin != null) header("Origin", origin) }
    }

    companion object {
        fun normalizeBaseUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isBlank()) throw IOException("请输入 Hanori 服务器地址")
            if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) {
                return "https://$trimmed"
            }
            return trimmed
        }
    }
}
