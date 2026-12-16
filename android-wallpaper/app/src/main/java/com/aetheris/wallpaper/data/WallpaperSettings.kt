package com.aetheris.wallpaper.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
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
    AUTO("Авто", "Текущее время, авто-свет и живая погода"),
    NOON("Полдень", "Солнце на 2/3 над горизонтом и чистый день"),
    SUNSET("Закат", "Живой закат с переключением палитр"),
    NIGHT("Август. ночь", "Звёздное небо, Млечный Путь и Луна"),
    DEMO_SUNSET("Демо закат", "Ускоренный 18-секундный цикл заката"),
    MANUAL("Вручную", "Полный контроль времени, облаков и корабля")
}

enum class SunsetStyle(
    val titleRu: String,
    val swatchHex: Long
) {
    AUTO("Авто закат", 0xFFFBBF24L),
    AMBER_GOLD("Янтарный", 0xFFF5A623L),
    CRIMSON_HORIZON("Багровый", 0xFFE24A33L),
    ROSE_VIOLET("Розовый", 0xFFE87EA1L),
    VOLCANIC_MAGENTA("Маджента", 0xFFC94BB8L),
    NORDIC_COPPER("Медный", 0xFFD48C66L)
}

enum class CameraMode(
    val titleRu: String,
    val targetAltitude: Float,
    val targetPitchDeg: Float,
    val speedMultiplier: Float
) {
    SKIM("Над пиками", 2750f, -2.0f, 1.15f),
    CRUISE("Полёт", 4150f, -5.5f, 1.0f),
    STRATOSPHERE("Стратосфера", 5800f, -12.6f, 0.85f)
}

enum class FlightDirection(val titleRu: String) {
    CELESTIAL("Солнце и Луна"),
    SUN("На солнце"),
    MOON("На луну"),
    CARDINAL("Сторона света"),
    FREE("Свободно")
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

enum class WallpaperScrollMode(val titleRu: String) {
    FIXED("Один экран"),
    PANORAMA("Несколько столов")
}

data class WallpaperSettings(
    val appMode: AppMode = AppMode.AUTO,
    val sunsetStyle: SunsetStyle = SunsetStyle.AUTO,
    val cameraMode: CameraMode = CameraMode.SKIM,
    val flightDirection: FlightDirection = FlightDirection.CELESTIAL,
    val flightCardinalDeg: Float = 0f,
    val manualHeadingDeg: Float = 180f,
    val shipEnabled: Boolean = true,
    val shipPreset: ShipPreset = ShipPreset.FRIGATE,
    val shipQuality: ShipQuality = ShipQuality.AUTO,
    val customGlbUri: String? = null,
    val customGlbName: String? = null,
    val cameraPitchDeg: Float = -2.0f,
    val flightSpeed: Float = 2.5f,
    val shipSpeed: Float = 1.0f,
    val shipSwayAmp: Float = 0.5f,
    val shipSurgeAmp: Float = 1.0f,
    val shipGustRocks: Int = 10,
    val shipModelScale: Float = 1.0f,
    val shipModelYawDeg: Int = 0,
    val lensEffect: Float = 0.45f,
    val lensBend: Float = 0.25f,
    val cloudCoverage: Float = 0.42f,
    val autoEvolve: Boolean = true,
    val cloudDensity: Float = 1.0f,
    val manualHour: Float = 17.75f,
    val exposure: Float = 1.0f,
    val parallaxStrength: Float = 0.6f,
    val sceneZoomScale: Float = 1.0f,
    val sceneVerticalOffset: Float = 0.0f,
    val scrollMode: WallpaperScrollMode = WallpaperScrollMode.PANORAMA,
    val screenCount: Int = 3,
    val homeScreenIndex: Int = 1,
    val scrollSpanDeg: Float = 75f,
    val scrollReverse: Boolean = false,
    val detectedScreenCount: Int = 0,
    val cachedCloudCover: Float = -1f,
    val cachedWeatherTimeMs: Long = 0L,
    val cachedRecommendedSunset: SunsetStyle = SunsetStyle.AMBER_GOLD
)

class SettingsRepository(private val context: Context) {

