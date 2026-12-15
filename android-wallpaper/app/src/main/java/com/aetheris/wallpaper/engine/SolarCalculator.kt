package com.aetheris.wallpaper.engine

import com.aetheris.wallpaper.data.AppMode
import com.aetheris.wallpaper.data.CameraMode
import com.aetheris.wallpaper.data.SunsetStyle
import java.time.LocalDate
import java.time.LocalTime
import kotlin.math.PI
import kotlin.math.acos
import kotlin.math.asin
import kotlin.math.atan
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

data class SunsetPalette(
    val style: SunsetStyle,
    val name: String,
    val primary: Vec3,
    val secondary: Vec3,
    val zenith: Vec3,
    val horizon: Vec3,
    val beamIntensity: Float,
    val aerosol: Float
)

data class DailySunsetConfig(
    val style: SunsetStyle,
    val elevationDeg: Float,
    val azimuthDeg: Float,
    val hour: Float
)

data class SolarState(
    val sunDir: Vec3,
    val moonDir: Vec3,
    val sunAzimuthDeg: Float,
    val elevationDeg: Float,
    val moonAzimuthDeg: Float,
    val moonElevationDeg: Float,
    val sunIntensity: Float,
    val sunsetWeight: Float,
    val nightWeight: Float,
    val autoExposure: Float,
    val solarHour: Float
)

object SolarCalculator {

    val PALETTES: List<SunsetPalette> = listOf(
        SunsetPalette(
            style = SunsetStyle.AMBER_GOLD,
            name = "Янтарный",
            primary = Vec3(1.48f, 0.84f, 0.34f),
            secondary = Vec3(1.28f, 0.68f, 0.42f),
            zenith = Vec3(0.16f, 0.34f, 0.72f),
            horizon = Vec3(1.45f, 0.78f, 0.28f),
            beamIntensity = 1.25f,
            aerosol = 1.0f
        ),
        SunsetPalette(
            style = SunsetStyle.CRIMSON_HORIZON,
            name = "Багровый",
            primary = Vec3(1.62f, 0.46f, 0.22f),
            secondary = Vec3(1.26f, 0.38f, 0.44f),
            zenith = Vec3(0.14f, 0.20f, 0.56f),
            horizon = Vec3(1.58f, 0.38f, 0.16f),
            beamIntensity = 1.38f,
            aerosol = 1.32f
        ),
        SunsetPalette(
            style = SunsetStyle.ROSE_VIOLET,
            name = "Розовый",
            primary = Vec3(1.42f, 0.72f, 0.74f),
            secondary = Vec3(1.18f, 0.58f, 0.88f),
            zenith = Vec3(0.22f, 0.28f, 0.68f),
            horizon = Vec3(1.38f, 0.62f, 0.64f),
            beamIntensity = 1.12f,
            aerosol = 1.05f
        ),
        SunsetPalette(
            style = SunsetStyle.VOLCANIC_MAGENTA,
            name = "Маджента",
            primary = Vec3(1.48f, 0.54f, 0.82f),
            secondary = Vec3(1.12f, 0.42f, 1.05f),
            zenith = Vec3(0.20f, 0.18f, 0.58f),
            horizon = Vec3(1.44f, 0.44f, 0.72f),
            beamIntensity = 1.45f,
            aerosol = 1.38f
        ),
        SunsetPalette(
            style = SunsetStyle.NORDIC_COPPER,
            name = "Медный",
            primary = Vec3(1.34f, 0.78f, 0.54f),
            secondary = Vec3(0.96f, 0.76f, 0.80f),
            zenith = Vec3(0.14f, 0.38f, 0.66f),
            horizon = Vec3(1.24f, 0.72f, 0.48f),
            beamIntensity = 1.08f,
            aerosol = 0.82f
        )
    )

    private fun fnvHash(seed: String): Long {
        var h = 2166136261L
        for (ch in seed) {
            h = (h xor ch.code.toLong()) * 16777619L
        }
        return h and 0xFFFFFFFFL
    }

