package com.aetheris.wallpaper.engine

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.PowerManager
import com.aetheris.wallpaper.data.ShipQuality
import java.util.Locale

data class ResolvedDeviceProfile(
    val effectiveQuality: ShipQuality,
    val targetFps: Int,
    val cloudScale: Float,
    val raymarchSteps: Int,
    val shipScale: Float,
    val lanternCount: Int,
    val cloudQualityFloat: Float,
    val gpuName: String,
    val totalRamGb: Float,
    val powerSaveActive: Boolean,
    val thermalThrottled: Boolean
)

class DeviceGovernor(private val context: Context) {

    private var cachedRenderer: String = "Adreno / Mali GPU"
    private val totalRamGb: Float by lazy {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        mi.totalMem / (1024f * 1024f * 1024f)
    }

    fun updateGpuInfo(glRenderer: String?) {
        if (!glRenderer.isNullOrBlank()) {
            cachedRenderer = glRenderer
        }
    }

    fun resolve(requestedQuality: ShipQuality): ResolvedDeviceProfile {
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val powerSave = pm.isPowerSaveMode
        val thermal = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            pm.currentThermalStatus >= PowerManager.THERMAL_STATUS_MODERATE
        } else {
            false
        }

        val detectedTier = detectHardwareTier(cachedRenderer, totalRamGb)
        var effective = if (requestedQuality == ShipQuality.AUTO) detectedTier else requestedQuality

        // Step down one tier if battery saver or device thermal throttling is active during AUTO
        if (requestedQuality == ShipQuality.AUTO && (powerSave || thermal)) {
            effective = when (effective) {
                ShipQuality.HIGH -> ShipQuality.MEDIUM
                ShipQuality.MEDIUM -> ShipQuality.LOW
                else -> ShipQuality.LOW
            }
        }

        val baseProfile = when (effective) {
            ShipQuality.LOW -> ResolvedDeviceProfile(
                effectiveQuality = ShipQuality.LOW,
                targetFps = 30,
                cloudScale = 0.28f,
                raymarchSteps = 24,
                shipScale = 0.68f,
                lanternCount = 0,
                cloudQualityFloat = 0f,
                gpuName = cachedRenderer,
                totalRamGb = totalRamGb,
                powerSaveActive = powerSave,
                thermalThrottled = thermal
            )
            ShipQuality.MEDIUM -> ResolvedDeviceProfile(
                effectiveQuality = ShipQuality.MEDIUM,
                targetFps = 30,
                cloudScale = 0.34f,
                raymarchSteps = 32,
                shipScale = 0.78f,
                lanternCount = 1,
                cloudQualityFloat = 1f,
                gpuName = cachedRenderer,
                totalRamGb = totalRamGb,
                powerSaveActive = powerSave,
                thermalThrottled = thermal
            )
            ShipQuality.HIGH, ShipQuality.AUTO -> ResolvedDeviceProfile(
                effectiveQuality = ShipQuality.HIGH,
                targetFps = 60,
                cloudScale = 0.40f,
                raymarchSteps = 40,
                shipScale = 0.88f,
                lanternCount = 2,
                cloudQualityFloat = 2f,
                gpuName = cachedRenderer,
                totalRamGb = totalRamGb,
                powerSaveActive = powerSave,
                thermalThrottled = thermal
            )
        }

        // Strict FPS cap during power save or thermal pressure while keeping clean divisor cadence
        val cappedFps = when {
            powerSave -> minOf(baseProfile.targetFps, 24)
            thermal -> minOf(baseProfile.targetFps, 30)
            else -> baseProfile.targetFps
        }
        return baseProfile.copy(targetFps = cappedFps)
    }

    private fun detectHardwareTier(renderer: String, ramGb: Float): ShipQuality {
        val g = renderer.lowercase(Locale.ROOT)
        val highEndRegex = Regex("(adreno.*(720|730|735|740|750|830)|immortalis|mali-g715|mali-g720|xclipse 9[24]0)")
        val lowEndRegex = Regex("(powervr|adreno.*(5[0-3][0-9]|610)|mali-(g5[27]|t[678]))")

        return when {
            highEndRegex.containsMatchIn(g) && ramGb >= 6.5f -> ShipQuality.HIGH
            lowEndRegex.containsMatchIn(g) || ramGb < 4.2f -> ShipQuality.LOW
            ramGb >= 10.0f -> ShipQuality.HIGH
            else -> ShipQuality.MEDIUM
        }
    }
}