    private object Keys {
        val APP_MODE = stringPreferencesKey("app_mode")
        val SUNSET_STYLE = stringPreferencesKey("sunset_style")
        val CAMERA_MODE = stringPreferencesKey("camera_mode")
        val FLIGHT_DIRECTION = stringPreferencesKey("flight_direction")
        val FLIGHT_CARDINAL_DEG = floatPreferencesKey("flight_cardinal_deg")
        val MANUAL_HEADING_DEG = floatPreferencesKey("manual_heading_deg")
        val SHIP_ENABLED = booleanPreferencesKey("ship_enabled")
        val SHIP_PRESET = stringPreferencesKey("ship_preset")
        val SHIP_QUALITY = stringPreferencesKey("ship_quality")
        val CUSTOM_GLB_URI = stringPreferencesKey("custom_glb_uri")
        val CUSTOM_GLB_NAME = stringPreferencesKey("custom_glb_name")
        val CAMERA_PITCH = floatPreferencesKey("camera_pitch_deg")
        val FLIGHT_SPEED = floatPreferencesKey("flight_speed")
        val SHIP_SPEED = floatPreferencesKey("ship_speed")
        val SHIP_SWAY_AMP = floatPreferencesKey("ship_sway_amp")
        val SHIP_SURGE_AMP = floatPreferencesKey("ship_surge_amp")
        val SHIP_GUST_ROCKS = intPreferencesKey("ship_gust_rocks")
        val SHIP_MODEL_SCALE = floatPreferencesKey("ship_model_scale")
        val SHIP_MODEL_YAW_DEG = intPreferencesKey("ship_model_yaw_deg")
        val LENS_EFFECT = floatPreferencesKey("lens_effect")
        val LENS_BEND = floatPreferencesKey("lens_bend")
        val CLOUD_COVERAGE = floatPreferencesKey("cloud_coverage")
        val AUTO_EVOLVE = booleanPreferencesKey("auto_evolve")
        val CLOUD_DENSITY = floatPreferencesKey("cloud_density")
        val MANUAL_HOUR = floatPreferencesKey("manual_hour")
        val EXPOSURE = floatPreferencesKey("exposure")
        val PARALLAX_STRENGTH = floatPreferencesKey("parallax_strength")
        val SCENE_ZOOM_SCALE = floatPreferencesKey("scene_zoom_scale")
        val SCENE_VERTICAL_OFFSET = floatPreferencesKey("scene_vertical_offset")
        val SCROLL_MODE = stringPreferencesKey("scroll_mode")
        val SCREEN_COUNT = intPreferencesKey("screen_count")
        val HOME_SCREEN_INDEX = intPreferencesKey("home_screen_index")
        val SCROLL_SPAN_DEG = floatPreferencesKey("scroll_span_deg")
        val SCROLL_REVERSE = booleanPreferencesKey("scroll_reverse")
        val DETECTED_SCREEN_COUNT = intPreferencesKey("detected_screen_count")
        val CACHED_CLOUD_COVER = floatPreferencesKey("cached_cloud_cover")
        val CACHED_WEATHER_MS = longPreferencesKey("cached_weather_ms")
        val CACHED_RECOMMENDED_SUNSET = stringPreferencesKey("cached_recommended_sunset")
    }

