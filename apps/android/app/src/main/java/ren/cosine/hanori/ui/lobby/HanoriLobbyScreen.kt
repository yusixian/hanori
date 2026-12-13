package ren.cosine.hanori.ui.lobby

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import ren.cosine.hanori.BuildConfig
import ren.cosine.hanori.R
import ren.cosine.hanori.core.data.HanoriLocalPrefs
import ren.cosine.hanori.core.data.HanoriPreferences
import ren.cosine.hanori.core.network.HanoriApiClient
import ren.cosine.hanori.core.network.MobileBootstrapDto
import ren.cosine.hanori.core.network.MobileBotWorkspaceDto
import ren.cosine.hanori.core.network.MobileOverviewDto
import ren.cosine.hanori.core.security.SecretStore
import ren.cosine.hanori.core.theme.HanoriTheme
import ren.cosine.hanori.core.theme.LocalHanoriColors
import ren.cosine.hanori.core.update.AppUpdateManager
import ren.cosine.hanori.core.update.AppUpdater
import ren.cosine.hanori.ui.sheets.DailySlipDialog
import ren.cosine.hanori.ui.sheets.HanoriModuleContent
import ren.cosine.hanori.ui.sheets.ShareIntentSheet
import java.io.File
import java.time.LocalDate
import java.util.Locale