    fun getPalette(style: SunsetStyle): SunsetPalette =
        PALETTES.firstOrNull { it.style == style } ?: PALETTES[0]

    fun resolveActivePalette(
        requested: SunsetStyle,
        appMode: AppMode,
        recommended: SunsetStyle,
        daily: DailySunsetConfig
    ): SunsetPalette {
        val targetStyle = when {
            requested != SunsetStyle.AUTO -> requested
            appMode == AppMode.SUNSET -> daily.style
            else -> recommended
        }
        return getPalette(targetStyle)
    }

    fun getCurrentLocalHour(): Float {
        val now = LocalTime.now()
        return now.hour + now.minute / 60f + now.second / 3600f
    }

    /**
     * Exact port of web solarTime.ts computeSolarPosition.
     */
    fun computeSolarPosition(
        hour: Float,
        latitudeDeg: Float = 48.0f,
        date: LocalDate = LocalDate.now()
    ): Triple<Float, Float, Float> {
        val normalizedHour = ((hour % 24f) + 24f) % 24f
        val doy = date.dayOfYear

        val declRad = Math.toRadians(23.44 * sin((2.0 * PI / 365.0) * (doy - 81))).toFloat()
        val latRad = Math.toRadians(latitudeDeg.coerceIn(-62f, 62f).toDouble()).toFloat()
        val hourAngleRad = Math.toRadians(((normalizedHour - 12f) * 15f).toDouble()).toFloat()

        val sinEl = (sin(latRad) * sin(declRad) + cos(latRad) * cos(declRad) * cos(hourAngleRad)).coerceIn(-1f, 1f)
        val elRad = asin(sinEl)
        val elevationDeg = Math.toDegrees(elRad.toDouble()).toFloat()

        val cosEl = max(cos(elRad), 1e-4f)
        val cosAz = ((sin(declRad) - sin(latRad) * sinEl) / (cos(latRad) * cosEl)).coerceIn(-1f, 1f)
        var azDeg = Math.toDegrees(acos(cosAz.toDouble())).toFloat()
        if (hourAngleRad > 0f) {
            azDeg = 360f - azDeg
        }
        return Triple(elevationDeg, azDeg, normalizedHour)
    }

    fun findSolarTimeForElevation(
        targetElevationDeg: Float,
        latitudeDeg: Float = 48.0f,
        date: LocalDate = LocalDate.now()
    ): Triple<Float, Float, Float> {
        val (noonEl, noonAz, _) = computeSolarPosition(12.0f, latitudeDeg, date)
        if (noonEl <= targetElevationDeg) {
            return Triple(targetElevationDeg, noonAz, 12.0f)
        }
        var lo = 12.0f
        var hi = 21.0f
        for (i in 0 until 20) {
            val mid = (lo + hi) * 0.5f
            val (el, _, _) = computeSolarPosition(mid, latitudeDeg, date)
            if (el > targetElevationDeg) lo = mid else hi = mid
        }
        val bestHour = (lo + hi) * 0.5f
        val (_, solvedAz, solvedHour) = computeSolarPosition(bestHour, latitudeDeg, date)
        return Triple(targetElevationDeg, solvedAz, solvedHour)
    }

    /**
     * Always places the sun in the dramatic low golden band (+1.1..+6.8 deg above the cloud sea)
     * regardless of winter/summer date, avoiding winter 17:30 nightfall.
     */
    fun getDailySunsetConfig(
        latitudeDeg: Float = 48.0f,
        date: LocalDate = LocalDate.now()
    ): DailySunsetConfig {
        val key = date.toString()
        val h1 = fnvHash(key)
        val h2 = fnvHash("$key-elev")
        val h3 = fnvHash("$key-az")

        val styles = PALETTES
        val picked = styles[(h1 % styles.size.toLong()).toInt()]
        val elevT = (h2 % 1000L) / 1000f
        val azT = (h3 % 1000L) / 1000f

        val elevationDeg = 1.1f + elevT * 5.7f
        val hour = 17.6f + (1f - elevT) * 1.65f
        val (_, azDeg, _) = computeSolarPosition(hour, latitudeDeg, date)
        val finalAz = (azDeg + (azT - 0.5f) * 28f + 360f) % 360f

        return DailySunsetConfig(
            style = picked.style,
            elevationDeg = elevationDeg,
            azimuthDeg = finalAz,
            hour = hour
        )
    }

