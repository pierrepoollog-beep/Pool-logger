package com.poollogger.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import org.json.JSONArray
import org.json.JSONObject

/**
 * Foreground service that keeps Pool Logger alive with the screen off:
 *  - GPS positions, passed to the app screens
 *  - safety net: alarms on its own if you drive away from an open visit with open items
 *  - loud alarm (alarm volume) + vibration + full-screen alert
 *  - arrival and prompt notifications (these also buzz a paired smartwatch)
 */
class VisitService : Service() {

    companion object {
        private const val CH_STATUS = "pool_status"
        private const val CH_ALERT = "pool_alerts"
        private const val CH_ALARM = "pool_alarm"
        private const val ID_STATUS = 1
        private const val ID_PROMPT = 2
        private const val ID_ALARM = 3
        private const val ACTION_STOP = "com.poollogger.app.STOP"

        @Volatile var instance: VisitService? = null

        private fun prefs(c: Context) = c.getSharedPreferences("pool", Context.MODE_PRIVATE)

        fun saveVisitState(c: Context, json: String) { prefs(c).edit().putString("visit", json).apply() }
        fun saveClients(c: Context, json: String) { prefs(c).edit().putString("clients", json).apply() }

        fun alarmFromApp(c: Context, on: Boolean, text: String) {
            val s = instance
            if (s != null) s.setAlarm(on, text, "app")
            else if (on) prompt(c, text)
        }

        fun ensureChannels(c: Context) {
            val nm = c.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CH_STATUS, "Running", NotificationManager.IMPORTANCE_LOW))
            val alert = NotificationChannel(CH_ALERT, "Prompts", NotificationManager.IMPORTANCE_HIGH)
            alert.enableVibration(true)
            alert.vibrationPattern = longArrayOf(0, 300, 150, 300)
            nm.createNotificationChannel(alert)
            val alarm = NotificationChannel(CH_ALARM, "Alarms", NotificationManager.IMPORTANCE_HIGH)
            alarm.enableVibration(true)
            alarm.setSound(null, null) // the service plays the alarm sound itself
            nm.createNotificationChannel(alarm)
        }

        private fun openApp(c: Context, code: Int): PendingIntent {
            val i = Intent(c, MainActivity::class.java)
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }

        private fun canNotify(c: Context): Boolean =
            c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

        /** Spoken prompt shown as a notification while the screen is off (buzzes a paired watch). */
        fun prompt(c: Context, text: String) {
            if (!canNotify(c)) return
            ensureChannels(c)
            val n = Notification.Builder(c, CH_ALERT)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("Pool Logger")
                .setContentText(text)
                .setStyle(Notification.BigTextStyle().bigText(text))
                .setContentIntent(openApp(c, 2))
                .setAutoCancel(true)
                .build()
            c.getSystemService(NotificationManager::class.java).notify(ID_PROMPT, n)
        }

        fun clearPrompt(c: Context) {
            c.getSystemService(NotificationManager::class.java).cancel(ID_PROMPT)
        }
    }

    private var lm: LocationManager? = null
    private var player: MediaPlayer? = null
    private var alarmOn = false
    private var alarmSource = ""
    private var outsideSince = 0L
    private val arrivalNotified = HashMap<String, Long>()

    private val listener = LocationListener { loc -> onLocation(loc) }
    private val handler = Handler(Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() {
            // Hidden pages get slow timers, so drive the app's visit timers from here every 5 s
            MainActivity.instance?.js("window.PoolNative && PoolNative.tick()")
            handler.postDelayed(this, 5000L)
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        ensureChannels(this)
        goForeground()
        startLocation()
        handler.postDelayed(ticker, 5000L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        goForeground()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        instance = null
        handler.removeCallbacks(ticker)
        try { lm?.removeUpdates(listener) } catch (e: Exception) { /* ignore */ }
        stopAlarmOutput()
        super.onDestroy()
    }

    private fun goForeground() {
        val stop = PendingIntent.getService(
            this, 9, Intent(this, VisitService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val n = Notification.Builder(this, CH_STATUS)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("Pool Logger is on")
            .setContentText("Watching for arrivals and open items")
            .setContentIntent(openApp(this, 1))
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop for today", stop).build())
            .build()
        try {
            startForeground(ID_STATUS, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } catch (e: Exception) {
            stopSelf()
        }
    }

    @SuppressLint("MissingPermission")
    private fun startLocation() {
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return
        val m = getSystemService(LocationManager::class.java) ?: return
        lm = m
        for (p in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
            try {
                if (m.isProviderEnabled(p)) m.requestLocationUpdates(p, 5000L, 0f, listener, Looper.getMainLooper())
            } catch (e: Exception) { /* provider missing */ }
        }
    }

    private fun onLocation(loc: Location) {
        val speed = if (loc.hasSpeed()) loc.speed else -1f
        MainActivity.instance?.js(
            "window.PoolNative && PoolNative.onLocation(${loc.latitude},${loc.longitude},${loc.accuracy},$speed)"
        )
        try { safetyNet(loc) } catch (e: Exception) { /* bad state json */ }
    }

    /** Works even if the app screens are not running: leave-zone alarm and arrival notification. */
    private fun safetyNet(loc: Location) {
        val p = prefs(this)
        val visit = JSONObject(p.getString("visit", "{}") ?: "{}")
        val slack = minOf(loc.accuracy, 50f)
        if (visit.optBoolean("open", false)) {
            if (visit.isNull("lat") || visit.isNull("lng") || !visit.has("lat")) return
            val d = FloatArray(1)
            Location.distanceBetween(loc.latitude, loc.longitude, visit.getDouble("lat"), visit.getDouble("lng"), d)
            val radius = visit.optDouble("radius", 75.0).toFloat()
            if (d[0] > radius + 40f + slack) {
                if (outsideSince == 0L) outsideSince = System.currentTimeMillis()
                val missing = visit.optJSONArray("missing") ?: JSONArray()
                if (System.currentTimeMillis() - outsideSince >= 10000 && missing.length() > 0 && !alarmOn) {
                    val items = (0 until missing.length()).joinToString(", ") { missing.optString(it) }
                    setAlarm(true, "You are leaving " + visit.optString("name") + " with: " + items, "service")
                }
            } else {
                outsideSince = 0L
                if (alarmOn && alarmSource == "service") setAlarm(false, "", "service")
            }
        } else {
            outsideSince = 0L
            if (MainActivity.visible) return
            val clients = JSONArray(p.getString("clients", "[]") ?: "[]")
            for (i in 0 until clients.length()) {
                val c = clients.getJSONObject(i)
                val d = FloatArray(1)
                Location.distanceBetween(loc.latitude, loc.longitude, c.getDouble("lat"), c.getDouble("lng"), d)
                if (d[0] <= c.optDouble("r", 75.0).toFloat() + slack) {
                    val id = c.optString("id")
                    val last = arrivalNotified[id] ?: 0L
                    if (System.currentTimeMillis() - last > 30 * 60000L && (!loc.hasSpeed() || loc.speed < 3f)) {
                        arrivalNotified[id] = System.currentTimeMillis()
                        prompt(this, "Arrived at " + c.optString("name") + "? Open Pool Logger to start the visit.")
                    }
                    break
                }
            }
        }
    }

    // ---------- Alarm ----------
    fun setAlarm(on: Boolean, text: String, source: String) {
        if (on) {
            alarmSource = source
            val nm = getSystemService(NotificationManager::class.java)
            val n = Notification.Builder(this, CH_ALARM)
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle("STOP – Pool Logger")
                .setContentText(text)
                .setStyle(Notification.BigTextStyle().bigText(text))
                .setCategory(Notification.CATEGORY_ALARM)
                .setContentIntent(openApp(this, 3))
                .setFullScreenIntent(openApp(this, 4), true)
                .setOngoing(true)
                .build()
            if (canNotify(this)) nm.notify(ID_ALARM, n)
            if (!alarmOn) startAlarmOutput()
            alarmOn = true
        } else {
            alarmOn = false
            alarmSource = ""
            getSystemService(NotificationManager::class.java).cancel(ID_ALARM)
            stopAlarmOutput()
        }
    }

    private fun startAlarmOutput() {
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            val mp = MediaPlayer()
            mp.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            mp.setDataSource(this, uri)
            mp.isLooping = true
            mp.prepare()
            mp.start()
            player = mp
        } catch (e: Exception) { /* no sound available */ }
        try {
            getSystemService(Vibrator::class.java)?.vibrate(
                VibrationEffect.createWaveform(longArrayOf(0, 600, 300, 600, 300), 0)
            )
        } catch (e: Exception) { /* no vibrator */ }
    }

    private fun stopAlarmOutput() {
        try { player?.stop() } catch (e: Exception) { /* ignore */ }
        try { player?.release() } catch (e: Exception) { /* ignore */ }
        player = null
        try { getSystemService(Vibrator::class.java)?.cancel() } catch (e: Exception) { /* ignore */ }
    }
}
