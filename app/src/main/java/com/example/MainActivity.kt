package com.example

import android.annotation.SuppressLint
import android.content.res.Configuration
import android.graphics.Color as AndroidColor
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import java.io.ByteArrayInputStream
import java.io.IOException

private const val LOCAL_HOST = "sentence-skills.local"
private const val START_URL = "https://$LOCAL_HOST/index.html"
private const val ASSET_ROOT = "pwa"

private val LightPaperBg = Color(0xFFF7F4EE)
private val DarkSlateBg = Color(0xFF111418)
private const val LIGHT_BG_INT = 0xFFF7F4EE.toInt()
private const val DARK_BG_INT = 0xFF111418.toInt()

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val systemDark =
      (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES

    enableEdgeToEdge(
      statusBarStyle =
        if (systemDark) {
          SystemBarStyle.dark(AndroidColor.TRANSPARENT)
        } else {
          SystemBarStyle.light(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT)
        },
      navigationBarStyle =
        if (systemDark) {
          SystemBarStyle.dark(AndroidColor.TRANSPARENT)
        } else {
          SystemBarStyle.light(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT)
        }
    )

    setContent {
      var isDarkTheme by remember { mutableStateOf(systemDark) }

      LaunchedEffect(isDarkTheme) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDarkTheme
        controller.isAppearanceLightNavigationBars = !isDarkTheme
      }

      SentenceSkillsShell(
        isDarkTheme = isDarkTheme,
        onThemeChanged = { dark -> isDarkTheme = dark },
        onExitApp = { finish() }
      )
    }
  }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun SentenceSkillsShell(
  isDarkTheme: Boolean,
  onThemeChanged: (Boolean) -> Unit,
  onExitApp: () -> Unit
) {
  val context = LocalContext.current
  val bgColor = if (isDarkTheme) DarkSlateBg else LightPaperBg
  val bgColorInt = if (isDarkTheme) DARK_BG_INT else LIGHT_BG_INT
  var webViewRef by remember { mutableStateOf<WebView?>(null) }

  BackHandler(enabled = true) {
    val wv = webViewRef
    if (wv == null) {
      onExitApp()
    } else {
      wv.evaluateJavascript("window.handleAppBack ? window.handleAppBack() : false") { result ->
        if (result != "true") {
          onExitApp()
        }
      }
    }
  }

  DisposableEffect(Unit) {
    onDispose {
      webViewRef?.apply {
        stopLoading()
        removeJavascriptInterface("AndroidBridge")
        destroy()
      }
      webViewRef = null
    }
  }

  Box(
    modifier =
      Modifier.fillMaxSize()
        .background(bgColor)
        .windowInsetsPadding(WindowInsets.safeDrawing)
  ) {
    AndroidView(
      modifier = Modifier.fillMaxSize(),
      factory = { ctx ->
        WebView(ctx).apply {
          setBackgroundColor(bgColorInt)
          isVerticalScrollBarEnabled = true
          isHorizontalScrollBarEnabled = false
          overScrollMode = WebView.OVER_SCROLL_NEVER

          settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
            setSupportMultipleWindows(false)
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
          }

          addJavascriptInterface(
            ThemeBridge(onThemeChanged = { dark -> post { onThemeChanged(dark) } }),
            "AndroidBridge"
          )

          webViewClient =
            object : WebViewClient() {
              override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
              ): WebResourceResponse {
                val url = request.url
                if (url.scheme != "https" || url.host != LOCAL_HOST) {
                  return blockedResponse()
                }
                return serveLocalAsset(context.assets, url.path ?: "/")
              }

              override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
              ): Boolean {
                val url = request.url
                return !(url.scheme == "https" && url.host == LOCAL_HOST)
              }

              override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                val probe =
                  "(function(){var t=document.documentElement.getAttribute('data-theme');" +
                    "if(t==='dark')return true;if(t==='light')return false;" +
                    "return window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;})()"
                view.evaluateJavascript(probe) { result ->
                  when (result) {
                    "true" -> onThemeChanged(true)
                    "false" -> onThemeChanged(false)
                  }
                }
              }
            }

          loadUrl(START_URL)
          webViewRef = this
        }
      },
      update = { view -> view.setBackgroundColor(bgColorInt) }
    )
  }
}

private class ThemeBridge(private val onThemeChanged: (Boolean) -> Unit) {
  @JavascriptInterface
  fun onThemeChanged(isDark: Boolean) {
    onThemeChanged.invoke(isDark)
  }
}

private fun serveLocalAsset(
  assetManager: android.content.res.AssetManager,
  rawPath: String
): WebResourceResponse {
  val cleanPath = rawPath.substringBefore('?').substringBefore('#').trimStart('/')
  val relativePath = if (cleanPath.isEmpty()) "index.html" else cleanPath

  if (relativePath.contains("..") || relativePath.contains('\u0000')) {
    return blockedResponse()
  }

  val fullAssetPath = "$ASSET_ROOT/$relativePath"
  val (mimeType, encoding) = mimeTypeFor(relativePath)

  return try {
    val stream = assetManager.open(fullAssetPath)
    WebResourceResponse(
      mimeType,
      encoding,
      200,
      "OK",
      mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"),
      stream
    )
  } catch (_: IOException) {
    WebResourceResponse(
      "text/plain",
      "utf-8",
      404,
      "Not Found",
      mapOf("Cache-Control" to "no-store"),
      ByteArrayInputStream("Not found".toByteArray(Charsets.UTF_8))
    )
  }
}

private fun blockedResponse(): WebResourceResponse =
  WebResourceResponse(
    "text/plain",
    "utf-8",
    403,
    "Forbidden",
    mapOf("Cache-Control" to "no-store"),
    ByteArrayInputStream("External requests are disabled.".toByteArray(Charsets.UTF_8))
  )

private fun mimeTypeFor(path: String): Pair<String, String?> =
  when (path.substringAfterLast('.', "").lowercase()) {
    "html", "htm" -> "text/html" to "utf-8"
    "css" -> "text/css" to "utf-8"
    "js", "mjs" -> "application/javascript" to "utf-8"
    "json" -> "application/json" to "utf-8"
    "webmanifest" -> "application/manifest+json" to "utf-8"
    "svg" -> "image/svg+xml" to "utf-8"
    "png" -> "image/png" to null
    "jpg", "jpeg" -> "image/jpeg" to null
    "webp" -> "image/webp" to null
    "ttf" -> "font/ttf" to null
    "woff2" -> "font/woff2" to null
    else -> "application/octet-stream" to null
  }