    private fun decode(prefs: Preferences): WallpaperSettings = WallpaperSettings(
        appMode = prefs[Keys.APP_MODE]?.let { runCatching { AppMode.valueOf(it) }.getOrNull() } ?: AppMode.AUTO,
        sunsetStyle = prefs[Keys.SUNSET_STYLE]?.let { runCatching { SunsetStyle.valueOf(it) }.getOrNull() } ?: SunsetStyle.AUTO,
        cameraMode = prefs[Keys.CAMERA_MODE]?.let { runCatching { CameraMode.valueOf(it) }.getOrNull() } ?: CameraMode.SKIM,
        flightDirection = prefs[Keys.FLIGHT_DIRECTION]?.let { runCatching { FlightDirection.valueOf(it) }.getOrNull() } ?: FlightDirection.CELESTIAL,
        flightCardinalDeg = prefs[Keys.FLIGHT_CARDINAL_DEG] ?: 0f,
        manualHeadingDeg = prefs[Keys.MANUAL_HEADING_DEG] ?: 180f,
        shipEnabled = prefs[Keys.SHIP_ENABLED] ?: true,
        shipPreset = prefs[Keys.SHIP_PRESET]?.let { runCatching { ShipPreset.valueOf(it) }.getOrNull() } ?: ShipPreset.FRIGATE,
        shipQuality = prefs[Keys.SHIP_QUALITY]?.let { runCatching { ShipQuality.valueOf(it) }.getOrNull() } ?: ShipQuality.AUTO,
        customGlbUri = prefs[Keys.CUSTOM_GLB_URI],
        customGlbName = prefs[Keys.CUSTOM_GLB_NAME],
        cameraPitchDeg = prefs[Keys.CAMERA_PITCH] ?: -2.0f,
        flightSpeed = prefs[Keys.FLIGHT_SPEED] ?: 2.5f,
        shipSpeed = prefs[Keys.SHIP_SPEED] ?: 1.0f,
        shipSwayAmp = prefs[Keys.SHIP_SWAY_AMP] ?: 0.5f,
        shipSurgeAmp = prefs[Keys.SHIP_SURGE_AMP] ?: 1.0f,
        shipGustRocks = prefs[Keys.SHIP_GUST_ROCKS] ?: 10,
        shipModelScale = prefs[Keys.SHIP_MODEL_SCALE] ?: 1.0f,
        shipModelYawDeg = prefs[Keys.SHIP_MODEL_YAW_DEG] ?: 0,
        lensEffect = prefs[Keys.LENS_EFFECT] ?: 0.45f,
        lensBend = prefs[Keys.LENS_BEND] ?: 0.25f,
        cloudCoverage = prefs[Keys.CLOUD_COVERAGE] ?: 0.42f,
        autoEvolve = prefs[Keys.AUTO_EVOLVE] ?: true,
        cloudDensity = prefs[Keys.CLOUD_DENSITY] ?: 1.0f,
        manualHour = prefs[Keys.MANUAL_HOUR] ?: 17.75f,
        exposure = prefs[Keys.EXPOSURE] ?: 1.0f,
        parallaxStrength = prefs[Keys.PARALLAX_STRENGTH] ?: 0.6f,
        sceneZoomScale = (prefs[Keys.SCENE_ZOOM_SCALE] ?: 1.0f).coerceIn(0.50f, 1.50f),
        sceneVerticalOffset = (prefs[Keys.SCENE_VERTICAL_OFFSET] ?: 0.0f).coerceIn(-1.0f, 1.0f),
        scrollMode = prefs[Keys.SCROLL_MODE]?.let { runCatching { WallpaperScrollMode.valueOf(it) }.getOrNull() }
            ?: WallpaperScrollMode.PANORAMA,
        screenCount = (prefs[Keys.SCREEN_COUNT] ?: 3).coerceIn(2, 9),
        homeScreenIndex = (prefs[Keys.HOME_SCREEN_INDEX] ?: 1).coerceIn(1, (prefs[Keys.SCREEN_COUNT] ?: 3).coerceIn(2, 9)),
        scrollSpanDeg = (prefs[Keys.SCROLL_SPAN_DEG] ?: 75f).coerceIn(20f, 180f),
        scrollReverse = prefs[Keys.SCROLL_REVERSE] ?: false,
        detectedScreenCount = (prefs[Keys.DETECTED_SCREEN_COUNT] ?: 0).coerceIn(0, 12),
        cachedCloudCover = prefs[Keys.CACHED_CLOUD_COVER] ?: -1f,
        cachedWeatherTimeMs = prefs[Keys.CACHED_WEATHER_MS] ?: 0L,
        cachedRecommendedSunset = prefs[Keys.CACHED_RECOMMENDED_SUNSET]?.let {
            runCatching { SunsetStyle.valueOf(it) }.getOrNull()
        } ?: SunsetStyle.AMBER_GOLD
    )

    val settingsFlow: Flow<WallpaperSettings> = context.dataStore.data.map(::decode)

    suspend fun setDetectedScreenCount(count: Int) {
        context.dataStore.edit { it[Keys.DETECTED_SCREEN_COUNT] = count.coerceIn(1, 12) }
    }

