package ren.cosine.hanori.ui.lobby

enum class HanoriModule(val label: String) {
    DRAW("画图"),
    MEMORY("记忆"),
    CONTROL("控制"),
    TG("群聊"),
    BOND("羁绊"),
    SCHEDULE("日程"),
    VOICE("语音"),
    AVATAR("角色工坊"),
}

enum class ReplyMorphMode(val label: String) {
    BOT_PERSONA("花织代回"),
    COS_VOICE("Cos 口吻"),
    MEMORY_ONLY("仅入记忆"),
}

enum class AvatarEngineMode(val label: String) {
    STATIC("静态立绘"),
    EXPRESSIONS("表情差分"),
    LIVE2D("Live2D"),
}
