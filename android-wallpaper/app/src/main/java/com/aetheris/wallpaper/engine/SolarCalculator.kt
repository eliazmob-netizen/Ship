package com.aetheris.wallpaper.engine

import java.time.LocalDate
import java.time.LocalTime
import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.atan
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

data class SunsetPalette(
    val name: String,
    val primary: Vec3,
    val secondary: Vec3,
    val zenith: Vec3,
    val horizon: Vec3,
    val beamIntensity: Float,
    val aerosol: Float
)

data class SolarState(
    val sunDir: Vec3,
    val moonDir: Vec3,
    val sunIntensity: Float,
    val sunsetWeight: Float,
    val nightWeight: Float,
    val elevationDeg: Float
)

object SolarCalculator {

    private val SUNSET_STYLES = listOf(
        SunsetPalette(
            name = "Пламенный горизонт",
            primary = Vec3(1.0f, 0.34f, 0.08f),
            secondary = Vec3(0.95f, 0.62f, 0.25f),
            zenith = Vec3(0.08f, 0.05f, 0.16f),
            horizon = Vec3(1.0f, 0.42f, 0.14f),
            beamIntensity = 1.25f,
            aerosol = 1.08f
        ),
        SunsetPalette(
            name = "Малиновый бархат",
            primary = Vec3(0.96f, 0.20f, 0.28f),
            secondary = Vec3(0.68f, 0.24f, 0.56f),
            zenith = Vec3(0.05f, 0.03f, 0.14f),
            horizon = Vec3(0.98f, 0.28f, 0.34f),
            beamIntensity = 1.15f,
            aerosol = 1.15f
        ),
        SunsetPalette(
            name = "Янтарный персик",
            primary = Vec3(1.0f, 0.55f, 0.22f),
            secondary = Vec3(0.86f, 0.52f, 0.65f),
            zenith = Vec3(0.11f, 0.13f, 0.26f),
            horizon = Vec3(1.0f, 0.65f, 0.38f),
            beamIntensity = 1.18f,
            aerosol = 0.96f
        ),
        SunsetPalette(
            name = "Лавандовые сумерки",
            primary = Vec3(0.98f, 0.38f, 0.45f),
            secondary = Vec3(0.45f, 0.32f, 0.72f),
            zenith = Vec3(0.04f, 0.04f, 0.14f),
            horizon = Vec3(0.92f, 0.44f, 0.54f),
            beamIntensity = 1.10f,
            aerosol = 1.05f
        ),
        SunsetPalette(
            name = "Медное пламя",
            primary = Vec3(1.0f, 0.42f, 0.10f),
            secondary = Vec3(1.0f, 0.78f, 0.35f),
            zenith = Vec3(0.07f, 0.07f, 0.15f),
            horizon = Vec3(1.0f, 0.54f, 0.18f),
            beamIntensity = 1.32f,
            aerosol = 1.12f
        )
    )

    fun getDailySunsetConfig(date: LocalDate = LocalDate.now()): Pair<SunsetPalette, Float> {
        val key = date.toString()
        var hash = 2166136261L
        for (ch in key) {
            hash = (hash xor ch.code.toLong()) * 16777619L
        }
        val positive = (hash and 0x7FFFFFFFL).toInt()
        val palette = SUNSET_STYLES[positive % SUNSET_STYLES.size]
        // Sunset solar hour between 17.55 and 18.65 for rich horizon gold/crimson variety
        val frac = ((positive ushr 8) % 1000) / 1000f
        val sunsetHour = 17.55f + frac * 1.1f
        return palette to sunsetHour
    }

    fun getCurrentLocalHour(): Float {
        val now = LocalTime.now()
        return now.hour + now.minute / 60f + now.second / 3600f
    }

    /**
     * Computes sun elevation angle (degrees) so the sun sits cleanly 2/3 up from
     * the cloud horizon and 1/3 down from the top screen edge in Noon mode.
     */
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
        // Slight compensation for wide-angle cloud bending
        val bendComp = (lensEffect * lensBend) * 1.8f
        return (rawDeg + bendComp).coerceIn(10.0f, 38.0f)
    }

    fun computeSolarState(hour: Float, fixedElevationDeg: Float? = null): SolarState {
        val day = LocalDate.now().dayOfYear
        val declRad = Math.toRadians(23.44 * sin((2.0 * PI * (day - 81)) / 365.0)).toFloat()
        val latRad = Math.toRadians(36.0).toFloat()

        // Solar hour angle: noon (12.0) = 0 rad, sunrise ~ 6.0, sunset ~ 18.0
        val hourAngle = ((hour - 12.0f) / 12.0f) * PI.toFloat()

        val sinEl = if (fixedElevationDeg != null) {
            sin(Math.toRadians(fixedElevationDeg.toDouble())).toFloat()
        } else {
            sin(latRad) * sin(declRad) + cos(latRad) * cos(declRad) * cos(hourAngle)
        }.coerceIn(-1f, 1f)

        val elRad = asin(sinEl)
        val elDeg = Math.toDegrees(elRad.toDouble()).toFloat()

        // Keep sun predominantly in front of the forward (-Z / +Z camera look) hemisphere
        // Camera flies towards +Z in world space, looking slightly toward +Z with slight azimuth sweep
        val azRad = if (fixedElevationDeg != null) {
            0.18f // Gently off-center right for dramatic reflection
        } else {
            sin(hourAngle) * 0.92f
        }

        val cosEl = sqrt(max(1f - sinEl * sinEl, 0f))
        val sunDir = Vec3(
            sin(azRad) * cosEl,
            sinEl,
            cos(azRad) * cosEl
        ).normalized()

        // Moon orbits opposite with gentle inclination so night skies shine
        val moonEl = (-sinEl * 0.85f + 0.34f).coerceIn(-0.4f, 0.75f)
        val moonCos = sqrt(max(1f - moonEl * moonEl, 0f))
        val moonAz = azRad + 0.25f
        val moonDir = Vec3(
            -sin(moonAz) * moonCos,
            moonEl,
            cos(moonAz) * moonCos
        ).normalized()

        val fadeIn = 1f - smoothstep(1.5f, 19.0f, elDeg)
        val twilightFade = smoothstep(-5.8f, -0.6f, elDeg)
        val sunsetW = (fadeIn * twilightFade).coerceIn(0f, 1f)
        val nightW = smoothstep(0.01f, -0.095f, sunDir.y)

        val sunIntensity = (15.5f + smoothstep(0f, 22f, elDeg) * 4.5f) * (1f - nightW * 0.85f)

        return SolarState(
            sunDir = sunDir,
            moonDir = moonDir,
            sunIntensity = sunIntensity,
            sunsetWeight = sunsetW,
            nightWeight = nightW,
            elevationDeg = elDeg
        )
    }

    private fun smoothstep(edge0: Float, edge1: Float, x: Float): Float {
        val t = ((x - edge0) / (edge1 - edge0)).coerceIn(0f, 1f)
        return t * t * (3f - 2f * t)
    }
}
