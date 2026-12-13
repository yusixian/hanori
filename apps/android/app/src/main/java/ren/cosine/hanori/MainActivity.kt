package ren.cosine.hanori

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import ren.cosine.hanori.ui.lobby.HanoriRootScreen

class MainActivity : ComponentActivity() {
    private var incomingSharedText by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        captureShareIntent(intent)

        val app = application as HanoriApplication
        setContent {
            HanoriRootScreen(
                preferences = app.preferences,
                secretStore = app.secretStore,
                apiClient = app.apiClient,
                updateManager = app.updateManager,
                sharedText = incomingSharedText,
                onDismissSharedText = { incomingSharedText = null },
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        captureShareIntent(intent)
    }

    private fun captureShareIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val shared = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
            if (!shared.isNullOrBlank()) {
                incomingSharedText = shared
            }
        }
    }
}
