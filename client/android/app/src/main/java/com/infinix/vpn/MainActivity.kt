package com.infinix.vpn

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.widget.FrameLayout
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import com.infinix.vpn.bridge.WebAppBridge
import com.infinix.vpn.core.LogRedactor
import com.infinix.vpn.core.SecureStorage
import com.infinix.vpn.core.V2RayParser
import com.infinix.vpn.vpn.CoreEngine
import com.infinix.vpn.vpn.InfinixVpnService
import com.infinix.vpn.vpn.VpnStateHolder
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var storage: SecureStorage
    private lateinit var bridge: WebAppBridge

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraPermissionRequest: PermissionRequest? = null
    private var ovpnFileDeferred: kotlinx.coroutines.CompletableDeferred<Pair<String, String>?>? = null

    private val vpnConsentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            startVpnService()
        } else {
            LogRedactor.append("[Client] User declined Client permission")
            VpnStateHolder.updatePhase("disconnected", "Client permission denied")
        }
    }

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* Notification is optional; Client still runs */ }

    private val cameraPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val req = pendingCameraPermissionRequest
        pendingCameraPermissionRequest = null
        if (req != null) {
            if (granted) req.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
            else req.deny()
        }
    }

    private val qrFilePickerLauncher = registerForActivityResult(
        ActivityResultContracts.GetContent()
    ) { uri ->
        val cb = fileChooserCallback
        fileChooserCallback = null
        cb?.onReceiveValue(if (uri != null) arrayOf(uri) else emptyArray())
    }

    private val ovpnFilePickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        val deferred = ovpnFileDeferred
        ovpnFileDeferred = null
        if (uri == null) {
            deferred?.complete(null)
            return@registerForActivityResult
        }
        try {
            val name = contentResolver.query(uri, null, null, null, null)?.use { c ->
                val idx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
                if (idx >= 0 && c.moveToFirst()) c.getString(idx) else null
            } ?: "Imported.ovpn"
            val text = contentResolver.openInputStream(uri)?.use { stream ->
                val bytes = stream.readBytes()
                if (bytes.size > 512 * 1024) {
                    throw IllegalArgumentException("OpenVPN file exceeds 512 KB")
                }
                String(bytes, Charsets.UTF_8)
            } ?: ""
            deferred?.complete(name.removeSuffix(".ovpn") to text)
        } catch (_: Exception) {
            deferred?.complete(null)
        }
    }

    private suspend fun pickOvpnFileFromStorage(): Pair<String, String>? {
        val prev = ovpnFileDeferred
        if (prev != null && !prev.isCompleted) prev.cancel()
        val deferred = kotlinx.coroutines.CompletableDeferred<Pair<String, String>?>()
        ovpnFileDeferred = deferred
        runOnUiThread {
            ovpnFilePickerLauncher.launch(arrayOf("*/*"))
        }
        return deferred.await()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.parseColor("#00080F")),
            navigationBarStyle = SystemBarStyle.dark(Color.parseColor("#00080F"))
        )
        super.onCreate(savedInstanceState)

        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        storage = SecureStorage(this)
        handleIncomingLinkIntent(intent)

        val rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#00080F"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#00080F"))
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = WebView.OVER_SCROLL_NEVER
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        rootContainer.addView(webView)
        setContentView(rootContainer)

        // Apply system bars, display cutout, and IME insets to the native container so WebView never draws under status/nav bars
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        configureHardenedWebView()
        requestNotificationPermissionIfNeeded()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){var m=document.querySelector('.modal-overlay.active');if(m){m.classList.remove('active');return true;}var t=document.getElementById('tab-dashboard');if(t&&!t.classList.contains('active')){var b=document.getElementById('tabbtn-dashboard');if(b){b.click();return true;}}return false;})()"
                ) { handled ->
                    if (handled != "true") {
                        moveTaskToBack(true)
                    }
                }
            }
        })

        webView.loadUrl("${WebAppBridge.ASSET_ORIGIN}/renderer/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingLinkIntent(intent)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureHardenedWebView() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        // Register "/" so /renderer/index.html resolves to assets/renderer/index.html
        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            safeBrowsingEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = false
            loadWithOverviewMode = false
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val url = request.url
                if (url.scheme == "https" && url.host == "appassets.androidplatform.net") {
                    val resp = assetLoader.shouldInterceptRequest(url)
                    if (resp != null) return resp
                    return WebResourceResponse(
                        "text/plain",
                        "utf-8",
                        404,
                        "Not Found",
                        emptyMap(),
                        ByteArrayInputStream(ByteArray(0))
                    )
                }
                // Deny all non-local network/file/content requests at the WebView layer
                return WebResourceResponse(
                    "text/plain",
                    "utf-8",
                    403,
                    "Forbidden",
                    emptyMap(),
                    ByteArrayInputStream(ByteArray(0))
                )
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url
                return !(url.scheme == "https" && url.host == "appassets.androidplatform.net")
            }

            override fun onRenderProcessGone(
                view: WebView,
                detail: RenderProcessGoneDetail
            ): Boolean {
                LogRedactor.append("[WebView] Render process exited; reloading")
                view.loadUrl("${WebAppBridge.ASSET_ORIGIN}/renderer/index.html")
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                this@MainActivity.fileChooserCallback?.onReceiveValue(emptyArray())
                this@MainActivity.fileChooserCallback = filePathCallback
                qrFilePickerLauncher.launch("image/*")
                return true
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                if (request.origin?.toString()?.trimEnd('/') != WebAppBridge.ASSET_ORIGIN) {
                    request.deny()
                    return
                }
                val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                if (!wantsVideo || request.resources.size != 1) {
                    request.deny()
                    return
                }
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED
                ) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    pendingCameraPermissionRequest = request
                    cameraPermLauncher.launch(Manifest.permission.CAMERA)
                }
            }
        }

        val coreEngine = CoreEngine(this, InfinixVpnService())
        bridge = WebAppBridge(
            context = this,
            scope = lifecycleScope,
            storage = storage,
            coreEngine = coreEngine,
            onRequestVpnConnect = { runOnUiThread { requestVpnAndConnect() } },
            onRequestVpnDisconnect = { runOnUiThread { stopVpnService() } },
            onPickOvpnFile = { pickOvpnFileFromStorage() }
        )
        bridge.attach(webView)
    }

    private fun requestVpnAndConnect() {
        val state = storage.loadState()
        if (!state.optBoolean("vpnDisclosureAccepted", false)) {
            androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle(R.string.vpn_disclosure_title)
                .setMessage(R.string.vpn_disclosure_message)
                .setCancelable(false)
                .setPositiveButton(R.string.vpn_disclosure_accept) { _, _ ->
                    storage.savePatch(JSONObject().put("vpnDisclosureAccepted", true))
                    proceedWithVpnPrepare()
                }
                .setNegativeButton(R.string.vpn_disclosure_decline) { _, _ ->
                    VpnStateHolder.updatePhase("disconnected", "Client disclosure declined")
                }
                .show()
            return
        }
        proceedWithVpnPrepare()
    }

    private fun proceedWithVpnPrepare() {
        val prepareIntent = VpnService.prepare(this)
        if (prepareIntent != null) {
            vpnConsentLauncher.launch(prepareIntent)
        } else {
            startVpnService()
        }
    }

    private fun startVpnService() {
        val intent = Intent(this, InfinixVpnService::class.java).setAction(InfinixVpnService.ACTION_START)
        startForegroundService(intent)
    }

    private fun stopVpnService() {
        val intent = Intent(this, InfinixVpnService::class.java).setAction(InfinixVpnService.ACTION_STOP)
        startService(intent)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun handleIncomingLinkIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        val data = intent.dataString?.trim() ?: return
        val allowed = data.startsWith("vless://") ||
            data.startsWith("vmess://") ||
            data.startsWith("trojan://") ||
            data.startsWith("ss://") ||
            data.startsWith("hy2://") ||
            data.startsWith("hysteria2://")
        if (!allowed || data.length > 16 * 1024) return

        val parsed = V2RayParser.parseLink(data, "Imported") ?: return
        // Any web page can open a vless:// link. Never add (or switch to) a server without the user's OK:
        // a silently selected attacker server would carry all of the user's traffic.
        intent.data = null
        val host = parsed.optString("server", "")
        val port = parsed.optInt("serverPort", 0)
        val name = parsed.optString("tag", host).take(80)
        androidx.appcompat.app.AlertDialog.Builder(this)
            .setTitle(R.string.import_link_title)
            .setMessage(getString(R.string.import_link_message, name, "$host:$port"))
            .setPositiveButton(R.string.import_link_add) { _, _ ->
                val state = storage.loadState()
                val servers = state.optJSONArray("servers") ?: JSONArray()
                servers.put(parsed)
                storage.savePatch(JSONObject().put("servers", servers))
                if (::webView.isInitialized) webView.reload()
            }
            .setNegativeButton(R.string.vpn_disclosure_decline, null)
            .show()
    }

    override fun onStart() {
        super.onStart()
        if (::bridge.isInitialized) bridge.uiVisible = true
    }

    override fun onStop() {
        if (::bridge.isInitialized) bridge.uiVisible = false
        super.onStop()
    }

    override fun onDestroy() {
        if (::bridge.isInitialized) bridge.detach()
        if (::webView.isInitialized) webView.destroy()
        super.onDestroy()
    }

    fun restartApp() {
        runOnUiThread {
            val launch = packageManager.getLaunchIntentForPackage(packageName)
            if (launch != null) {
                val restartIntent = Intent.makeRestartActivityTask(launch.component)
                startActivity(restartIntent)
            }
            finishAffinity()
            kotlin.system.exitProcess(0)
        }
    }
}