    fun computeDemoSunsetElevation(phase01: Float, latitudeDeg: Float = 46.0f): Triple<Float, Float, Float> {
        val p = ((phase01 % 1f) + 1f) % 1f
        val smooth = p * p * (3f - 2f * p)
        val elevationDeg = 16.0f - smooth * 18.8f // +16 deg -> -2.8 deg
        val hour = 16.4f + smooth * 3.4f
        val (_, azDeg, _) = computeSolarPosition(hour, latitudeDeg)
        return Triple(elevationDeg, azDeg, hour)
    }

    fun computeScreenFramedSunElevation(
        cameraPitchDeg: Float,
        tanHalfFov: Float,
        lensEffect: Float = 0.45f,
        lensBend: Float = 0.25f
    ): Float {
        val horizonNdcY = -0.18f
        val topNdcY = 1.0f
        val targetNdcY = horizonNdcY + (topNdcY - horizonNdcY) * (2f / 3f)
        val rectOffsetDeg = Math.toDegrees(atan((targetNdcY * tanHalfFov).toDouble())).toFloat()
        val rawDeg = cameraPitchDeg + rectOffsetDeg
        val bendComp = (lensEffect * lensBend) * 1.8f
        return (rawDeg + bendComp).coerceIn(12.0f, 38.0f)
    }

    /**
     * Unified Azimuth+Elevation -> World Direction helper used identically by Sun, Moon & Camera.
     * Forward=+Z at az=0, Clockwise azimuth around Y.
     */
    fun dirFromAzEl(azDeg: Float, elDeg: Float): Vec3 {
        val azRad = Math.toRadians(azDeg.toDouble()).toFloat()
        val elRad = Math.toRadians(elDeg.toDouble()).toFloat()
        val cosEl = cos(elRad)
        return Vec3(
            sin(azRad) * cosEl,
            sin(elRad),
            cos(azRad) * cosEl
        ).normalized()
    }

