package ren.cosine.hanori.ui.sheets

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import coil.compose.AsyncImage
import coil.request.ImageRequest
import ren.cosine.hanori.BuildConfig
import ren.cosine.hanori.core.network.MobileBootstrapDto
import ren.cosine.hanori.core.network.MobileBotSummaryDto
import ren.cosine.hanori.core.network.MobileBotWorkspaceDto
import ren.cosine.hanori.core.network.MobileOverviewDto
import ren.cosine.hanori.core.theme.LocalHanoriColors
import ren.cosine.hanori.core.update.ApkDownloadState
import ren.cosine.hanori.core.update.AppUpdateUiState
import ren.cosine.hanori.core.update.ReleaseUpdateInfo
import ren.cosine.hanori.ui.lobby.AvatarEngineMode
import ren.cosine.hanori.ui.lobby.HanoriModule
import ren.cosine.hanori.ui.lobby.ReplyMorphMode
import java.io.File
import java.time.LocalDate

@Composable
fun DailySlipDialog(
    claimed: Boolean,
    memoryCount: Int,
    botSummary: String,
    timerCount: Int,
    onClaim: () -> Unit,
    onDismiss: () -> Unit,
) {
    val ext = LocalHanoriColors.current
    val today = remember { LocalDate.now().toString() }
    Dialog(onDismissRequest = onDismiss) {
        Surface(
            shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, ext.hairline),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "$today · 花织陪伴",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        text = "上吉 · 花织日笺",
                        style = MaterialTheme.typography.headlineSmall,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Text(
                        text = "慢火织好每段对话，今天灵感会自然上门。",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                HorizontalDivider(color = ext.hairline)

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly,
                ) {
                    MetricItem(memoryCount.toString(), "长期记忆")
                    MetricItem(botSummary, "Bot 在线")
                    MetricItem(timerCount.toString(), "活跃提醒")
                }

                Button(
                    onClick = onClaim,
                    shape = CircleShape,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(44.dp),
                ) {
                    Text(if (claimed) "今天已收进手账" else "收进手账")
                }
            }
        }
    }
}

