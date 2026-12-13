package ren.cosine.hanori.core.update

import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class AppUpdaterTest {
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `parseAndroidVersion accepts only android-v namespace`() {
        assertEquals("0.1.0", AppUpdater.parseAndroidVersion("android-v0.1.0"))
        assertEquals("1.4.2", AppUpdater.parseAndroidVersion("android-v1.4.2"))
        assertNull(AppUpdater.parseAndroidVersion("v0.33.7"))
        assertNull(AppUpdater.parseAndroidVersion("android-v"))
    }

    @Test
    fun `github check ignores server tags and picks abi apk plus delta patch`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    [
                      {
                        "tag_name": "v0.33.7",
                        "name": "Server 0.33.7",
                        "draft": false,
                        "prerelease": false,
                        "assets": []
                      },
                      {
                        "tag_name": "android-v0.2.0",
                        "name": "Hanori Android 0.2.0",
                        "body": "Notes",
                        "draft": false,
                        "prerelease": false,
                        "html_url": "https://github.com/yusixian/hanori/releases/tag/android-v0.2.0",
                        "assets": [
                          {
                            "name": "hanori-android-v0.2.0-arm64-v8a-release.apk",
                            "size": 12000000,
                            "browser_download_url": "https://example.com/app.apk"
                          },
                          {
                            "name": "hanori-android-v0.2.0-from-v0.1.0-base-abcd1234-arm64-v8a.ydp",
                            "size": 1500000,
                            "browser_download_url": "https://example.com/delta.ydp"
                          }
                        ]
                      }
                    ]
                    """.trimIndent(),
                ),
        )

        val updater = AppUpdater(githubApiBaseUrl = server.url("/").toString().trimEnd('/'))
        val info = updater.checkLatestFromGitHub(
            repoSlug = "yusixian/hanori",
            currentVersionName = "0.1.0",
            installedApkSha8 = "abcd1234",
            supportedAbis = listOf("arm64-v8a"),
        ).getOrThrow()

        assertNotNull(info)
        assertEquals("android-v0.2.0", info?.tagName)
        assertTrue(info!!.hasUpdate)
        assertEquals("https://example.com/app.apk", info.apkDownloadUrl)
        assertEquals("https://example.com/delta.ydp", info.deltaPatchUrl)
    }

    @Test
    fun `server release endpoint parses up-to-date state`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "ok": true,
                      "release": {
                        "tagName": "android-v0.1.0",
                        "versionName": "0.1.0",
                        "name": "Hanori Android 0.1.0",
                        "body": "Initial",
                        "htmlUrl": "https://github.com/yusixian/hanori/releases/tag/android-v0.1.0",
                        "assets": [
                          {
                            "name": "hanori-android-v0.1.0-arm64-v8a-release.apk",
                            "size": 10000000,
                            "downloadUrl": "https://example.com/app.apk"
                          }
                        ]
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val updater = AppUpdater()
        val info = updater.checkLatestFromServer(
            serverBaseUrl = server.url("/").toString(),
            currentVersionName = "0.1.0",
            supportedAbis = listOf("arm64-v8a"),
        ).getOrThrow()

        assertNotNull(info)
        assertFalse(info!!.hasUpdate)
        assertEquals("Hanori Server", info.sourceLabel)
    }
}
