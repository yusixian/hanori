package ren.cosine.hanori

import android.app.Application
import ren.cosine.hanori.core.data.HanoriPreferences
import ren.cosine.hanori.core.network.HanoriApiClient
import ren.cosine.hanori.core.security.KeystoreSecretStore
import ren.cosine.hanori.core.update.AppUpdateManager
import java.io.File

class HanoriApplication : Application() {
    lateinit var preferences: HanoriPreferences
        private set
    lateinit var secretStore: KeystoreSecretStore
        private set
    lateinit var apiClient: HanoriApiClient
        private set
    lateinit var updateManager: AppUpdateManager
        private set

    override fun onCreate() {
        super.onCreate()
        preferences = HanoriPreferences(this)
        secretStore = KeystoreSecretStore(this)
        apiClient = HanoriApiClient()
        val installedApk = runCatching { File(applicationInfo.sourceDir) }.getOrNull()
        updateManager = AppUpdateManager(
            updatesDir = File(filesDir, "updates"),
            installedApkFile = installedApk,
        )
    }
}