private const val SESSION_SECRET_REF = "hanori_session_cookie"

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HanoriRootScreen(
    preferences: HanoriPreferences,
    secretStore: SecretStore,
    apiClient: HanoriApiClient,
    updateManager: AppUpdateManager,
    sharedText: String?,
    onDismissSharedText: () -> Unit,
) {
    val prefs by preferences.prefsFlow.collectAsState(initial = HanoriLocalPrefs())
    val updateUiState by updateManager.state.collectAsState()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current

    var sessionCookie by remember { mutableStateOf(secretStore.getSecret(SESSION_SECRET_REF)) }
    var bootstrap by remember { mutableStateOf<MobileBootstrapDto?>(null) }
    var overview by remember { mutableStateOf<MobileOverviewDto?>(null) }
    var workspace by remember { mutableStateOf<MobileBotWorkspaceDto?>(null) }
    var connectionStatus by remember { mutableStateOf<String?>(null) }
    var isSyncing by remember { mutableStateOf(false) }

    var affinityPoints by remember { mutableIntStateOf(720) }
    var showDailySlip by remember { mutableStateOf(false) }
    var replyMode by remember { mutableStateOf(ReplyMorphMode.BOT_PERSONA) }
    var voiceTranscript by remember { mutableStateOf("") }
    var speechText by remember {
        mutableStateOf("午安 Cosine，点「控制」连上你的 Dokploy Hanori，即可同步全部线上 Bot 与群聊。")
    }
    var activeSheetModule by remember { mutableStateOf<HanoriModule?>(null) }
    var activeFoldModule by remember { mutableStateOf(HanoriModule.TG) }

    val todayIso = remember { LocalDate.now().toString() }
    val dailyClaimed = prefs.dailySlipClaimedDate == todayIso

    val activeBot = remember(overview, prefs.selectedBotId) {
        val list = overview?.bots.orEmpty()
        list.firstOrNull { it.id == prefs.selectedBotId } ?: list.firstOrNull()
    }
    val botKey = activeBot?.id ?: "default"
    val customAvatarPath = prefs.customAvatarPaths[botKey]
    val avatarEngine = remember(prefs.avatarEngines, botKey) {
        AvatarEngineMode.entries.firstOrNull { it.name == prefs.avatarEngines[botKey] }
            ?: AvatarEngineMode.EXPRESSIONS
    }

    val refreshLiveData: (String, String?, String?) -> Unit = { url, cookie, preferredBotId ->
        if (url.isNotBlank()) {
            scope.launch {
                isSyncing = true
                apiClient.fetchBootstrap(url).onSuccess { dto ->
                    bootstrap = dto
                    connectionStatus = "已连接 · API v${dto.apiVersion} · ${dto.serverVersion.take(7)}"
                }.onFailure { err ->
                    connectionStatus = err.message ?: "连接失败"
                }

                if (!cookie.isNullOrBlank()) {
                    apiClient.fetchOverview(url, cookie).fold(
                        onSuccess = { ov ->
                            overview = ov
                            val targetBotId = preferredBotId?.takeIf { id -> ov.bots.any { it.id == id } }
                                ?: ov.bots.firstOrNull()?.id
                            if (targetBotId != null) {
                                preferences.setSelectedBotId(targetBotId)
                                apiClient.fetchBotWorkspace(url, cookie, targetBotId).onSuccess { ws ->
                                    workspace = ws
                                    val botName = ov.bots.firstOrNull { it.id == targetBotId }?.name ?: "花织"
                                    speechText = "已同步线上「$botName」：${ws.chats.size} 个群聊、${ws.memories.size} 条记忆、${ov.activeTimerCount} 个提醒。"
                                }
                            }
                            connectionStatus = "已登录 · ${ov.runningBotCount}/${ov.totalBotCount} Bot 在线"
                        },
                        onFailure = { err ->
                            connectionStatus = err.message ?: "会话拉取失败"
                        },
                    )
                }
                isSyncing = false
            }
        }
    }

    // Auto-sync on startup when URL & saved session exist
    LaunchedEffect(prefs.serverBaseUrl, sessionCookie) {
        if (prefs.serverBaseUrl.isNotBlank() && overview == null && !isSyncing) {
            refreshLiveData(prefs.serverBaseUrl, sessionCookie, prefs.selectedBotId)
        }
    }

    // Native Android Photo Picker for custom per-Bot illustration
    val avatarPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia(),
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val savedPath = withContext(Dispatchers.IO) {
                    runCatching {
                        val avatarsDir = File(context.filesDir, "avatars").apply { mkdirs() }
                        val dest = File(avatarsDir, "avatar_${botKey}_${System.currentTimeMillis()}.jpg")
                        context.contentResolver.openInputStream(uri)?.use { input ->
                            dest.outputStream().use { output -> input.copyTo(output) }
                        }
                        dest.absolutePath
                    }.getOrNull()
                }
                if (savedPath != null) {
                    preferences.setCustomAvatarPath(botKey, savedPath)
                    speechText = "已换上新立绘，点我试试看反应吧。"
                }
            }
        }
    }

    // Native Android Speech Recognizer for live voice dictation
    val speechRecognizerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val spoken = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
                ?.trim()
            if (!spoken.isNullOrBlank()) {
                voiceTranscript = spoken
                speechText = "听到啦：「$spoken」，确认一下我就帮你执行。"
            }
        }
    }

    val launchVoiceRecognizer: () -> Unit = {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.CHINA.toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_PROMPT, "对花织说出你的指令…")
        }
        runCatching { speechRecognizerLauncher.launch(intent) }.onFailure {
            speechText = "当前设备未启用系统语音识别，可直接打字下达指令。"
        }
    }

    HanoriTheme(darkTheme = prefs.darkTheme) {
        val ext = LocalHanoriColors.current
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background),
        ) {
            val isExpandedDualPane = maxWidth >= 680.dp
            val openModule: (HanoriModule) -> Unit = { module ->
                if (isExpandedDualPane) activeFoldModule = module else activeSheetModule = module
            }

            val connectOnly: (String) -> Unit = { rawUrl ->
                val clean = rawUrl.trim().trimEnd('/')
                scope.launch { preferences.setServerBaseUrl(clean) }
                refreshLiveData(clean, sessionCookie, prefs.selectedBotId)
            }

            val signInEmail: (String, String, String) -> Unit = { rawUrl, email, password ->
                val clean = rawUrl.trim().trimEnd('/')
                scope.launch {
                    isSyncing = true
                    preferences.setServerBaseUrl(clean)
                    connectionStatus = "正在登录 Hanori…"
                    apiClient.signInWithEmail(clean, email, password).fold(
                        onSuccess = { cookie ->
                            secretStore.putSecret(SESSION_SECRET_REF, cookie)
                            sessionCookie = cookie
                            refreshLiveData(clean, cookie, prefs.selectedBotId)
                        },
                        onFailure = { err ->
                            connectionStatus = err.message ?: "登录失败"
                            isSyncing = false
                        },
                    )
                }
            }

            val signInPairingCode: (String, String) -> Unit = { rawUrl, code ->
                val clean = rawUrl.trim().trimEnd('/')
                scope.launch {
                    isSyncing = true
                    preferences.setServerBaseUrl(clean)
                    connectionStatus = "正在校验 6 位配对码…"
                    apiClient.exchangePairingCode(clean, code, Build.MODEL ?: "Android").fold(
                        onSuccess = { cookie ->
                            secretStore.putSecret(SESSION_SECRET_REF, cookie)
                            sessionCookie = cookie
                            refreshLiveData(clean, cookie, prefs.selectedBotId)
                        },
                        onFailure = { err ->
                            connectionStatus = err.message ?: "配对失败"
                            isSyncing = false
                        },
                    )
                }
            }

            val signOut: () -> Unit = {
                secretStore.deleteSecret(SESSION_SECRET_REF)
                sessionCookie = null
                overview = null
                workspace = null
                connectionStatus = "已退出登录"
                speechText = "已清除本机设备凭证，随时可以重新配对连接。"
            }

            val switchBot: (String) -> Unit = { newBotId ->
                scope.launch {
                    preferences.setSelectedBotId(newBotId)
                    val cookie = sessionCookie
                    if (!cookie.isNullOrBlank() && prefs.serverBaseUrl.isNotBlank()) {
                        apiClient.fetchBotWorkspace(prefs.serverBaseUrl, cookie, newBotId).onSuccess { ws ->
                            workspace = ws
                            val name = overview?.bots?.firstOrNull { it.id == newBotId }?.name ?: "花织"
                            speechText = "已切换到「$name」频道。"
                        }
                    }
                }
            }

            val toggleBotPower: (String, Boolean) -> Unit = { targetBotId, start ->
                val cookie = sessionCookie
                if (!cookie.isNullOrBlank() && prefs.serverBaseUrl.isNotBlank()) {
                    scope.launch {
                        apiClient.toggleBotPower(prefs.serverBaseUrl, cookie, targetBotId, start).fold(
                            onSuccess = {
                                refreshLiveData(prefs.serverBaseUrl, cookie, targetBotId)
                                speechText = if (start) "Bot 已启动上线。" else "Bot 已切换为休眠。"
                            },
                            onFailure = { err ->
                                connectionStatus = err.message ?: "切换 Bot 状态失败"
                            },
                        )
                    }
                }
            }

            val sendTgMessage: (Long, String) -> Unit = { chatId, content ->
                val cookie = sessionCookie
                val botId = activeBot?.id
                if (cookie.isNullOrBlank() || botId.isNullOrBlank()) {
                    speechText = "请先在「控制」连接并登录你的线上 Hanori，即可真发群消息。"
                } else {
                    scope.launch {
                        apiClient.sendTgMessage(prefs.serverBaseUrl, cookie, botId, chatId, content).fold(
                            onSuccess = {
                                speechText = "已经通过线上 Hanori Server 发进群聊啦。"
                                if (!isExpandedDualPane) activeSheetModule = null
                            },
                            onFailure = { err ->
                                speechText = "发送未成功：${err.message ?: "请检查 Bot 是否运行中"}"
                            },
                        )
                    }
                }
            }

            val saveMemory: (String, String) -> Unit = { content, category ->
                val cookie = sessionCookie
                val botId = activeBot?.id
                if (cookie.isNullOrBlank() || botId.isNullOrBlank()) {
                    speechText = "请先在「控制」登录线上 Hanori，即可直接写入长期记忆。"
                } else {
                    scope.launch {
                        apiClient.createMemory(prefs.serverBaseUrl, cookie, botId, content, category).fold(
                            onSuccess = {
                                speechText = "已经记进线上长期记忆手账啦。"
                                refreshLiveData(prefs.serverBaseUrl, cookie, botId)
                                if (!isExpandedDualPane) activeSheetModule = null
                            },
                            onFailure = { err ->
                                speechText = "写入记忆失败：${err.message}"
                            },
                        )
                    }
                }
            }

            val adjustAffinity: (Long, Int) -> Unit = { telegramId, newScore ->
                val cookie = sessionCookie
                val botId = activeBot?.id
                if (!cookie.isNullOrBlank() && !botId.isNullOrBlank()) {
                    scope.launch {
                        apiClient.adjustAffinity(prefs.serverBaseUrl, cookie, botId, telegramId, newScore).onSuccess {
                            refreshLiveData(prefs.serverBaseUrl, cookie, botId)
                        }
                    }
                }
            }

            val cancelTimer: (String) -> Unit = { timerId ->
                val cookie = sessionCookie
                if (!cookie.isNullOrBlank() && prefs.serverBaseUrl.isNotBlank()) {
                    scope.launch {
                        apiClient.cancelTimer(prefs.serverBaseUrl, cookie, timerId).onSuccess {
                            refreshLiveData(prefs.serverBaseUrl, cookie, activeBot?.id)
                        }
                    }
                }
            }

            val activeBotName = activeBot?.name ?: "花织"
            val activeBotRunning = activeBot?.running ?: true
            val chatCount = workspace?.chats?.size ?: 0
            val whisperTitle = workspace?.chats?.firstOrNull()?.title ?: if (sessionCookie == null) "未登录线上 Hanori" else "暂无已绑定群聊"
            val whisperSub = if (workspace?.chats?.isNotEmpty() == true) {
                "共 ${workspace?.chats?.size} 个群聊 · 点击联动"
            } else if (sessionCookie == null) {
                "点「控制」连接你的 Dokploy 服务器"
            } else {
                "按右侧麦克风随时语音对话"
            }

            val renderModule: @Composable (HanoriModule) -> Unit = { module ->
                HanoriModuleContent(
                    module = module,
                    serverBaseUrl = prefs.serverBaseUrl,
                    isLoggedIn = !sessionCookie.isNullOrBlank(),
                    sessionCookie = sessionCookie,
                    bootstrap = bootstrap,
                    overview = overview,
                    workspace = workspace,
                    activeBot = activeBot,
                    connectionStatus = connectionStatus,
                    isSyncing = isSyncing,
                    replyMode = replyMode,
                    avatarEngine = avatarEngine,
                    customAvatarPath = customAvatarPath,
                    affinityPoints = affinityPoints,
                    voiceTranscript = voiceTranscript,
                    updateState = updateUiState,
                    onReplyModeChange = { replyMode = it },
                    onVoiceTranscriptChange = { voiceTranscript = it },
                    onStartVoiceInput = launchVoiceRecognizer,
                    onSendTgMessage = sendTgMessage,
                    onSaveMemory = saveMemory,
                    onAdjustAffinity = adjustAffinity,
                    onCancelTimer = cancelTimer,
                    onSwitchBot = switchBot,
                    onToggleBotPower = toggleBotPower,
                    onAvatarEngineChange = { mode ->
                        scope.launch { preferences.setAvatarEngine(botKey, mode.name) }
                    },
                    onPickCustomAvatar = {
                        avatarPickerLauncher.launch(
                            PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                        )
                    },
                    onResetCustomAvatar = {
                        scope.launch { preferences.setCustomAvatarPath(botKey, null) }
                    },
                    onOpenAvatarStudio = { openModule(HanoriModule.AVATAR) },
                    onConnectServer = connectOnly,
                    onSignInEmail = signInEmail,
                    onSignInPairingCode = signInPairingCode,
                    onSignOut = signOut,
                    onRefreshLive = { refreshLiveData(prefs.serverBaseUrl, sessionCookie, activeBot?.id) },
                    onCheckUpdate = {
                        updateManager.checkForUpdate(
                            serverBaseUrl = prefs.serverBaseUrl,
                            repoSlug = BuildConfig.REPO_SLUG,
                            currentVersionName = BuildConfig.VERSION_NAME,
                        )
                    },
                    onDownloadUpdate = { info -> updateManager.downloadUpdate(info) },
                    onInstallApk = { apk -> AppUpdater.installApk(context, apk) },
                )
            }

            if (isExpandedDualPane) {
                Row(modifier = Modifier.fillMaxSize()) {
                    Box(
                        modifier = Modifier
                            .weight(0.46f)
                            .fillMaxHeight(),
                    ) {
                        LobbyStage(
                            darkTheme = prefs.darkTheme,
                            botName = activeBotName,
                            botRunning = activeBotRunning,
                            dailyClaimed = dailyClaimed,
                            badgeCount = chatCount,
                            whisperTitle = whisperTitle,
                            whisperSub = whisperSub,
                            speechText = speechText,
                            customAvatarPath = customAvatarPath,
                            onToggleTheme = {
                                val next = !prefs.darkTheme
                                scope.launch { preferences.setDarkTheme(next) }
                            },
                            onOpenDailySlip = { showDailySlip = true },
                            onTapCharacter = { reactionLine ->
                                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                affinityPoints += 1
                                speechText = reactionLine
                            },
                            onSelectModule = openModule,
                        )
                    }
                    Box(
                        modifier = Modifier
                            .width(1.dp)
                            .fillMaxHeight()
                            .background(ext.hairline),
                    )
                    Surface(
                        modifier = Modifier
                            .weight(0.54f)
                            .fillMaxHeight(),
                        color = MaterialTheme.colorScheme.background,
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .statusBarsPadding()
                                .navigationBarsPadding()
                                .padding(horizontal = 24.dp, vertical = 16.dp),
                        ) {
                            renderModule(activeFoldModule)
                        }
                    }
                }
            } else {
                LobbyStage(
                    darkTheme = prefs.darkTheme,
                    botName = activeBotName,
                    botRunning = activeBotRunning,
                    dailyClaimed = dailyClaimed,
                    badgeCount = chatCount,
                    whisperTitle = whisperTitle,
                    whisperSub = whisperSub,
                    speechText = speechText,
                    customAvatarPath = customAvatarPath,
                    onToggleTheme = {
                        val next = !prefs.darkTheme
                        scope.launch { preferences.setDarkTheme(next) }
                    },
                    onOpenDailySlip = { showDailySlip = true },
                    onTapCharacter = { reactionLine ->
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        affinityPoints += 1
                        speechText = reactionLine
                    },
                    onSelectModule = openModule,
                )
            }

            if (showDailySlip) {
                DailySlipDialog(
                    claimed = dailyClaimed,
                    memoryCount = overview?.totalMemoryCount ?: 0,
                    botSummary = "${overview?.runningBotCount ?: 0}/${overview?.totalBotCount ?: 0}",
                    timerCount = overview?.activeTimerCount ?: 0,
                    onClaim = {
                        if (!dailyClaimed) {
                            scope.launch { preferences.setDailySlipClaimedDate(todayIso) }
                            affinityPoints += 5
                            speechText = "今日织签已收进手账，愿你今天写代码顺风顺水。"
                        }
                        showDailySlip = false
                    },
                    onDismiss = { showDailySlip = false },
                )
            }

            val currentSheet = activeSheetModule
            if (!isExpandedDualPane && currentSheet != null) {
                val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
                ModalBottomSheet(
                    onDismissRequest = { activeSheetModule = null },
                    sheetState = sheetState,
                    shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
                    containerColor = MaterialTheme.colorScheme.surface,
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .navigationBarsPadding()
                            .padding(horizontal = 20.dp, vertical = 8.dp),
                    ) {
                        renderModule(currentSheet)
                        Spacer(Modifier.height(16.dp))
                    }
                }
            }

            if (!sharedText.isNullOrBlank()) {
                val shareSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
                ModalBottomSheet(
                    onDismissRequest = onDismissSharedText,
                    sheetState = shareSheetState,
                    shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
                    containerColor = MaterialTheme.colorScheme.surface,
                ) {
                    ShareIntentSheet(
                        sharedText = sharedText,
                        onSaveToMemory = {
                            saveMemory(sharedText, "share_intent")
                            onDismissSharedText()
                        },
                        onDraftToTg = {
                            voiceTranscript = sharedText
                            onDismissSharedText()
                            openModule(HanoriModule.TG)
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun LobbyStage(
    darkTheme: Boolean,
    botName: String,
    botRunning: Boolean,
    dailyClaimed: Boolean,
    badgeCount: Int,
    whisperTitle: String,
    whisperSub: String,
    speechText: String,
    customAvatarPath: String?,
    onToggleTheme: () -> Unit,
    onOpenDailySlip: () -> Unit,
    onTapCharacter: (String) -> Unit,
    onSelectModule: (HanoriModule) -> Unit,
) {
    val ext = LocalHanoriColors.current
    val context = LocalContext.current
    var bounceTrigger by remember { mutableIntStateOf(0) }
    var isBouncing by remember { mutableStateOf(false) }

    LaunchedEffect(bounceTrigger) {
        if (bounceTrigger > 0) {
            isBouncing = true
            delay(220)
            isBouncing = false
        }
    }

    val scale by animateFloatAsState(
        targetValue = if (isBouncing) 1.035f else 1.0f,
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow, dampingRatio = Spring.DampingRatioMediumBouncy),
        label = "character_bounce",
    )

    val reactionLines = remember {
        listOf(
            "嘿嘿，被摸头了。今天在群里也会乖乖帮 Cosine 盯着消息的。",
            "樱花发卡要歪啦～点右边「日程」可以核对今天的提醒和 RSS。",
            "击掌收到！点右下角麦克风就能语音吩咐我。",
        )
    }

    Box(modifier = Modifier.fillMaxSize()) {
        val nightFilter = remember(darkTheme) {
            if (!darkTheme) null
            else ColorFilter.colorMatrix(ColorMatrix().apply { setToScale(0.72f, 0.70f, 0.78f, 1f) })
        }

        val customFile = remember(customAvatarPath) {
            customAvatarPath?.let { File(it) }?.takeIf { it.exists() }
        }
        val stageModifier = Modifier
            .fillMaxSize()
            .graphicsLayer(scaleX = scale, scaleY = scale)
            .clickable {
                bounceTrigger += 1
                onTapCharacter(reactionLines[bounceTrigger % reactionLines.size])
            }

        if (customFile != null) {
            AsyncImage(
                model = ImageRequest.Builder(context).data(customFile).crossfade(true).build(),
                contentDescription = "自定义看板娘立绘",
                contentScale = ContentScale.Crop,
                colorFilter = nightFilter,
                modifier = stageModifier,
            )
        } else {
            Image(
                painter = painterResource(id = R.drawable.hanori_sakura_v1),
                contentDescription = "花织看板娘立绘",
                contentScale = ContentScale.Crop,
                colorFilter = nightFilter,
                modifier = stageModifier,
            )
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(104.dp)
                .align(Alignment.TopCenter)
                .background(
                    Brush.verticalGradient(
                        listOf(
                            if (darkTheme) Color(0x8F17131F) else Color(0x88FFFAFC),
                            Color.Transparent,
                        ),
                    ),
                ),
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(156.dp)
                .align(Alignment.BottomCenter)
                .background(
                    Brush.verticalGradient(
                        listOf(
                            Color.Transparent,
                            if (darkTheme) Color(0xD917131F) else Color(0xC7FFF8FB),
                        ),
                    ),
                ),
        )

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    shape = CircleShape,
                    color = ext.glass,
                    border = BorderStroke(1.dp, ext.glassRim),
                    onClick = { onSelectModule(HanoriModule.CONTROL) },
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(if (botRunning) ext.ok else ext.warn),
                        )
                        Text(
                            text = botName,
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Surface(
                        shape = CircleShape,
                        color = ext.glass,
                        border = BorderStroke(1.dp, ext.glassRim),
                        onClick = onToggleTheme,
                    ) {
                        Box(
                            modifier = Modifier.size(36.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = if (darkTheme) Icons.Outlined.LightMode else Icons.Outlined.DarkMode,
                                contentDescription = "切换昼夜主题",
                                tint = ext.accentIcon,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }

                    Surface(
                        shape = CircleShape,
                        color = ext.glass,
                        border = BorderStroke(1.dp, ext.glassRim),
                        onClick = onOpenDailySlip,
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            if (!dailyClaimed) {
                                Box(
                                    modifier = Modifier
                                        .size(6.dp)
                                        .clip(CircleShape)
                                        .background(MaterialTheme.colorScheme.primary),
                                )
                            }
                            Text(
                                text = if (dailyClaimed) "已收" else "日笺",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                        }
                    }
                }
            }

            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp),
                shape = RoundedCornerShape(24.dp),
                color = ext.glassStrong,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.18f)),
            ) {
                Text(
                    text = speechText,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurface,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                )
            }
        }

        Column(
            modifier = Modifier
                .align(Alignment.CenterStart)
                .padding(start = 16.dp, top = 76.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            WingOrbButton(Icons.Outlined.AutoAwesome, "画图") { onSelectModule(HanoriModule.DRAW) }
            WingOrbButton(Icons.Outlined.Book, "记忆") { onSelectModule(HanoriModule.MEMORY) }
            WingOrbButton(Icons.Outlined.Tune, "控制") { onSelectModule(HanoriModule.CONTROL) }
        }

        Column(
            modifier = Modifier
                .align(Alignment.CenterEnd)
                .padding(end = 16.dp, top = 76.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            WingOrbButton(Icons.Outlined.ChatBubbleOutline, "群聊", badgeCount) { onSelectModule(HanoriModule.TG) }
            WingOrbButton(Icons.Outlined.FavoriteBorder, "羁绊") { onSelectModule(HanoriModule.BOND) }
            WingOrbButton(Icons.Outlined.Schedule, "日程") { onSelectModule(HanoriModule.SCHEDULE) }
        }

        Row(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Surface(
                modifier = Modifier
                    .weight(1f)
                    .height(52.dp),
                shape = CircleShape,
                color = ext.glassStrong,
                border = BorderStroke(1.dp, ext.glassRim),
                onClick = { onSelectModule(HanoriModule.TG) },
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(if (badgeCount > 0) ext.telegram else ext.ok),
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = whisperTitle,
                            style = MaterialTheme.typography.labelLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(
                            text = whisperSub,
                            style = MaterialTheme.typography.bodyMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }

            Surface(
                modifier = Modifier.size(52.dp),
                shape = CircleShape,
                color = MaterialTheme.colorScheme.primary,
                onClick = { onSelectModule(HanoriModule.VOICE) },
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.Outlined.Mic,
                        contentDescription = "语音对话",
                        tint = MaterialTheme.colorScheme.onPrimary,
                        modifier = Modifier.size(22.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun WingOrbButton(
    icon: ImageVector,
    label: String,
    badgeCount: Int = 0,
    onClick: () -> Unit,
) {
    val ext = LocalHanoriColors.current
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box {
            Surface(
                modifier = Modifier.size(52.dp),
                shape = CircleShape,
                color = ext.glass,
                border = BorderStroke(1.dp, ext.glassRim),
                onClick = onClick,
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = icon,
                        contentDescription = label,
                        tint = ext.accentIcon,
                        modifier = Modifier.size(22.dp),
                    )
                }
            }
            if (badgeCount > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 2.dp, y = (-2).dp)
                        .size(20.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.primary)
                        .border(2.dp, MaterialTheme.colorScheme.surface, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = badgeCount.coerceAtMost(99).toString(),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onPrimary,
                    )
                }
            }
        }
        Surface(
            shape = CircleShape,
            color = ext.glass,
            border = BorderStroke(0.5.dp, ext.hairline),
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }
    }
}
