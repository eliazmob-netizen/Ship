package com.aetheris.wallpaper.engine

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.display.DisplayManager
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.view.Display
import com.aetheris.wallpaper.data.ShipQuality
import java.util.Locale
import kotlin.math.roundToInt

data class ResolvedDeviceProfile(
    val effectiveQuality: ShipQuality,
    val targetFps: Int,
    val swipeYieldFps: Int,
    val cloudScale: Float,
    val maxCloudPixels: Int,
    val raymarchSteps: Int,
    val swipeRaymarchSteps: Int,
    val shipScale: Float,
    val maxScenePixels: Int,
    val lanternCount: Int,
    val cloudQualityFloat: Float,
    val gpuName: String,
    val socName: String,
    val totalRamGb: Float,
    val displayRefreshHz: Int,
    val batteryPct: Int,
    val isCharging: Boolean,
    val powerSaveActive: Boolean,
    val thermalThrottled: Boolean,
    val avgFrameMs: Float
)

/**
 * Hardware-aware closed-loop device governor.
 * Reads real SoC, GPU, RAM, display refresh rate, battery, thermal headroom, and live GPU frame times
 * with 2-second caching so zero Binder/IPC overhead occurs on frame ticks.
 */
class DeviceGovernor(private val context: Context) {

    @Volatile
    private var cachedRenderer: String = "Adreno / Mali GPU"

