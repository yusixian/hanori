package ren.cosine.hanori.core.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import ren.cosine.hanori.BuildConfig

private val Context.hanoriDataStore: DataStore<Preferences> by preferencesDataStore(name = "hanori_prefs")

data class HanoriLocalPrefs(
    val serverBaseUrl: String = BuildConfig.DEFAULT_SERVER_URL,
    val darkTheme: Boolean = false,
    val selectedBotId: String? = null,
    val dailySlipClaimedDate: String? = null,
    val customAvatarPaths: Map<String, String> = emptyMap(),
    val avatarEngines: Map<String, String> = emptyMap(),
)

class HanoriPreferences(private val context: Context) {
    private val json = Json { ignoreUnknownKeys = true }

    val prefsFlow: Flow<HanoriLocalPrefs> = context.hanoriDataStore.data.map { prefs ->
        HanoriLocalPrefs(
            serverBaseUrl = prefs[KEY_SERVER_URL] ?: BuildConfig.DEFAULT_SERVER_URL,
            darkTheme = prefs[KEY_DARK_THEME] ?: false,
            selectedBotId = prefs[KEY_SELECTED_BOT_ID],
            dailySlipClaimedDate = prefs[KEY_DAILY_SLIP_DATE],
            customAvatarPaths = decodeMap(prefs[KEY_AVATAR_PATHS]),
            avatarEngines = decodeMap(prefs[KEY_AVATAR_ENGINES]),
        )
    }

    suspend fun setServerBaseUrl(url: String) {
        context.hanoriDataStore.edit { it[KEY_SERVER_URL] = url.trim().trimEnd('/') }
    }

    suspend fun setDarkTheme(dark: Boolean) {
        context.hanoriDataStore.edit { it[KEY_DARK_THEME] = dark }
    }

    suspend fun setSelectedBotId(botId: String?) {
        context.hanoriDataStore.edit {
            if (botId.isNullOrBlank()) it.remove(KEY_SELECTED_BOT_ID) else it[KEY_SELECTED_BOT_ID] = botId
        }
    }

    suspend fun setDailySlipClaimedDate(isoDate: String) {
        context.hanoriDataStore.edit { it[KEY_DAILY_SLIP_DATE] = isoDate }
    }

    suspend fun setCustomAvatarPath(botKey: String, absolutePath: String?) {
        context.hanoriDataStore.edit { prefs ->
            val current = decodeMap(prefs[KEY_AVATAR_PATHS]).toMutableMap()
            if (absolutePath.isNullOrBlank()) current.remove(botKey) else current[botKey] = absolutePath
            prefs[KEY_AVATAR_PATHS] = json.encodeToString(current)
        }
    }

    suspend fun setAvatarEngine(botKey: String, engineName: String) {
        context.hanoriDataStore.edit { prefs ->
            val current = decodeMap(prefs[KEY_AVATAR_ENGINES]).toMutableMap()
            current[botKey] = engineName
            prefs[KEY_AVATAR_ENGINES] = json.encodeToString(current)
        }
    }

    private fun decodeMap(raw: String?): Map<String, String> {
        if (raw.isNullOrBlank()) return emptyMap()
        return runCatching { json.decodeFromString<Map<String, String>>(raw) }.getOrDefault(emptyMap())
    }

    private companion object {
        val KEY_SERVER_URL = stringPreferencesKey("server_base_url")
        val KEY_DARK_THEME = booleanPreferencesKey("dark_theme")
        val KEY_SELECTED_BOT_ID = stringPreferencesKey("selected_bot_id")
        val KEY_DAILY_SLIP_DATE = stringPreferencesKey("daily_slip_claimed_date")
        val KEY_AVATAR_PATHS = stringPreferencesKey("custom_avatar_paths")
        val KEY_AVATAR_ENGINES = stringPreferencesKey("avatar_engines")
    }
}
