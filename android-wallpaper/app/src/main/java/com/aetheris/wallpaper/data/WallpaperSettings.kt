package com.aetheris.wallpaper.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "aetheris_wallpaper_prefs")

enum class AppMode(val titleRu: String, val subtitleRu: String) {
    AUTO("Авто", "Текущее время, авто-свет и живое небо"),
    NOON("Полдень", "Солнце на 2/3 над горизонтом и чистый день"),
    SUNSET("Закат", "Новый уникальный закат каждый день"),
    MANUAL("Ручные настройки", "Полный контроль камеры, облаков и времени")
}

enum class ShipPreset(val titleRu: String) {
    FRIGATE("Фрегат"),
    GALLEON("Галеон"),
    CUSTOM("Свой .GLB")
}

enum class ShipQuality(val titleRu: String) {
    AUTO("Авто"),
    LOW("Низкое"),
    MEDIUM("Среднее"),
    HIGH("Высокое")
}

data class WallpaperSettings(
    val appMode: AppMode = AppMode.AUTO,
    val shipPreset: ShipPreset = ShipPreset.GALLEON,
    val shipQuality: ShipQuality = ShipQuality.AUTO,
    val customGlbUri: String? = null,
    val customGlbName: String? = null,
    val cameraPitchDeg: Float = -2.0f,
    val flightSpeed: Float = 2.5f,
    val shipSwayAmp: Float = 0.5f,
    val shipGustRocks: Int = 10,
    val lensEffect: Float = 0.45f,
    val lensBend: Float = 0.25f,
    val cloudCoverage: Float = 0.52f,
    val cloudDensity: Float = 1.0f,
    val manualHour: Float = 16.8f,
    val exposure: Float = 1.12f,
    val parallaxStrength: Float = 0.6f,
    val cachedCloudCover: Float = -1f,
    val cachedWeatherTimeMs: Long = 0L
)

class SettingsRepository(private val context: Context) {

    private object Keys {
        val APP_MODE = stringPreferencesKey("app_mode")
        val SHIP_PRESET = stringPreferencesKey("ship_preset")
        val SHIP_QUALITY = stringPreferencesKey("ship_quality")
        val CUSTOM_GLB_URI = stringPreferencesKey("custom_glb_uri")
        val CUSTOM_GLB_NAME = stringPreferencesKey("custom_glb_name")
        val CAMERA_PITCH = floatPreferencesKey("camera_pitch_deg")
        val FLIGHT_SPEED = floatPreferencesKey("flight_speed")
        val SHIP_SWAY_AMP = floatPreferencesKey("ship_sway_amp")
        val SHIP_GUST_ROCKS = intPreferencesKey("ship_gust_rocks")
        val LENS_EFFECT = floatPreferencesKey("lens_effect")
        val LENS_BEND = floatPreferencesKey("lens_bend")
        val CLOUD_COVERAGE = floatPreferencesKey("cloud_coverage")
        val CLOUD_DENSITY = floatPreferencesKey("cloud_density")
        val MANUAL_HOUR = floatPreferencesKey("manual_hour")
        val EXPOSURE = floatPreferencesKey("exposure")
        val PARALLAX_STRENGTH = floatPreferencesKey("parallax_strength")
        val CACHED_CLOUD_COVER = floatPreferencesKey("cached_cloud_cover")
        val CACHED_WEATHER_MS = longPreferencesKey("cached_weather_ms")
    }

    val settingsFlow: Flow<WallpaperSettings> = context.dataStore.data.map { prefs ->
        WallpaperSettings(
            appMode = prefs[Keys.APP_MODE]?.let { runCatching { AppMode.valueOf(it) }.getOrNull() } ?: AppMode.AUTO,
            shipPreset = prefs[Keys.SHIP_PRESET]?.let { runCatching { ShipPreset.valueOf(it) }.getOrNull() } ?: ShipPreset.GALLEON,
            shipQuality = prefs[Keys.SHIP_QUALITY]?.let { runCatching { ShipQuality.valueOf(it) }.getOrNull() } ?: ShipQuality.AUTO,
            customGlbUri = prefs[Keys.CUSTOM_GLB_URI],
            customGlbName = prefs[Keys.CUSTOM_GLB_NAME],
            cameraPitchDeg = prefs[Keys.CAMERA_PITCH] ?: -2.0f,
            flightSpeed = prefs[Keys.FLIGHT_SPEED] ?: 2.5f,
            shipSwayAmp = prefs[Keys.SHIP_SWAY_AMP] ?: 0.5f,
            shipGustRocks = prefs[Keys.SHIP_GUST_ROCKS] ?: 10,
            lensEffect = prefs[Keys.LENS_EFFECT] ?: 0.45f,
            lensBend = prefs[Keys.LENS_BEND] ?: 0.25f,
            cloudCoverage = prefs[Keys.CLOUD_COVERAGE] ?: 0.52f,
            cloudDensity = prefs[Keys.CLOUD_DENSITY] ?: 1.0f,
            manualHour = prefs[Keys.MANUAL_HOUR] ?: 16.8f,
            exposure = prefs[Keys.EXPOSURE] ?: 1.12f,
            parallaxStrength = prefs[Keys.PARALLAX_STRENGTH] ?: 0.6f,
            cachedCloudCover = prefs[Keys.CACHED_CLOUD_COVER] ?: -1f,
            cachedWeatherTimeMs = prefs[Keys.CACHED_WEATHER_MS] ?: 0L
        )
    }