    private val socName: String by lazy {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !Build.SOC_MODEL.isNullOrBlank()) {
            Build.SOC_MODEL
        } else {
            Build.HARDWARE ?: Build.MODEL
        }
    }

    private val cpuCores: Int by lazy {
        Runtime.getRuntime().availableProcessors().coerceAtLeast(4)
    }

    private val totalRamGb: Float by lazy {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        mi.totalMem / (1024f * 1024f * 1024f)
    }

    @Volatile
    private var cachedDisplayHz: Int = 60

    @Volatile
    private var cachedPowerSave: Boolean = false

    @Volatile
    private var cachedThermal: Boolean = false

    @Volatile
    private var cachedThermalHeadroomWarn: Boolean = false

    @Volatile
    private var cachedBatteryPct: Int = 100

    @Volatile
    private var cachedCharging: Boolean = false

    @Volatile
    private var lastSystemPollMs: Long = 0L

    @Volatile
    private var cachedProfile: ResolvedDeviceProfile? = null

    @Volatile
    private var lastRequestedQuality: ShipQuality? = null

    // Live frame-time EMA & hysteresis step-down (0 = full, 1 = balanced, 2 = ultra-light)
    @Volatile
    private var emaFrameMs: Float = 5.0f

    @Volatile
    private var dynamicLoadTrim: Int = 0

    private var lastTrimChangeMs: Long = 0L

    fun updateGpuInfo(glRenderer: String?) {
        if (!glRenderer.isNullOrBlank() && glRenderer != cachedRenderer) {
            cachedRenderer = glRenderer
            cachedProfile = null
        }
    }

    fun reportFrameWorkMs(workMs: Float) {
        val clamped = workMs.coerceIn(0.5f, 60f)
        emaFrameMs = emaFrameMs * 0.92f + clamped * 0.08f

        val now = SystemClock.elapsedRealtime()
        if (now - lastTrimChangeMs < 3500L) return

        // Keep GPU frame time safely under ~9.5ms so 120Hz launchers (MagicOS / One UI) stay smooth without prematurely degrading clouds
        if (emaFrameMs > 9.5f && dynamicLoadTrim < 2) {
            dynamicLoadTrim++
            lastTrimChangeMs = now
            cachedProfile = null
        } else if (emaFrameMs < 5.2f && dynamicLoadTrim > 0) {
            dynamicLoadTrim--
            lastTrimChangeMs = now
            cachedProfile = null
        }
    }

    private fun refreshSystemTelemetryIfNeeded(force: Boolean = false) {
        val now = SystemClock.elapsedRealtime()
        if (!force && (now - lastSystemPollMs) < 2000L) return
        lastSystemPollMs = now

        val dm = context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
        val hz = dm?.getDisplay(Display.DEFAULT_DISPLAY)?.refreshRate?.roundToInt()?.coerceIn(60, 144) ?: 60
        cachedDisplayHz = hz

        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        cachedPowerSave = pm?.isPowerSaveMode == true
        cachedThermal = if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            pm.currentThermalStatus >= PowerManager.THERMAL_STATUS_MODERATE
        } else {
            false
        }
        cachedThermalHeadroomWarn = if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            runCatching { pm.getThermalHeadroom(5) >= 0.86f }.getOrDefault(false)
        } else {
            false
        }

        val batteryIntent = runCatching {
            context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        }.getOrNull()
        if (batteryIntent != null) {
            val level = batteryIntent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = batteryIntent.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
            if (level >= 0) {
                cachedBatteryPct = ((level * 100f) / scale).roundToInt().coerceIn(0, 100)
            }
            val status = batteryIntent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            cachedCharging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL
        }

        cachedProfile = null
    }

    fun resolve(requestedQuality: ShipQuality): ResolvedDeviceProfile {
        refreshSystemTelemetryIfNeeded()
        val prev = cachedProfile
        if (prev != null && lastRequestedQuality == requestedQuality) {
            return prev
        }

        val powerSave = cachedPowerSave
        val thermal = cachedThermal || cachedThermalHeadroomWarn
        val lowBattery = !cachedCharging && cachedBatteryPct in 1..20
        val detectedTier = detectHardwareTier(cachedRenderer, socName, totalRamGb, cpuCores)

        var effective = if (requestedQuality == ShipQuality.AUTO) detectedTier else requestedQuality

        if (requestedQuality == ShipQuality.AUTO) {
            if (powerSave || thermal || lowBattery) {
                effective = when (effective) {
                    ShipQuality.HIGH -> ShipQuality.MEDIUM
                    else -> ShipQuality.LOW
                }
            }
            if (dynamicLoadTrim >= 2 && effective == ShipQuality.HIGH) {
                effective = ShipQuality.MEDIUM
            } else if (dynamicLoadTrim >= 2 && effective == ShipQuality.MEDIUM) {
                effective = ShipQuality.LOW
            }
        }

        // Clean integer-divisor FPS aligned to screen refresh rate so launcher icons never tear or judder
        val hz = cachedDisplayHz
        val highAutoFps = when {
            hz >= 115 -> if (cachedCharging && emaFrameMs < 6.0f) 40 else 40
            hz >= 85 -> 45
            else -> if (emaFrameMs < 5.5f) 60 else 30
        }
        val medAutoFps = when {
            hz >= 115 -> 30
            hz >= 85 -> 30
            else -> 30
        }
        val lowAutoFps = if (hz >= 115) 30 else 24

        val trimMult = when {
            requestedQuality != ShipQuality.AUTO -> 1.0f
            dynamicLoadTrim == 1 -> 0.88f
            dynamicLoadTrim >= 2 -> 0.78f
            else -> 1.0f
        }

        val baseProfile = when (effective) {
            ShipQuality.LOW -> ResolvedDeviceProfile(
                effectiveQuality = ShipQuality.LOW,
                targetFps = lowAutoFps,
                swipeYieldFps = 15,
                cloudScale = 0.32f,
                maxCloudPixels = 140_000,
                raymarchSteps = 28,
                swipeRaymarchSteps = 20,
                shipScale = 0.64f,
                maxScenePixels = 550_000,
                lanternCount = 0,
                cloudQualityFloat = 0f,
                gpuName = cachedRenderer,
                socName = socName,
                totalRamGb = totalRamGb,
                displayRefreshHz = hz,
                batteryPct = cachedBatteryPct,
                isCharging = cachedCharging,
                powerSaveActive = powerSave,
                thermalThrottled = thermal,
                avgFrameMs = emaFrameMs
            )
            ShipQuality.MEDIUM -> ResolvedDeviceProfile(
                effectiveQuality = ShipQuality.MEDIUM,
                targetFps = medAutoFps,
                swipeYieldFps = 20,
                cloudScale = (0.38f * trimMult).coerceAtLeast(0.32f),
                maxCloudPixels = (200_000 * trimMult).roundToInt(),
                raymarchSteps = (36 * trimMult).roundToInt().coerceAtLeast(28),
                swipeRaymarchSteps = 24,
                shipScale = 0.74f,
                maxScenePixels = 850_000,
                lanternCount = 1,
                cloudQualityFloat = 1f,
                gpuName = cachedRenderer,
                socName = socName,
                totalRamGb = totalRamGb,
                displayRefreshHz = hz,
                batteryPct = cachedBatteryPct,
                isCharging = cachedCharging,
                powerSaveActive = powerSave,
                thermalThrottled = thermal,
                avgFrameMs = emaFrameMs
            )
            ShipQuality.HIGH, ShipQuality.AUTO -> ResolvedDeviceProfile(
                effectiveQuality = ShipQuality.HIGH,
                targetFps = if (requestedQuality == ShipQuality.HIGH) 60 else highAutoFps,
                swipeYieldFps = 20,
                cloudScale = (0.44f * trimMult).coerceAtLeast(0.36f),
                maxCloudPixels = (280_000 * trimMult).roundToInt(),
                raymarchSteps = (46 * trimMult).roundToInt().coerceAtLeast(34),
                swipeRaymarchSteps = 30,
                shipScale = 0.80f,
                maxScenePixels = 1_150_000,
                lanternCount = 2,
                cloudQualityFloat = 2f,
                gpuName = cachedRenderer,
                socName = socName,
                totalRamGb = totalRamGb,
                displayRefreshHz = hz,
                batteryPct = cachedBatteryPct,
                isCharging = cachedCharging,
                powerSaveActive = powerSave,
                thermalThrottled = thermal,
                avgFrameMs = emaFrameMs
            )
        }

        val cappedFps = when {
            powerSave -> minOf(baseProfile.targetFps, 24)
            thermal -> minOf(baseProfile.targetFps, 30)
            lowBattery -> minOf(baseProfile.targetFps, 30)
            else -> baseProfile.targetFps
        }

        val resolved = baseProfile.copy(targetFps = cappedFps)
        cachedProfile = resolved
        lastRequestedQuality = requestedQuality
        return resolved
    }

    private fun detectHardwareTier(renderer: String, soc: String, ramGb: Float, cores: Int): ShipQuality {
        val g = "$renderer $soc".lowercase(Locale.ROOT)
        val highEndRegex = Regex("(adreno.*(720|730|735|740|750|830)|immortalis|mali-g715|mali-g720|xclipse 9[24]0|sm8[4567]50|mt698[59]|tensor g[34])")
        val midHighRegex = Regex("(adreno.*(650|660|680|710)|mali-g7[78]|mali-g61[05]|sm7[456]75|mt689[57])")
        val lowEndRegex = Regex("(powervr|adreno.*(5[0-3][0-9]|61[089])|mali-(g5[27]|t[678]))")

        return when {
            highEndRegex.containsMatchIn(g) && ramGb >= 6.5f -> ShipQuality.HIGH
            lowEndRegex.containsMatchIn(g) || ramGb < 4.2f || cores <= 4 -> ShipQuality.LOW
            midHighRegex.containsMatchIn(g) || ramGb >= 10.0f -> ShipQuality.MEDIUM
            else -> ShipQuality.MEDIUM
        }
    }
}