    suspend fun update(transform: (WallpaperSettings) -> WallpaperSettings) {
        context.dataStore.edit { prefs ->
            val current = decode(prefs)
            val next = transform(current)
            val clampedScreens = next.screenCount.coerceIn(2, 9)
            val clampedHome = next.homeScreenIndex.coerceIn(1, clampedScreens)
            prefs[Keys.APP_MODE] = next.appMode.name
            prefs[Keys.SUNSET_STYLE] = next.sunsetStyle.name
            prefs[Keys.CAMERA_MODE] = next.cameraMode.name
            prefs[Keys.FLIGHT_DIRECTION] = next.flightDirection.name
            prefs[Keys.FLIGHT_CARDINAL_DEG] = next.flightCardinalDeg
            prefs[Keys.MANUAL_HEADING_DEG] = next.manualHeadingDeg
            prefs[Keys.SHIP_ENABLED] = next.shipEnabled
            prefs[Keys.SHIP_PRESET] = next.shipPreset.name
            prefs[Keys.SHIP_QUALITY] = next.shipQuality.name
            if (next.customGlbUri != null) prefs[Keys.CUSTOM_GLB_URI] = next.customGlbUri else prefs.remove(Keys.CUSTOM_GLB_URI)
            if (next.customGlbName != null) prefs[Keys.CUSTOM_GLB_NAME] = next.customGlbName else prefs.remove(Keys.CUSTOM_GLB_NAME)
            prefs[Keys.CAMERA_PITCH] = next.cameraPitchDeg
            prefs[Keys.FLIGHT_SPEED] = next.flightSpeed
            prefs[Keys.SHIP_SPEED] = next.shipSpeed
            prefs[Keys.SHIP_SWAY_AMP] = next.shipSwayAmp
            prefs[Keys.SHIP_SURGE_AMP] = next.shipSurgeAmp
            prefs[Keys.SHIP_GUST_ROCKS] = next.shipGustRocks
            prefs[Keys.SHIP_MODEL_SCALE] = next.shipModelScale
            prefs[Keys.SHIP_MODEL_YAW_DEG] = next.shipModelYawDeg
            prefs[Keys.LENS_EFFECT] = next.lensEffect
            prefs[Keys.LENS_BEND] = next.lensBend
            prefs[Keys.CLOUD_COVERAGE] = next.cloudCoverage
            prefs[Keys.AUTO_EVOLVE] = next.autoEvolve
            prefs[Keys.CLOUD_DENSITY] = next.cloudDensity
            prefs[Keys.MANUAL_HOUR] = next.manualHour
            prefs[Keys.EXPOSURE] = next.exposure
            prefs[Keys.PARALLAX_STRENGTH] = next.parallaxStrength
            prefs[Keys.SCENE_ZOOM_SCALE] = next.sceneZoomScale.coerceIn(0.50f, 1.50f)
            prefs[Keys.SCENE_VERTICAL_OFFSET] = next.sceneVerticalOffset.coerceIn(-1.0f, 1.0f)
            prefs[Keys.SCROLL_MODE] = next.scrollMode.name
            prefs[Keys.SCREEN_COUNT] = clampedScreens
            prefs[Keys.HOME_SCREEN_INDEX] = clampedHome
            prefs[Keys.SCROLL_SPAN_DEG] = next.scrollSpanDeg.coerceIn(20f, 180f)
            prefs[Keys.SCROLL_REVERSE] = next.scrollReverse
            prefs[Keys.CACHED_CLOUD_COVER] = next.cachedCloudCover
            prefs[Keys.CACHED_WEATHER_MS] = next.cachedWeatherTimeMs
            prefs[Keys.CACHED_RECOMMENDED_SUNSET] = next.cachedRecommendedSunset.name
        }
    }
}

class WeatherSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        try {
            val url = URL("https://api.open-meteo.com/v1/forecast?latitude=55.75&longitude=37.62&current=cloud_cover,weather_code")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = 5000
                readTimeout = 5000
                requestMethod = "GET"
            }
            if (conn.responseCode == HttpURLConnection.HTTP_OK) {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val current = JSONObject(body).getJSONObject("current")
                val cloudPct = current.getDouble("cloud_cover").toFloat()
                val weatherCode = current.optInt("weather_code", 0)
                val mappedCoverage = (0.28f + (cloudPct / 100f) * 0.48f).coerceIn(0.28f, 0.80f)
                val recStyle = when {
                    weatherCode >= 95 -> SunsetStyle.VOLCANIC_MAGENTA
                    weatherCode in 51..86 -> SunsetStyle.ROSE_VIOLET
                    cloudPct > 70f -> SunsetStyle.CRIMSON_HORIZON
                    cloudPct < 25f -> SunsetStyle.NORDIC_COPPER
                    else -> SunsetStyle.AMBER_GOLD
                }
                SettingsRepository(applicationContext).update {
                    it.copy(
                        cachedCloudCover = mappedCoverage,
                        cachedWeatherTimeMs = System.currentTimeMillis(),
                        cachedRecommendedSunset = recStyle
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