    fun computeSolarState(
        appMode: AppMode,
        cameraMode: CameraMode,
        cameraPitchDeg: Float,
        tanHalfFov: Float,
        lensEffect: Float,
        lensBend: Float,
        manualHour: Float,
        demoPhase01: Float,
        dailyConfig: DailySunsetConfig,
        latitudeDeg: Float = 48.0f
    ): SolarState {
        val maxMoonEl = min(13.8f, cameraMode.targetPitchDeg + 23.5f)
        val sunElDeg: Float
        val sunAzDeg: Float
        val solarHour: Float
        val moonElDeg: Float
        val moonAzDeg: Float

        when (appMode) {
            AppMode.NIGHT -> {
                solarHour = 23.35f
                sunElDeg = -18.0f
                sunAzDeg = 25.0f
                moonElDeg = maxMoonEl
                moonAzDeg = 197.0f
            }
            AppMode.NOON -> {
                val targetElev = computeScreenFramedSunElevation(cameraPitchDeg, tanHalfFov, lensEffect, lensBend)
                val (el, az, h) = findSolarTimeForElevation(targetElev, latitudeDeg)
                sunElDeg = el
                sunAzDeg = az
                solarHour = h
                moonElDeg = -18.0f
                moonAzDeg = (az + 180f) % 360f
            }
            AppMode.SUNSET -> {
                solarHour = dailyConfig.hour
                sunElDeg = dailyConfig.elevationDeg
                sunAzDeg = dailyConfig.azimuthDeg
                moonElDeg = 4.0f
                moonAzDeg = (dailyConfig.azimuthDeg + 150f) % 360f
            }
            AppMode.DEMO_SUNSET -> {
                val (el, az, h) = computeDemoSunsetElevation(demoPhase01, 46.0f)
                sunElDeg = el
                sunAzDeg = az
                solarHour = h
                moonElDeg = (-el * 0.5f + 6.0f).coerceIn(-5.0f, maxMoonEl)
                moonAzDeg = (az + 150f) % 360f
            }
            AppMode.AUTO -> {
                val hour = getCurrentLocalHour()
                val (el, az, h) = computeSolarPosition(hour, latitudeDeg)
                sunElDeg = el
                sunAzDeg = az
                solarHour = h
                moonElDeg = (-el * 0.65f + 6.5f).coerceIn(-8.0f, maxMoonEl)
                moonAzDeg = (az + 155f) % 360f
            }
            AppMode.MANUAL -> {
                val (el, az, h) = computeSolarPosition(manualHour, latitudeDeg)
                sunElDeg = el
                sunAzDeg = az
                solarHour = h
                moonElDeg = (-el * 0.65f + 6.5f).coerceIn(-8.0f, maxMoonEl)
                moonAzDeg = (az + 155f) % 360f
            }
        }

        val sunDir = dirFromAzEl(sunAzDeg, sunElDeg)
        val moonDir = dirFromAzEl(moonAzDeg, moonElDeg)

        val fadeIn = 1f - smoothstep(1.5f, 19.0f, sunElDeg)
        val twilightFade = smoothstep(-5.8f, -0.6f, sunElDeg)
        val sunsetW = (fadeIn * twilightFade).coerceIn(0f, 1f)
        val nightW = smoothstep(0.01f, -0.095f, sunDir.y)

        val lowSunNorm = ((sunElDeg + 2f) / 28f).coerceIn(0f, 1f)
        val sunIntensity = 24.5f + (20.0f - 24.5f) * lowSunNorm

        val nightBlend = ((-sunElDeg - 1.0f) / 10.0f).coerceIn(0f, 1f)
        val dayExposure = 1.18f + (0.98f - 1.18f) * lowSunNorm
        val autoExposure = dayExposure + (1.02f - dayExposure) * nightBlend

        return SolarState(
            sunDir = sunDir,
            moonDir = moonDir,
            sunAzimuthDeg = sunAzDeg,
            elevationDeg = sunElDeg,
            moonAzimuthDeg = moonAzDeg,
            moonElevationDeg = moonElDeg,
            sunIntensity = sunIntensity,
            sunsetWeight = sunsetW,
            nightWeight = nightW,
            autoExposure = autoExposure,
            solarHour = solarHour
        )
    }

    fun computeApproxZenithAmbient(solar: SolarState, palette: SunsetPalette): Vec3 {
        val sunElevScale = smoothstep(-2f, 25f, solar.elevationDeg)
        val dayZenith = Vec3(
            0.95f + 0.40f * sunElevScale,
            2.10f + 0.65f * sunElevScale,
            4.55f + 1.05f * sunElevScale
        )
        val sunsetZenith = Vec3(
            palette.zenith.x * 5.2f + palette.secondary.x * 0.45f,
            palette.zenith.y * 5.2f + palette.secondary.y * 0.45f,
            palette.zenith.z * 6.5f + palette.secondary.z * 0.55f
        )
        val nightZenith = Vec3(0.024f, 0.055f, 0.148f)

        val sw = solar.sunsetWeight
        val nw = solar.nightWeight
        val rx = (dayZenith.x * (1f - sw) + sunsetZenith.x * sw) * (1f - nw) + nightZenith.x * nw
        val ry = (dayZenith.y * (1f - sw) + sunsetZenith.y * sw) * (1f - nw) + nightZenith.y * nw
        val rz = (dayZenith.z * (1f - sw) + sunsetZenith.z * sw) * (1f - nw) + nightZenith.z * nw
        return Vec3(rx, ry, rz)
    }

    private fun smoothstep(edge0: Float, edge1: Float, x: Float): Float {
        val t = ((x - edge0) / (edge1 - edge0)).coerceIn(0f, 1f)
        return t * t * (3f - 2f * t)
    }
}
