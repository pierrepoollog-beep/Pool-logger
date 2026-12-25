package com.poollogger.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Hosts the Pool Logger screens (assets/www) in a WebView and gives them native powers:
 * voice input, speech output, NFC tags, and the background service (GPS, alarm, notifications).
 * The WebView is deliberately never paused, so the visit logic keeps running with the screen off.
 */
class MainActivity : Activity(), NfcAdapter.ReaderCallback {

    companion object {
        @Volatile var instance: MainActivity? = null
        @Volatile var visible = false
        private const val PERMISSION_REQUEST = 42
        private const val MEMO_REQUEST = 77
    }

    private lateinit var web: WebView
    private var nfc: NfcAdapter? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var recognizer: SpeechRecognizer? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        instance = this

        // Show over the lock screen and switch the screen on when an alarm opens the app
        setShowWhenLocked(true)
        setTurnScreenOn(true)

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web = WebView(this)
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread { request.grant(request.resources) }
            }
        }
        web.addJavascriptInterface(Bridge(), "AndroidBridge")

        tts = TextToSpeech(this) { status -> ttsReady = status == TextToSpeech.SUCCESS }
        nfc = NfcAdapter.getDefaultAdapter(this)

        askPermissions()
        web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
        web.requestFocus()
    }

    // ---------- Permissions and service ----------
    private fun askPermissions() {
        val wanted = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.CAMERA
        )
        if (Build.VERSION.SDK_INT >= 33) wanted.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = wanted.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), PERMISSION_REQUEST)
        else startVisitService()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == PERMISSION_REQUEST) startVisitService()
    }

    private fun startVisitService() {
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return
        try {
            startForegroundService(Intent(this, VisitService::class.java))
        } catch (e: Exception) {
            js("console.warn('service: ' + " + JSONObject.quote(e.toString()) + ")")
        }
    }

    // ---------- Lifecycle ----------
    override fun onResume() {
        super.onResume()
        visible = true
        try {
            nfc?.enableReaderMode(
                this, this,
                NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or NfcAdapter.FLAG_READER_NFC_F or
                    NfcAdapter.FLAG_READER_NFC_V or NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS,
                null
            )
        } catch (e: Exception) { /* NFC off */ }
        VisitService.clearPrompt(this)
        startVisitService()
        js("window.PoolNative && PoolNative.onResume()")
    }

    override fun onPause() {
        visible = false
        try { nfc?.disableReaderMode(this) } catch (e: Exception) { /* ignore */ }
        super.onPause()
        // web.onPause() is NOT called on purpose: the visit timers must keep running.
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        tts?.shutdown()
        recognizer?.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // Keep the app alive in the background instead of closing it
        moveTaskToBack(true)
    }

    // ---------- NFC ----------
    override fun onTagDiscovered(tag: Tag) {
        // Same format as Chrome's Web NFC serial number, so tags registered in the web version still match
        val id = tag.id.joinToString(":") { b -> "%02x".format(b) }
        js("window.PoolApp && PoolApp.onTag(" + JSONObject.quote(id) + ")")
    }

    // ---------- Helpers ----------
    fun js(code: String) {
        runOnUiThread { try { web.evaluateJavascript(code, null) } catch (e: Exception) { /* ignore */ } }
    }

    private fun startListening(lang: String) {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            js("PoolNative.onSpeechError('unavailable')")
            return
        }
        recognizer?.destroy()
        val r = SpeechRecognizer.createSpeechRecognizer(this)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle?) {
                val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: arrayListOf<String>()
                js("PoolNative.onSpeech(" + JSONArray(list).toString() + ")")
            }
            override fun onError(error: Int) { js("PoolNative.onSpeechError('$error')") }
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (lang == "FR") "fr-FR" else "en-GB")
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
        r.startListening(i)
    }

    /** Voice memo: Google's voice typing screen, asked to also hand back the audio it recorded. */
    private fun startMemo(lang: String) {
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (lang == "FR") "fr-FR" else "en-GB")
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, if (lang == "FR") "Mémo vocal" else "Voice memo")
        i.putExtra("android.speech.extra.GET_AUDIO_FORMAT", "audio/AMR")
        i.putExtra("android.speech.extra.GET_AUDIO", true)
        try {
            startActivityForResult(i, MEMO_REQUEST)
        } catch (e: Exception) {
            js("PoolNative.onMemoUnavailable()")
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != MEMO_REQUEST) return
        if (resultCode != RESULT_OK || data == null) {
            js("PoolNative.onSpeechError('memo')")
            return
        }
        val text = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() ?: ""
        var audio = ""
        var mime = "audio/amr"
        val uri = data.data
        if (uri != null) {
            try {
                contentResolver.openInputStream(uri)?.use { input ->
                    val bytes = input.readBytes()
                    if (bytes.size < 8 * 1024 * 1024) audio = Base64.encodeToString(bytes, Base64.NO_WRAP)
                }
                mime = contentResolver.getType(uri) ?: "audio/amr"
            } catch (e: Exception) { audio = "" }
        }
        js("PoolNative.onMemo(" + JSONObject.quote(text) + "," + JSONObject.quote(audio) + "," + JSONObject.quote(mime) + ")")
    }

    private fun openSettings(which: String) {
        val intent = when (which) {
            "battery" -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
            "fullscreen" -> if (Build.VERSION.SDK_INT >= 34)
                Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:$packageName"))
            else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
            else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
        }
        try { startActivity(intent) } catch (e: Exception) {
            try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))) } catch (e2: Exception) { /* ignore */ }
        }
    }

    // ---------- Bridge used by app.js (window.AndroidBridge) ----------
    inner class Bridge {
        @JavascriptInterface
        fun speak(text: String, lang: String) {
            runOnUiThread {
                val t = tts
                if (ttsReady && t != null) {
                    t.language = if (lang == "FR") Locale.FRANCE else Locale.UK
                    t.speak(text, TextToSpeech.QUEUE_FLUSH, null, "pool")
                }
            }
            // With the screen off or the app hidden, also show it as a notification (mirrored to a smartwatch)
            if (!visible) VisitService.prompt(this@MainActivity, text)
        }

        @JavascriptInterface
        fun stopSpeaking() { runOnUiThread { tts?.stop() } }

        @JavascriptInterface
        fun listen(lang: String) { runOnUiThread { startListening(lang) } }

        @JavascriptInterface
        fun recordMemo(lang: String) { runOnUiThread { startMemo(lang) } }

        @JavascriptInterface
        fun alarm(on: Boolean, text: String) { VisitService.alarmFromApp(this@MainActivity, on, text) }

        @JavascriptInterface
        fun setVisit(json: String) { VisitService.saveVisitState(this@MainActivity, json) }

        @JavascriptInterface
        fun setClients(json: String) { VisitService.saveClients(this@MainActivity, json) }

        @JavascriptInterface
        fun openSettings(which: String) { runOnUiThread { this@MainActivity.openSettings(which) } }

        @JavascriptInterface
        fun version(): String = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "?"
        } catch (e: Exception) { "?" }
    }
}