@Composable
private fun MetricItem(value: String, label: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
            text = value,
            style = MaterialTheme.typography.titleLarge,
            color = MaterialTheme.colorScheme.primary,
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
fun HanoriModuleContent(
    module: HanoriModule,
    serverBaseUrl: String,
    isLoggedIn: Boolean,
    sessionCookie: String?,
    bootstrap: MobileBootstrapDto?,
    overview: MobileOverviewDto?,
    workspace: MobileBotWorkspaceDto?,
    activeBot: MobileBotSummaryDto?,
    connectionStatus: String?,
    isSyncing: Boolean,
    replyMode: ReplyMorphMode,
    avatarEngine: AvatarEngineMode,
    customAvatarPath: String?,
    affinityPoints: Int,
    voiceTranscript: String,
    updateState: AppUpdateUiState,
    onReplyModeChange: (ReplyMorphMode) -> Unit,
    onVoiceTranscriptChange: (String) -> Unit,
    onStartVoiceInput: () -> Unit,
    onSendTgMessage: (Long, String) -> Unit,
    onSaveMemory: (String, String) -> Unit,
    onAdjustAffinity: (Long, Int) -> Unit,
    onCancelTimer: (String) -> Unit,
    onSwitchBot: (String) -> Unit,
    onToggleBotPower: (String, Boolean) -> Unit,
    onAvatarEngineChange: (AvatarEngineMode) -> Unit,
    onPickCustomAvatar: () -> Unit,
    onResetCustomAvatar: () -> Unit,
    onOpenAvatarStudio: () -> Unit,
    onConnectServer: (String) -> Unit,
    onSignInEmail: (String, String, String) -> Unit,
    onSignInPairingCode: (String, String) -> Unit,
    onSignOut: () -> Unit,
    onRefreshLive: () -> Unit,
    onCheckUpdate: () -> Unit,
    onDownloadUpdate: (ReleaseUpdateInfo) -> Unit,
    onInstallApk: (File) -> Unit,
) {
    val ext = LocalHanoriColors.current
    val context = LocalContext.current

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        when (module) {
            HanoriModule.TG -> {
                val chats = workspace?.chats.orEmpty()
                var selectedChatIndex by remember(chats) { mutableIntStateOf(0) }
                var draftText by remember(voiceTranscript) { mutableStateOf(voiceTranscript) }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("群聊联动", style = MaterialTheme.typography.titleLarge)
                    IconButton(onClick = onRefreshLive) {
                        Icon(Icons.Outlined.Refresh, contentDescription = "刷新")
                    }
                }

                if (!isLoggedIn) {
                    EmptyNoticeCard("尚未登录线上 Hanori", "请先在「控制」输入你的 Dokploy 服务器地址并登录。")
                } else if (chats.isEmpty()) {
                    EmptyNoticeCard("暂无已记录的群聊", "当 Bot 在 Telegram 群里收到消息后，会自动出现在这里。")
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        chats.take(4).forEachIndexed { idx, chat ->
                            FilterChip(
                                selected = selectedChatIndex == idx,
                                onClick = { selectedChatIndex = idx },
                                shape = CircleShape,
                                label = { Text(chat.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            )
                        }
                    }

                    val targetChat = chats.getOrNull(selectedChatIndex) ?: chats.first()
                    SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                        ReplyMorphMode.entries.forEachIndexed { index, item ->
                            SegmentedButton(
                                selected = replyMode == item,
                                onClick = { onReplyModeChange(item) },
                                shape = SegmentedButtonDefaults.itemShape(index, ReplyMorphMode.entries.size),
                            ) {
                                Text(item.label, style = MaterialTheme.typography.labelMedium)
                            }
                        }
                    }

                    OutlinedTextField(
                        value = draftText,
                        onValueChange = { draftText = it },
                        label = { Text("发送至「${targetChat.title}」") },
                        placeholder = { Text("输入回复内容，或先通过语音口述…") },
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth(),
                        minLines = 2,
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        FilledTonalButton(
                            onClick = onStartVoiceInput,
                            shape = CircleShape,
                            modifier = Modifier.height(44.dp),
                        ) {
                            Icon(Icons.Outlined.Mic, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("口述")
                        }
                        Button(
                            onClick = {
                                val text = draftText.trim()
                                if (text.isNotEmpty()) {
                                    if (replyMode == ReplyMorphMode.MEMORY_ONLY) {
                                        onSaveMemory("[${targetChat.title}] $text", "tg_note")
                                    } else {
                                        onSendTgMessage(targetChat.chatId, text)
                                    }
                                    draftText = ""
                                }
                            },
                            enabled = draftText.isNotBlank(),
                            shape = CircleShape,
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp),
                        ) {
                            Text(if (replyMode == ReplyMorphMode.MEMORY_ONLY) "静默记入记忆" else "确认发送到群")
                        }
                    }
                }
            }

            HanoriModule.VOICE -> {
                val chats = workspace?.chats.orEmpty()
                Text("语音指令 · 行动确认", style = MaterialTheme.typography.titleLarge)

                FilledTonalButton(
                    onClick = onStartVoiceInput,
                    shape = CircleShape,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                ) {
                    Icon(Icons.Outlined.Mic, contentDescription = null, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("点击开始语音口述（中文 / 日语）")
                }

                OutlinedTextField(
                    value = voiceTranscript,
                    onValueChange = onVoiceTranscriptChange,
                    label = { Text("识别字幕（可微调）") },
                    placeholder = { Text("例如：今晚九点一起看新番～") },
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 2,
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    FilledTonalButton(
                        onClick = {
                            if (voiceTranscript.isNotBlank()) {
                                onSaveMemory(voiceTranscript.trim(), "voice_memo")
                                onVoiceTranscriptChange("")
                            }
                        },
                        enabled = voiceTranscript.isNotBlank(),
                        shape = CircleShape,
                        modifier = Modifier
                            .weight(1f)
                            .height(44.dp),
                    ) {
                        Text("存进记忆")
                    }
                    Button(
                        onClick = {
                            val firstChat = chats.firstOrNull()
                            if (firstChat != null && voiceTranscript.isNotBlank()) {
                                onSendTgMessage(firstChat.chatId, voiceTranscript.trim())
                                onVoiceTranscriptChange("")
                            }
                        },
                        enabled = voiceTranscript.isNotBlank() && chats.isNotEmpty(),
                        shape = CircleShape,
                        modifier = Modifier
                            .weight(1f)
                            .height(44.dp),
                    ) {
                        val dest = chats.firstOrNull()?.title?.take(6) ?: "群聊"
                        Text("发往 $dest")
                    }
                }
            }

            HanoriModule.DRAW -> {
                val generations = workspace?.generations.orEmpty()
                Text("画图 · 创作库", style = MaterialTheme.typography.titleLarge)
                if (!isLoggedIn) {
                    EmptyNoticeCard("尚未登录线上 Hanori", "登录后可实时查看你的 PixAI / OpenAI / Gemini 创作库。")
                } else if (generations.isEmpty()) {
                    EmptyNoticeCard("创作库暂无作品", "在 Telegram 里用 /draw 或 /imagegen 生成的作品会自动同步到这里。")
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        generations.take(6).forEach { gen ->
                            Surface(
                                shape = RoundedCornerShape(16.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column {
                                    if (!gen.imagePath.isNullOrBlank() && serverBaseUrl.isNotBlank()) {
                                        val imgUrl = "${serverBaseUrl.trimEnd('/')}${gen.imagePath}"
                                        val reqBuilder = ImageRequest.Builder(context).data(imgUrl).crossfade(true)
                                        if (!sessionCookie.isNullOrBlank()) {
                                            reqBuilder.addHeader("Cookie", sessionCookie)
                                        }
                                        AsyncImage(
                                            model = reqBuilder.build(),
                                            contentDescription = gen.prompt,
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .height(168.dp),
                                        )
                                    }
                                    Column(
                                        modifier = Modifier.padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        Text(
                                            text = gen.prompt,
                                            style = MaterialTheme.typography.bodyLarge,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            text = "${gen.provider} · ${gen.state}",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            HanoriModule.MEMORY -> {
                var newMemo by remember { mutableStateOf("") }
                val memories = workspace?.memories.orEmpty()
                Text("记忆 · 长期档案", style = MaterialTheme.typography.titleLarge)

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = newMemo,
                        onValueChange = { newMemo = it },
                        placeholder = { Text("随手记一条事实给花织…") },
                        shape = CircleShape,
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    Button(
                        onClick = {
                            if (newMemo.isNotBlank()) {
                                onSaveMemory(newMemo.trim(), "mobile")
                                newMemo = ""
                            }
                        },
                        enabled = newMemo.isNotBlank() && isLoggedIn,
                        shape = CircleShape,
                        modifier = Modifier.height(44.dp),
                    ) {
                        Text("写入")
                    }
                }

                if (memories.isEmpty()) {
                    EmptyNoticeCard(
                        if (isLoggedIn) "暂无长期记忆" else "尚未登录线上 Hanori",
                        if (isLoggedIn) "可以在上方随手记一条，或等待夜间记忆整合。" else "登录后将直接展示你的线上记忆库。",
                    )
                } else {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            memories.take(10).forEachIndexed { idx, item ->
                                if (idx > 0) HorizontalDivider(color = ext.hairline)
                                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(item.content, style = MaterialTheme.typography.bodyLarge)
                                    Text(
                                        text = item.category ?: item.kind ?: "记忆",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            HanoriModule.BOND -> {
                val affinities = workspace?.affinities.orEmpty()
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("羁绊 · Lv.7 ($affinityPoints)", style = MaterialTheme.typography.titleLarge)
                    TextButton(onClick = onOpenAvatarStudio) { Text("角色工坊 ›") }
                }

                if (affinities.isEmpty()) {
                    EmptyNoticeCard(
                        if (isLoggedIn) "暂无群友好感记录" else "尚未登录线上 Hanori",
                        if (isLoggedIn) "在群聊中开启好感度反思后，档案会自动同步到这里。" else "登录后可查看并微调 #49 群友好感档案。",
                    )
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        affinities.take(8).forEach { person ->
                            Surface(
                                shape = RoundedCornerShape(16.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(
                                    modifier = Modifier.padding(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Column {
                                            Text(
                                                text = "${person.displayName} · ${person.score} 分",
                                                style = MaterialTheme.typography.bodyLarge,
                                            )
                                            if (person.transientState == "sulking") {
                                                Text(
                                                    text = "闹别扭中：${person.sulkingReason ?: "轻微气鼓鼓"}",
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    color = MaterialTheme.colorScheme.primary,
                                                )
                                            }
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            OutlinedButton(
                                                onClick = { onAdjustAffinity(person.telegramId, person.score - 5) },
                                                shape = CircleShape,
                                            ) { Text("−5") }
                                            FilledTonalButton(
                                                onClick = { onAdjustAffinity(person.telegramId, person.score + 5) },
                                                shape = CircleShape,
                                            ) { Text("+5") }
                                        }
                                    }
                                    val progress = ((person.score + 100) / 200f).coerceIn(0f, 1f)
                                    LinearProgressIndicator(
                                        progress = { progress },
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(6.dp)
                                            .clip(CircleShape),
                                    )
                                }
                            }
                        }
                    }
                }
            }

            HanoriModule.SCHEDULE -> {
                val timers = workspace?.timers ?: overview?.activeTimers.orEmpty()
                val rssList = workspace?.rssCollections.orEmpty()
                Text("日程与 RSS", style = MaterialTheme.typography.titleLarge)

                if (timers.isEmpty() && rssList.isEmpty()) {
                    EmptyNoticeCard(
                        if (isLoggedIn) "当前没有待触发定时提醒或 RSS 合集" else "尚未登录线上 Hanori",
                        "登录后可查看并管理活跃的定时提醒与 RSS 订阅合集。",
                    )
                } else {
                    if (timers.isNotEmpty()) {
                        Text("活跃定时提醒", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        timers.forEach { timer ->
                            Surface(
                                shape = RoundedCornerShape(16.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 14.dp, vertical = 10.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(timer.label, style = MaterialTheme.typography.bodyLarge)
                                        Text(
                                            text = timer.firesAt.take(16).replace('T', ' '),
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    if (!timer.id.startsWith("sys_")) {
                                        TextButton(onClick = { onCancelTimer(timer.id) }) { Text("取消") }
                                    }
                                }
                            }
                        }
                    }

                    if (rssList.isNotEmpty()) {
                        Text("RSS 合集", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        rssList.forEach { rss ->
                            Surface(
                                shape = RoundedCornerShape(16.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 14.dp, vertical = 12.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(rss.name, style = MaterialTheme.typography.bodyLarge)
                                    Text(
                                        text = "%02d:%02d".format(rss.digestHour, rss.digestMinute),
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            HanoriModule.AVATAR -> {
                Text("角色与 Live2D 工坊", style = MaterialTheme.typography.titleLarge)
                SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                    AvatarEngineMode.entries.forEachIndexed { index, mode ->
                        SegmentedButton(
                            selected = avatarEngine == mode,
                            onClick = { onAvatarEngineChange(mode) },
                            shape = SegmentedButtonDefaults.itemShape(index, AvatarEngineMode.entries.size),
                        ) {
                            Text(mode.label, style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Button(
                        onClick = onPickCustomAvatar,
                        shape = CircleShape,
                        modifier = Modifier
                            .weight(1f)
                            .height(44.dp),
                    ) {
                        Text("从相册更换立绘")
                    }
                    if (!customAvatarPath.isNullOrBlank()) {
                        OutlinedButton(
                            onClick = onResetCustomAvatar,
                            shape = CircleShape,
                            modifier = Modifier.height(44.dp),
                        ) {
                            Text("恢复默认")
                        }
                    }
                }
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text("当前绑定：${activeBot?.name ?: "花织"}", style = MaterialTheme.typography.labelLarge)
                        Text("每个 Bot 独立保存自定义立绘，M2 将支持本地导入 Live2D .model3.json 模型包。", style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }

            HanoriModule.CONTROL -> {
                var urlInput by remember(serverBaseUrl) { mutableStateOf(serverBaseUrl) }
                var loginTab by remember { mutableIntStateOf(0) } // 0 = 6-digit pairing, 1 = email/password
                var pairingCode by remember { mutableStateOf("") }
                var emailInput by remember { mutableStateOf("") }
                var passwordInput by remember { mutableStateOf("") }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("控制与线上连接", style = MaterialTheme.typography.titleLarge)
                    if (isLoggedIn) {
                        TextButton(onClick = onSignOut) { Text("退出登录") }
                    }
                }

                // Live Bot list & power switches
                val bots = overview?.bots.orEmpty()
                if (bots.isNotEmpty()) {
                    Text("线上 Bot 实例（点击切换当前伴随角色）", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        bots.forEach { bot ->
                            val isSelected = bot.id == activeBot?.id
                            Surface(
                                shape = RoundedCornerShape(16.dp),
                                color = if (isSelected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                                onClick = { onSwitchBot(bot.id) },
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 14.dp, vertical = 10.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(bot.name, style = MaterialTheme.typography.bodyLarge)
                                        Text(
                                            text = bot.model ?: if (bot.running) "运行中" else "已休眠",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    Switch(
                                        checked = bot.running,
                                        onCheckedChange = { onToggleBotPower(bot.id, it) },
                                    )
                                }
                            }
                        }
                    }
                }

                OutlinedTextField(
                    value = urlInput,
                    onValueChange = { urlInput = it },
                    label = { Text("Dokploy Hanori 服务器地址") },
                    placeholder = { Text("https://hanori.cosine.ren") },
                    shape = RoundedCornerShape(16.dp),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                if (!isLoggedIn) {
                    SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                        listOf("6 位配对码", "邮箱密码登录").forEachIndexed { idx, label ->
                            SegmentedButton(
                                selected = loginTab == idx,
                                onClick = { loginTab = idx },
                                shape = SegmentedButtonDefaults.itemShape(idx, 2),
                            ) {
                                Text(label, style = MaterialTheme.typography.labelMedium)
                            }
                        }
                    }

                    if (loginTab == 0) {
                        OutlinedTextField(
                            value = pairingCode,
                            onValueChange = { pairingCode = it.filter(Char::isDigit).take(6) },
                            label = { Text("6 位配对码") },
                            placeholder = { Text("在 Hanori 后台生成") },
                            shape = RoundedCornerShape(16.dp),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Button(
                            onClick = { onSignInPairingCode(urlInput, pairingCode) },
                            enabled = !isSyncing && urlInput.isNotBlank() && pairingCode.length == 6,
                            shape = CircleShape,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(44.dp),
                        ) {
                            Text(if (isSyncing) "配对中…" else "配对并连接线上数据")
                        }
                    } else {
                        OutlinedTextField(
                            value = emailInput,
                            onValueChange = { emailInput = it },
                            label = { Text("管理员邮箱") },
                            shape = RoundedCornerShape(16.dp),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = passwordInput,
                            onValueChange = { passwordInput = it },
                            label = { Text("密码") },
                            visualTransformation = PasswordVisualTransformation(),
                            shape = RoundedCornerShape(16.dp),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Button(
                            onClick = { onSignInEmail(urlInput, emailInput, passwordInput) },
                            enabled = !isSyncing && urlInput.isNotBlank() && emailInput.isNotBlank() && passwordInput.isNotBlank(),
                            shape = CircleShape,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(44.dp),
                        ) {
                            Text(if (isSyncing) "登录中…" else "登录并同步线上数据")
                        }
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        FilledTonalButton(
                            onClick = { onConnectServer(urlInput) },
                            enabled = !isSyncing,
                            shape = CircleShape,
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp),
                        ) {
                            Text(if (isSyncing) "同步中…" else "立即同步")
                        }
                        Button(
                            onClick = onCheckUpdate,
                            enabled = !updateState.checking,
                            shape = CircleShape,
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp),
                        ) {
                            Text(if (updateState.checking) "检查中…" else "检查更新")
                        }
                    }
                }

                if (!connectionStatus.isNullOrBlank()) {
                    Text(
                        text = connectionStatus,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }

                HorizontalDivider(color = ext.hairline)

                val serverVer = bootstrap?.serverVersion?.take(7) ?: "未连接"
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "android-v${BuildConfig.VERSION_NAME} · Server $serverVer",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (!isLoggedIn) {
                        TextButton(onClick = onCheckUpdate) { Text("检查更新") }
                    }
                }

                if (!updateState.statusMessage.isNullOrBlank()) {
                    Text(
                        text = updateState.statusMessage,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }

                val release = updateState.releaseInfo
                if (release != null && release.hasUpdate) {
                    when (val dl = updateState.downloadState) {
                        is ApkDownloadState.Downloading -> {
                            LinearProgressIndicator(
                                progress = { dl.fraction },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(6.dp)
                                    .clip(CircleShape),
                            )
                            Text(if (dl.isDelta) "正在下载 .ydp 增量补丁…" else "正在下载安装包…", style = MaterialTheme.typography.bodyMedium)
                        }

                        is ApkDownloadState.Patching -> {
                            LinearProgressIndicator(
                                progress = { dl.fraction },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(6.dp)
                                    .clip(CircleShape),
                            )
                            Text("正在校验并合成 APK…", style = MaterialTheme.typography.bodyMedium)
                        }

                        is ApkDownloadState.Ready -> {
                            Button(
                                onClick = { onInstallApk(dl.apkFile) },
                                shape = CircleShape,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(44.dp),
                            ) {
                                Text("立即安装 ${dl.tagName}")
                            }
                        }

                        else -> {
                            Button(
                                onClick = { onDownloadUpdate(release) },
                                shape = CircleShape,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(44.dp),
                            ) {
                                Text(if (release.deltaPatchUrl != null) "增量下载 ${release.tagName}" else "下载 ${release.tagName}")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun EmptyNoticeCard(title: String, body: String) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceVariant,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
fun ShareIntentSheet(
    sharedText: String,
    onSaveToMemory: () -> Unit,
    onDraftToTg: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("外部内容收纳", style = MaterialTheme.typography.titleLarge)
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(
                text = sharedText,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 4,
                modifier = Modifier.padding(14.dp),
            )
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Button(
                onClick = onSaveToMemory,
                shape = CircleShape,
                modifier = Modifier
                    .weight(1f)
                    .height(44.dp),
            ) {
                Text("存进记忆")
            }
            FilledTonalButton(
                onClick = onDraftToTg,
                shape = CircleShape,
                modifier = Modifier
                    .weight(1f)
                    .height(44.dp),
            ) {
                Text("转到群聊")
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}