    suspend fun update(transform: (WallpaperSettings) -> WallpaperSettings) {
        context.dataStore.edit { prefs ->
            val current = WallpaperSettings(
                appMode = prefs[Keys.APP_MODE]?.let { runCatching { AppMode.valueOf(it) }.getOrNull() } ?: AppMode.AUTO,
                shipPreset = prefs[Keys.SHIP_PRESET]?.let { runCatching { ShipPreset.valueOf(it) }.getOrNull() } ?: ShipPreset.GALLEON,
                shipQuality = prefs[Keys.SHIP_QUALITY]?.let { runCatching { ShipQuality.valueOf(it) }.getOrNull() } ?: ShipQuality.AUTO,
                customGlbUri = prefs[Keys.CUSTOM_GLB_URI],
                customGlbName = prefs[Keys.CUSTOM_GLB_NAME],
                cameraPitchDeg = prefs[Keys.CAMERA_PITCH] ?: -2.0f,
                flightSpeed = prefs[Keys.FLIGHT_SPEED] ?: 2.5f,
                shipSwayAmp = prefs[Keys.SHIP_SWAY_AMP] ?: 0.5f,
                shipGustRocks = prefs[Keys.SHIP_GUST_ROCKS] ?: 10,
                lensEffect = prefs[Keys.LENS_EFFECT] ?: 0.45f,
                lensBend = prefs[Keys.LENS_BEND] ?: 0.25f,
                cloudCoverage = prefs[Keys.CLOUD_COVERAGE] ?: 0.52f,
                cloudDensity = prefs[Keys.CLOUD_DENSITY] ?: 1.0f,
                manualHour = prefs[Keys.MANUAL_HOUR] ?: 16.8f,
                exposure = prefs[Keys.EXPOSURE] ?: 1.12f,
                parallaxStrength = prefs[Keys.PARALLAX_STRENGTH] ?: 0.6f,
                cachedCloudCover = prefs[Keys.CACHED_CLOUD_COVER] ?: -1f,
                cachedWeatherTimeMs = prefs[Keys.CACHED_WEATHER_MS] ?: 0L
            )
            val next = transform(current)
            prefs[Keys.APP_MODE] = next.appMode.name
            prefs[Keys.SHIP_PRESET] = next.shipPreset.name
            prefs[Keys.SHIP_QUALITY] = next.shipQuality.name
            if (next.customGlbUri != null) prefs[Keys.CUSTOM_GLB_URI] = next.customGlbUri else prefs.remove(Keys.CUSTOM_GLB_URI)
            if (next.customGlbName != null) prefs[Keys.CUSTOM_GLB_NAME] = next.customGlbName else prefs.remove(Keys.CUSTOM_GLB_NAME)
            prefs[Keys.CAMERA_PITCH] = next.cameraPitchDeg
            prefs[Keys.FLIGHT_SPEED] = next.flightSpeed
            prefs[Keys.SHIP_SWAY_AMP] = next.shipSwayAmp
            prefs[Keys.SHIP_GUST_ROCKS] = next.shipGustRocks
            prefs[Keys.LENS_EFFECT] = next.lensEffect
            prefs[Keys.LENS_BEND] = next.lensBend
            prefs[Keys.CLOUD_COVERAGE] = next.cloudCoverage
            prefs[Keys.CLOUD_DENSITY] = next.cloudDensity
            prefs[Keys.MANUAL_HOUR] = next.manualHour
            prefs[Keys.EXPOSURE] = next.exposure
            prefs[Keys.PARALLAX_STRENGTH] = next.parallaxStrength
            prefs[Keys.CACHED_CLOUD_COVER] = next.cachedCloudCover
            prefs[Keys.CACHED_WEATHER_MS] = next.cachedWeatherTimeMs
        }
    }
}

class WeatherSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        try {
            val url = URL("https://api.open-meteo.com/v1/forecast?latitude=55.75&longitude=37.62&current=cloud_cover")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = 5000
                readTimeout = 5000
                requestMethod = "GET"
            }
            if (conn.responseCode == HttpURLConnection.HTTP_OK) {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val cloudPct = JSONObject(body).getJSONObject("current").getDouble("cloud_cover").toFloat()
                val mappedCoverage = (0.34f + (cloudPct / 100f) * 0.44f).coerceIn(0.32f, 0.82f)
                SettingsRepository(applicationContext).update {
                    it.copy(
                        cachedCloudCover = mappedCoverage,
                        cachedWeatherTimeMs = System.currentTimeMillis()
                    )
                }
            }
            conn.disconnect()
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }

    companion object {
        private const val WORK_NAME = "aetheris_weather_sync"

        fun schedule(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .setRequiresBatteryNotLow(true)
                .build()
            val req = PeriodicWorkRequestBuilder<WeatherSyncWorker>(4, TimeUnit.HOURS)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }
    }
}
