package com.aetheris.wallpaper.engine

import android.content.Context
import android.opengl.GLES30
import com.aetheris.wallpaper.data.AppMode
import com.aetheris.wallpaper.data.ShipPreset
import com.aetheris.wallpaper.data.WallpaperSettings
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.sin
import kotlin.math.tan

class AetherisGlRenderer(
    private val context: Context,
    private val governor: DeviceGovernor
) {
    private val textures = ProceduralTextures()
    private var initialized = false

    private var quadVao = 0
    private var quadVbo = 0

    private var cloudProg = 0
    private var blitProg = 0
    private var shipProg = 0
    private var carrierCloudProg = 0
    private var compositeProg = 0

    // Cached uniform locations (eliminates per-frame glGetUniformLocation JNI lookups)
    private var uCloudBaseNoise = -1; private var uCloudDetailNoise = -1; private var uCloudWeatherMap = -1
    private var uCloudBlueNoise = -1; private var uCloudMoonTex = -1
    private var uCloudCameraPos = -1; private var uCloudCamRight = -1; private var uCloudCamUp = -1
    private var uCloudCamForward = -1; private var uCloudAspect = -1; private var uCloudTanHalfFov = -1
    private var uCloudLensEffect = -1; private var uCloudLensBend = -1
    private var uCloudSunDir = -1; private var uCloudMoonDir = -1; private var uCloudSunIntensity = -1
    private var uCloudTime = -1; private var uCloudCoverage = -1; private var uCloudDensity = -1
    private var uCloudMaxSteps = -1; private var uCloudSkyTopAmb = -1
    private var uCloudSunsetPrimary = -1; private var uCloudSunsetSecondary = -1
    private var uCloudSunsetZenith = -1; private var uCloudSunsetHorizon = -1
    private var uCloudSunsetBeam = -1; private var uCloudSunsetAerosol = -1

    private var uBlitTex = -1

    private var uShipModel = -1; private var uShipViewProj = -1; private var uShipTime = -1
    private var uShipCloudDepthTex = -1; private var uShipResolution = -1; private var uShipCameraPos = -1
    private var uShipSunDir = -1; private var uShipMoonDir = -1
    private var uShipSunsetPrimary = -1; private var uShipSunsetSecondary = -1
    private var uShipSunsetWeight = -1; private var uShipNightWeight = -1; private var uShipLanternCount = -1
    private var uShipPartKind = -1; private var uShipBaseColor = -1
    private var uShipRoughness = -1; private var uShipMetalness = -1; private var uShipEmissive = -1
    private var uShipIsSail = -1; private var uShipAlbedoTex = -1

    private var uCarrierModel = -1; private var uCarrierViewProj = -1; private var uCarrierTime = -1
    private var uCarrierSunDir = -1; private var uCarrierMoonDir = -1
    private var uCarrierSunsetWeight = -1; private var uCarrierNightWeight = -1
    private var uCarrierSunsetPrimary = -1; private var uCarrierSunsetSecondary = -1
    private var uCarrierCameraPos = -1; private var uCarrierCloudDepthTex = -1
    private var uCarrierBaseNoise = -1; private var uCarrierResolution = -1; private var uCarrierQuality = -1

    private var uCompSceneTex = -1; private var uCompBlueNoise = -1
    private var uCompTexelSize = -1; private var uCompExposure = -1

    // Render targets
    private var screenW = 1
    private var screenH = 1
    private var cloudW = 1
    private var cloudH = 1
    private var sceneW = 1
    private var sceneH = 1
    private var currentCloudScale = -1f
    private var currentShipScale = -1f

    private var cloudRawFbo = 0
    private var cloudRawTex = 0
    private var sceneFbo = 0
    private var sceneColorTex = 0
    private var sceneDepthRbo = 0

    // Ship assets
    private var loadedPreset: ShipPreset? = null
    private var loadedCustomUri: String? = null
    private var shipModel: ShipModel? = null

    // Simulation state
    private var simTime = 0f
    private var shipTime = 0f
    private var camTravelZ = 0f
    private var smoothParallax = 0.5f

    // Smooth sailing rock & wind gust state (matches web CloudEngine)
    private var shipRockPhase = 0f
    private var shipRockAccum = 0f
    private var shipGustProgress = -1f
    private var shipGustDir = 1f

    private var lastProfile: ResolvedDeviceProfile = governor.resolve(com.aetheris.wallpaper.data.ShipQuality.AUTO)

    fun onSurfaceCreated() {
        val rendererName = GLES30.glGetString(GLES30.GL_RENDERER)
        governor.updateGpuInfo(rendererName)

        textures.initAll()
        createQuad()

        val quadVert = readAsset("shaders/fullscreen_quad.vert")
        cloudProg = linkProgram(quadVert, readAsset("shaders/cloud_raymarch.frag"))
        compositeProg = linkProgram(quadVert, readAsset("shaders/composite.frag"))
        blitProg = linkProgram(
            quadVert,
            """
            #version 300 es
            precision mediump float;
            in vec2 vUv;
            out vec4 fragColor;
            uniform sampler2D uTex;
            void main() {
                fragColor = vec4(texture(uTex, vUv).rgb, 1.0);
            }
            """.trimIndent()
        )
        shipProg = linkProgram(readAsset("shaders/ship.vert"), readAsset("shaders/ship.frag"))
        carrierCloudProg = linkProgram(readAsset("shaders/carrier_cloud.vert"), readAsset("shaders/carrier_cloud.frag"))

        cacheUniformLocations()
        initialized = true
    }

    private fun cacheUniformLocations() {
        fun loc(p: Int, n: String) = GLES30.glGetUniformLocation(p, n)

        uCloudBaseNoise = loc(cloudProg, "uBaseNoise")
        uCloudDetailNoise = loc(cloudProg, "uDetailNoise")
        uCloudWeatherMap = loc(cloudProg, "uWeatherMap")
        uCloudBlueNoise = loc(cloudProg, "uBlueNoise")
        uCloudMoonTex = loc(cloudProg, "uMoonTex")
        uCloudCameraPos = loc(cloudProg, "uCameraPos")
        uCloudCamRight = loc(cloudProg, "uCamRight")
        uCloudCamUp = loc(cloudProg, "uCamUp")
        uCloudCamForward = loc(cloudProg, "uCamForward")
        uCloudAspect = loc(cloudProg, "uAspect")
        uCloudTanHalfFov = loc(cloudProg, "uTanHalfFov")
        uCloudLensEffect = loc(cloudProg, "uLensEffect")
        uCloudLensBend = loc(cloudProg, "uLensBend")
        uCloudSunDir = loc(cloudProg, "uSunDir")
        uCloudMoonDir = loc(cloudProg, "uMoonDir")
        uCloudSunIntensity = loc(cloudProg, "uSunIntensity")
        uCloudTime = loc(cloudProg, "uTime")
        uCloudCoverage = loc(cloudProg, "uCoverage")
        uCloudDensity = loc(cloudProg, "uDensity")
        uCloudMaxSteps = loc(cloudProg, "uMaxSteps")
        uCloudSkyTopAmb = loc(cloudProg, "uSkyTopAmb")
        uCloudSunsetPrimary = loc(cloudProg, "uSunsetPrimary")
        uCloudSunsetSecondary = loc(cloudProg, "uSunsetSecondary")
        uCloudSunsetZenith = loc(cloudProg, "uSunsetZenith")
        uCloudSunsetHorizon = loc(cloudProg, "uSunsetHorizon")
        uCloudSunsetBeam = loc(cloudProg, "uSunsetBeamIntensity")
        uCloudSunsetAerosol = loc(cloudProg, "uSunsetAerosol")

        uBlitTex = loc(blitProg, "uTex")

        uShipModel = loc(shipProg, "uModel")
        uShipViewProj = loc(shipProg, "uViewProj")
        uShipTime = loc(shipProg, "uTime")
        uShipCloudDepthTex = loc(shipProg, "uCloudDepthTex")
        uShipResolution = loc(shipProg, "uResolution")
        uShipCameraPos = loc(shipProg, "uCameraPos")
        uShipSunDir = loc(shipProg, "uSunDir")
        uShipMoonDir = loc(shipProg, "uMoonDir")
        uShipSunsetPrimary = loc(shipProg, "uSunsetPrimary")
        uShipSunsetSecondary = loc(shipProg, "uSunsetSecondary")
        uShipSunsetWeight = loc(shipProg, "uSunsetWeight")
        uShipNightWeight = loc(shipProg, "uNightWeight")
        uShipLanternCount = loc(shipProg, "uLanternCount")
        uShipPartKind = loc(shipProg, "uPartKind")
        uShipBaseColor = loc(shipProg, "uBaseColor")
        uShipRoughness = loc(shipProg, "uRoughness")
        uShipMetalness = loc(shipProg, "uMetalness")
        uShipEmissive = loc(shipProg, "uEmissiveGlow")
        uShipIsSail = loc(shipProg, "uIsSail")
        uShipAlbedoTex = loc(shipProg, "uAlbedoTex")

        uCarrierModel = loc(carrierCloudProg, "uModel")
        uCarrierViewProj = loc(carrierCloudProg, "uViewProj")
        uCarrierTime = loc(carrierCloudProg, "uTime")
        uCarrierSunDir = loc(carrierCloudProg, "uSunDir")
        uCarrierMoonDir = loc(carrierCloudProg, "uMoonDir")
        uCarrierSunsetWeight = loc(carrierCloudProg, "uSunsetWeight")
        uCarrierNightWeight = loc(carrierCloudProg, "uNightWeight")
        uCarrierSunsetPrimary = loc(carrierCloudProg, "uSunsetPrimary")
        uCarrierSunsetSecondary = loc(carrierCloudProg, "uSunsetSecondary")
        uCarrierCameraPos = loc(carrierCloudProg, "uCameraPos")
        uCarrierCloudDepthTex = loc(carrierCloudProg, "uCloudDepthTex")
        uCarrierBaseNoise = loc(carrierCloudProg, "uBaseNoise")
        uCarrierResolution = loc(carrierCloudProg, "uResolution")
        uCarrierQuality = loc(carrierCloudProg, "uCloudQuality")

        uCompSceneTex = loc(compositeProg, "uSceneTex")
        uCompBlueNoise = loc(compositeProg, "uBlueNoise")
        uCompTexelSize = loc(compositeProg, "uTexelSize")
        uCompExposure = loc(compositeProg, "uExposure")
    }

    fun onSurfaceChanged(width: Int, height: Int, settings: WallpaperSettings) {
        screenW = width.coerceAtLeast(1)
        screenH = height.coerceAtLeast(1)
        val profile = governor.resolve(settings.shipQuality)
        lastProfile = profile
        allocateRenderTargets(profile)
    }

    fun getTargetFrameIntervalNs(settings: WallpaperSettings): Long {
        val profile = governor.resolve(settings.shipQuality)
        lastProfile = profile
        return 1_000_000_000L / profile.targetFps.coerceIn(15, 60)
    }

    fun renderFrame(dtSec: Float, settings: WallpaperSettings, targetParallax: Float) {
        if (!initialized) return

        val profile = governor.resolve(settings.shipQuality)
        lastProfile = profile
        if (abs(profile.cloudScale - currentCloudScale) > 0.02f || abs(profile.shipScale - currentShipScale) > 0.02f) {
            allocateRenderTargets(profile)
        }
        ensureShipLoaded(settings)

        val dt = dtSec.coerceIn(0.001f, 0.06f)
        simTime += dt
        shipTime += dt
        camTravelZ += settings.flightSpeed * dt * 14.5f
        smoothParallax += (targetParallax - smoothParallax) * (1f - exp(-dt * 8f))

        val aspect = screenW.toFloat() / screenH.toFloat()
        // Hor+ adaptive vertical FOV on narrow portrait phone screens so full ship + cloud carpet breathe cleanly
        val fovDeg = if (aspect < 1f) (54f + (1f - aspect) * 26f).coerceIn(54f, 68f) else 54f
        val tanHalfFov = tan(Math.toRadians((fovDeg * 0.5f).toDouble())).toFloat()

        // Solar & atmospheric configuration per mode
        val (sunsetPalette, dailySunsetHour) = SolarCalculator.getDailySunsetConfig()
        val solar = when (settings.appMode) {
            AppMode.AUTO -> SolarCalculator.computeSolarState(SolarCalculator.getCurrentLocalHour())
            AppMode.NOON -> {
                val framedEl = SolarCalculator.computeScreenFramedSunElevation(
                    cameraPitchDeg = settings.cameraPitchDeg,
                    tanHalfFov = tanHalfFov,
                    lensEffect = settings.lensEffect,
                    lensBend = settings.lensBend
                )
                SolarCalculator.computeSolarState(12.0f, fixedElevationDeg = framedEl)
            }
            AppMode.SUNSET -> SolarCalculator.computeSolarState(dailySunsetHour)
            AppMode.MANUAL -> SolarCalculator.computeSolarState(settings.manualHour)
        }
        val skyTopAmb = SolarCalculator.computeApproxZenithAmbient(solar, sunsetPalette)

        // Camera glides smoothly above the cloud carpet at ~3080m (matches web 'skim'/'cruise' sweet spot)
        val pitchRad = Math.toRadians(settings.cameraPitchDeg.toDouble()).toFloat()
        val parallaxYaw = (smoothParallax - 0.5f) * settings.parallaxStrength * 0.42f
        val camForward = Vec3(sin(parallaxYaw) * cos(pitchRad), sin(pitchRad), cos(parallaxYaw) * cos(pitchRad)).normalized()
        val camRight = camForward.cross(Vec3(0f, 1f, 0f)).normalized()
        val camUp = camRight.cross(camForward).normalized()
        val camPos = Vec3(0f, 3080f, camTravelZ)

        val view = Math3D.lookAt(camPos, camPos + camForward, camUp)
        val proj = Math3D.perspective(fovDeg, aspect, 2.0f, 15000f)
        val viewProj = Math3D.multiply(proj, view)

        val effectiveCoverage = if (settings.appMode == AppMode.AUTO && settings.cachedCloudCover > 0f) {
            settings.cachedCloudCover
        } else {
            settings.cloudCoverage
        }

        // ============================================================
        // PASS 1: Volumetric Cloud Carpet & Physical Atmosphere Raymarch
        // ============================================================
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, cloudRawFbo)
        GLES30.glViewport(0, 0, cloudW, cloudH)
        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glDisable(GLES30.GL_BLEND)
        GLES30.glDisable(GLES30.GL_CULL_FACE)

        GLES30.glUseProgram(cloudProg)
        bindTex3D(uCloudBaseNoise, 0, textures.baseNoiseTex)
        bindTex3D(uCloudDetailNoise, 1, textures.detailNoiseTex)
        bindTex2D(uCloudWeatherMap, 2, textures.weatherMapTex)
        bindTex2D(uCloudBlueNoise, 3, textures.blueNoiseTex)
        bindTex2D(uCloudMoonTex, 4, textures.moonTex)

        GLES30.glUniform3f(uCloudCameraPos, camPos.x, camPos.y, camPos.z)
        GLES30.glUniform3f(uCloudCamRight, camRight.x, camRight.y, camRight.z)
        GLES30.glUniform3f(uCloudCamUp, camUp.x, camUp.y, camUp.z)
        GLES30.glUniform3f(uCloudCamForward, camForward.x, camForward.y, camForward.z)
        GLES30.glUniform1f(uCloudAspect, aspect)
        GLES30.glUniform1f(uCloudTanHalfFov, tanHalfFov)
        GLES30.glUniform1f(uCloudLensEffect, settings.lensEffect)
        GLES30.glUniform1f(uCloudLensBend, settings.lensBend)
        GLES30.glUniform3f(uCloudSunDir, solar.sunDir.x, solar.sunDir.y, solar.sunDir.z)
        GLES30.glUniform3f(uCloudMoonDir, solar.moonDir.x, solar.moonDir.y, solar.moonDir.z)
        GLES30.glUniform1f(uCloudSunIntensity, solar.sunIntensity)
        GLES30.glUniform1f(uCloudTime, simTime)
        GLES30.glUniform1f(uCloudCoverage, effectiveCoverage)
        GLES30.glUniform1f(uCloudDensity, settings.cloudDensity)
        GLES30.glUniform1i(uCloudMaxSteps, profile.raymarchSteps)
        GLES30.glUniform3f(uCloudSkyTopAmb, skyTopAmb.x, skyTopAmb.y, skyTopAmb.z)

        GLES30.glUniform3f(uCloudSunsetPrimary, sunsetPalette.primary.x, sunsetPalette.primary.y, sunsetPalette.primary.z)
        GLES30.glUniform3f(uCloudSunsetSecondary, sunsetPalette.secondary.x, sunsetPalette.secondary.y, sunsetPalette.secondary.z)
        GLES30.glUniform3f(uCloudSunsetZenith, sunsetPalette.zenith.x, sunsetPalette.zenith.y, sunsetPalette.zenith.z)
        GLES30.glUniform3f(uCloudSunsetHorizon, sunsetPalette.horizon.x, sunsetPalette.horizon.y, sunsetPalette.horizon.z)
        GLES30.glUniform1f(uCloudSunsetBeam, sunsetPalette.beamIntensity)
        GLES30.glUniform1f(uCloudSunsetAerosol, sunsetPalette.aerosol)

        drawFullscreenQuad()

        // ============================================================
        // PASS 2: Scene FBO -> Crisp Sky/Cloud Blit + 3D Ship + Carrier Cloud
        // ============================================================
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, sceneFbo)
        GLES30.glViewport(0, 0, sceneW, sceneH)
        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glDisable(GLES30.GL_BLEND)
        GLES30.glUseProgram(blitProg)
        bindTex2D(uBlitTex, 0, cloudRawTex)
        drawFullscreenQuad()

        GLES30.glClear(GLES30.GL_DEPTH_BUFFER_BIT)
        GLES30.glEnable(GLES30.GL_DEPTH_TEST)
        GLES30.glDepthMask(true)

        val model = shipModel
        if (model != null) {
            val sway = settings.shipSwayAmp
            val rockStep = dt * 1.15f
            shipRockPhase += rockStep

            if (shipGustProgress < 0f) {
                shipRockAccum += rockStep / PI.toFloat()
                if (shipRockAccum >= settings.shipGustRocks.coerceAtLeast(1)) {
                    shipGustProgress = 0f
                    shipRockAccum = 0f
                }
            } else {
                shipGustProgress += dt / 11.5f
                if (shipGustProgress >= 1f) {
                    shipGustProgress = -1f
                    shipRockAccum = 0f
                    shipGustDir = -shipGustDir
                }
            }

            fun smoother01(x: Float): Float {
                val t = x.coerceIn(0f, 1f)
                return t * t * t * (t * (t * 6f - 15f) + 10f)
            }

            var routeOffset = 0f
            if (shipGustProgress >= 0f) {
                val p = shipGustProgress
                val bell = when {
                    p < 0.35f -> smoother01(p / 0.35f)
                    p > 0.65f -> 1f - smoother01((p - 0.65f) / 0.35f)
                    else -> 1f
                }
                routeOffset = shipGustDir * bell
            }

            val gentleSway = sin(shipRockPhase * 0.45f) * 0.14f
            val lateralNorm = routeOffset + gentleSway * (1f - 0.55f * abs(routeOffset))

            // Keep ship heroically centered & cleanly proportioned on portrait phone and landscape preview
            val baseDist = if (aspect < 1f) 208f + (1f - aspect) * 44f else 186f
            val surgeWave = sin(shipTime * 0.16f)
            val shipDist = baseDist + surgeWave * 24f

            val maxLateral = if (aspect < 1f) 18f else 44f
            val lateral = lateralNorm * maxLateral * sway.coerceAtMost(1.3f)

            val bobY = sin(shipTime * 0.44f) * 1.7f + cos(shipTime * 0.29f) * 1.0f
            val rollSwell = sin(shipRockPhase) * 0.048f
            val rollRad = (rollSwell - lateralNorm * 0.075f) * sway.coerceAtMost(1.4f)
            val pitchShipRad = (cos(shipTime * 0.34f) * 0.026f) * sway.coerceAtMost(1.4f)

            // Corridor tracks camera view softly so launcher page swipes turn ship angle rather than pushing it offscreen
            val flatFwd = Vec3(sin(parallaxYaw), 0f, cos(parallaxYaw)).normalized()
            val flatRight = flatFwd.cross(Vec3(0f, 1f, 0f)).normalized()
            val shipY = camPos.y + shipDist * sin(pitchRad) - 22f + bobY
            val shipBasePos = Vec3(
                x = camPos.x + flatFwd.x * shipDist + flatRight.x * lateral,
                y = shipY,
                z = camPos.z + flatFwd.z * shipDist + flatRight.z * lateral
            )

            // Scenic 3/4 stern/bow perspective sailing ahead into the horizon, shifting gently with launcher parallax
            val heroYawRad = 0.46f - parallaxYaw * 0.65f + lateralNorm * 0.12f
            val shipMat = Math3D.buildShipModelMatrix(
                pos = shipBasePos,
                yawRad = heroYawRad,
                pitchRad = pitchShipRad,
                rollRad = rollRad,
                scale = 0.92f
            )

            // 2A. Draw Ship Hull, Deck, Masts, Gold Trim, Windows, Lanterns, Sails, Flags & Rigging
            GLES30.glUseProgram(shipProg)
            GLES30.glUniformMatrix4fv(uShipModel, 1, false, shipMat, 0)
            GLES30.glUniformMatrix4fv(uShipViewProj, 1, false, viewProj, 0)
            GLES30.glUniform1f(uShipTime, simTime)
            bindTex2D(uShipCloudDepthTex, 1, cloudRawTex)
            GLES30.glUniform2f(uShipResolution, sceneW.toFloat(), sceneH.toFloat())
            GLES30.glUniform3f(uShipCameraPos, camPos.x, camPos.y, camPos.z)
            GLES30.glUniform3f(uShipSunDir, solar.sunDir.x, solar.sunDir.y, solar.sunDir.z)
            GLES30.glUniform3f(uShipMoonDir, solar.moonDir.x, solar.moonDir.y, solar.moonDir.z)
            GLES30.glUniform3f(uShipSunsetPrimary, sunsetPalette.primary.x, sunsetPalette.primary.y, sunsetPalette.primary.z)
            GLES30.glUniform3f(uShipSunsetSecondary, sunsetPalette.secondary.x, sunsetPalette.secondary.y, sunsetPalette.secondary.z)
            GLES30.glUniform1f(uShipSunsetWeight, solar.sunsetWeight)
            GLES30.glUniform1f(uShipNightWeight, solar.nightWeight)
            GLES30.glUniform1i(uShipLanternCount, profile.lanternCount)

            for (sub in model.subMeshes) {
                if (sub.partKind > 0 || sub.isLines) {
                    GLES30.glDisable(GLES30.GL_CULL_FACE)
                } else {
                    GLES30.glEnable(GLES30.GL_CULL_FACE)
                    GLES30.glCullFace(GLES30.GL_BACK)
                }
                GLES30.glUniform1i(uShipPartKind, sub.partKind)
                GLES30.glUniform3f(uShipBaseColor, sub.baseColor.x, sub.baseColor.y, sub.baseColor.z)
                GLES30.glUniform1f(uShipRoughness, sub.roughness)
                GLES30.glUniform1f(uShipMetalness, sub.metalness)
                GLES30.glUniform1f(uShipEmissive, sub.emissiveGlow)
                GLES30.glUniform1i(uShipIsSail, if (sub.isSail) 1 else 0)
                val texId = if (sub.customTexId != 0) sub.customTexId else textures.getShipTexture(sub.texKind)
                bindTex2D(uShipAlbedoTex, 0, texId)

                GLES30.glBindVertexArray(sub.vao)
                if (!sub.hasColors) {
                    GLES30.glDisableVertexAttribArray(4)
                    GLES30.glVertexAttrib3f(4, 1f, 1f, 1f)
                }
                if (sub.isLines) {
                    GLES30.glLineWidth(1.5f)
                    GLES30.glDrawElements(GLES30.GL_LINES, sub.indexCount, GLES30.GL_UNSIGNED_INT, 0)
                } else {
                    GLES30.glDrawElements(GLES30.GL_TRIANGLES, sub.indexCount, GLES30.GL_UNSIGNED_INT, 0)
                }
            }
            GLES30.glDisable(GLES30.GL_CULL_FACE)

            // 2B. Draw Supporting Cumulus Carrier Cloud (hardware-filtered 3D noise + back-face culling)
            GLES30.glEnable(GLES30.GL_BLEND)
            GLES30.glBlendFunc(GLES30.GL_SRC_ALPHA, GLES30.GL_ONE_MINUS_SRC_ALPHA)
            GLES30.glEnable(GLES30.GL_CULL_FACE)
            GLES30.glCullFace(GLES30.GL_BACK)
            GLES30.glDepthMask(false)

            GLES30.glUseProgram(carrierCloudProg)
            GLES30.glUniformMatrix4fv(uCarrierModel, 1, false, shipMat, 0)
            GLES30.glUniformMatrix4fv(uCarrierViewProj, 1, false, viewProj, 0)
            GLES30.glUniform1f(uCarrierTime, simTime)
            GLES30.glUniform3f(uCarrierSunDir, solar.sunDir.x, solar.sunDir.y, solar.sunDir.z)
            GLES30.glUniform3f(uCarrierMoonDir, solar.moonDir.x, solar.moonDir.y, solar.moonDir.z)
            GLES30.glUniform1f(uCarrierSunsetWeight, solar.sunsetWeight)
            GLES30.glUniform1f(uCarrierNightWeight, solar.nightWeight)
            GLES30.glUniform3f(uCarrierSunsetPrimary, sunsetPalette.primary.x, sunsetPalette.primary.y, sunsetPalette.primary.z)
            GLES30.glUniform3f(uCarrierSunsetSecondary, sunsetPalette.secondary.x, sunsetPalette.secondary.y, sunsetPalette.secondary.z)
            GLES30.glUniform3f(uCarrierCameraPos, camPos.x, camPos.y, camPos.z)
            bindTex2D(uCarrierCloudDepthTex, 0, cloudRawTex)
            bindTex3D(uCarrierBaseNoise, 1, textures.baseNoiseTex)
            GLES30.glUniform2f(uCarrierResolution, sceneW.toFloat(), sceneH.toFloat())
            GLES30.glUniform1f(uCarrierQuality, profile.cloudQualityFloat)

            GLES30.glBindVertexArray(model.carrierCloud.vao)
            GLES30.glDrawElements(GLES30.GL_TRIANGLES, model.carrierCloud.indexCount, GLES30.GL_UNSIGNED_INT, 0)

            GLES30.glDepthMask(true)
            GLES30.glDisable(GLES30.GL_CULL_FACE)
            GLES30.glDisable(GLES30.GL_BLEND)
        }
        GLES30.glDisable(GLES30.GL_DEPTH_TEST)

        // ============================================================
        // PASS 3: AgX Tone Mapping + Bloom + Dither -> Default Screen
        // ============================================================
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        GLES30.glViewport(0, 0, screenW, screenH)
        GLES30.glUseProgram(compositeProg)
        bindTex2D(uCompSceneTex, 0, sceneColorTex)
        bindTex2D(uCompBlueNoise, 1, textures.blueNoiseTex)
        GLES30.glUniform2f(uCompTexelSize, 1f / sceneW, 1f / sceneH)
        GLES30.glUniform1f(uCompExposure, settings.exposure)
        drawFullscreenQuad()
    }

    fun release() {
        shipModel?.release()
        shipModel = null
        textures.release()
        deleteRenderTargets()
        if (quadVao != 0) GLES30.glDeleteVertexArrays(1, intArrayOf(quadVao), 0)
        if (quadVbo != 0) GLES30.glDeleteBuffers(1, intArrayOf(quadVbo), 0)
        val progs = intArrayOf(cloudProg, blitProg, shipProg, carrierCloudProg, compositeProg)
        for (p in progs) if (p != 0) GLES30.glDeleteProgram(p)
        initialized = false
    }

    private fun ensureShipLoaded(settings: WallpaperSettings) {
        val preset = settings.shipPreset
        val uri = settings.customGlbUri
        if (preset == loadedPreset && (preset != ShipPreset.CUSTOM || uri == loadedCustomUri) && shipModel != null) {
            return
        }
        shipModel?.release()
        shipModel = when (preset) {
            ShipPreset.FRIGATE -> ShipMeshBuilder.buildFrigate()
            ShipPreset.GALLEON -> ShipMeshBuilder.buildGalleon()
            ShipPreset.CUSTOM -> {
                if (!uri.isNullOrBlank()) {
                    GltfBinaryLoader.loadFromUri(context, uri) ?: ShipMeshBuilder.buildGalleon()
                } else {
                    ShipMeshBuilder.buildGalleon()
                }
            }
        }
        loadedPreset = preset
        loadedCustomUri = uri
    }

    private fun allocateRenderTargets(profile: ResolvedDeviceProfile) {
        deleteRenderTargets()
        currentCloudScale = profile.cloudScale
        currentShipScale = profile.shipScale
        cloudW = (screenW * profile.cloudScale).toInt().coerceAtLeast(160)
        cloudH = (screenH * profile.cloudScale).toInt().coerceAtLeast(160)
        sceneW = (screenW * profile.shipScale).toInt().coerceAtLeast(360)
        sceneH = (screenH * profile.shipScale).toInt().coerceAtLeast(360)

        val raw = createColorFbo(cloudW, cloudH, withDepth = false)
        cloudRawFbo = raw.first; cloudRawTex = raw.second

        val sc = createColorFbo(sceneW, sceneH, withDepth = true)
        sceneFbo = sc.first; sceneColorTex = sc.second; sceneDepthRbo = sc.third
    }

    private fun createColorFbo(w: Int, h: Int, withDepth: Boolean): Triple<Int, Int, Int> {
        val fbos = IntArray(1); val texs = IntArray(1)
        GLES30.glGenFramebuffers(1, fbos, 0)
        GLES30.glGenTextures(1, texs, 0)

        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, texs[0])
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA16F, w, h, 0, GLES30.GL_RGBA, GLES30.GL_HALF_FLOAT, null)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)

        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbos[0])
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, texs[0], 0)

        var depthRbo = 0
        if (withDepth) {
            val rbos = IntArray(1)
            GLES30.glGenRenderbuffers(1, rbos, 0)
            depthRbo = rbos[0]
            GLES30.glBindRenderbuffer(GLES30.GL_RENDERBUFFER, depthRbo)
            GLES30.glRenderbufferStorage(GLES30.GL_RENDERBUFFER, GLES30.GL_DEPTH_COMPONENT24, w, h)
            GLES30.glFramebufferRenderbuffer(GLES30.GL_FRAMEBUFFER, GLES30.GL_DEPTH_ATTACHMENT, GLES30.GL_RENDERBUFFER, depthRbo)
        }

        if (GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER) != GLES30.GL_FRAMEBUFFER_COMPLETE) {
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, texs[0])
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8, w, h, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null)
        }
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        return Triple(fbos[0], texs[0], depthRbo)
    }

    private fun deleteRenderTargets() {
        val fbos = intArrayOf(cloudRawFbo, sceneFbo).filter { it != 0 }.toIntArray()
        if (fbos.isNotEmpty()) GLES30.glDeleteFramebuffers(fbos.size, fbos, 0)
        val texs = intArrayOf(cloudRawTex, sceneColorTex).filter { it != 0 }.toIntArray()
        if (texs.isNotEmpty()) GLES30.glDeleteTextures(texs.size, texs, 0)
        if (sceneDepthRbo != 0) GLES30.glDeleteRenderbuffers(1, intArrayOf(sceneDepthRbo), 0)
        cloudRawFbo = 0; cloudRawTex = 0
        sceneFbo = 0; sceneColorTex = 0; sceneDepthRbo = 0
    }

    private fun createQuad() {
        val verts = floatArrayOf(
            -1f, -1f, 0f, 0f,
            1f, -1f, 1f, 0f,
            -1f, 1f, 0f, 1f,
            1f, 1f, 1f, 1f
        )
        val vb = ByteBuffer.allocateDirect(verts.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
            put(verts); flip()
        }
        val vaos = IntArray(1); val vbos = IntArray(1)
        GLES30.glGenVertexArrays(1, vaos, 0)
        GLES30.glGenBuffers(1, vbos, 0)
        quadVao = vaos[0]; quadVbo = vbos[0]
        GLES30.glBindVertexArray(quadVao)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, quadVbo)
        GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, verts.size * 4, vb, GLES30.GL_STATIC_DRAW)
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 16, 0)
        GLES30.glEnableVertexAttribArray(1)
        GLES30.glVertexAttribPointer(1, 2, GLES30.GL_FLOAT, false, 16, 8)
        GLES30.glBindVertexArray(0)
    }

    private fun drawFullscreenQuad() {
        GLES30.glBindVertexArray(quadVao)
        GLES30.glDrawArrays(GLES30.GL_TRIANGLE_STRIP, 0, 4)
    }

    private fun readAsset(path: String): String =
        context.assets.open(path).bufferedReader().use { it.readText() }

    private fun compileShader(type: Int, src: String): Int {
        val id = GLES30.glCreateShader(type)
        GLES30.glShaderSource(id, src)
        GLES30.glCompileShader(id)
        val status = IntArray(1)
        GLES30.glGetShaderiv(id, GLES30.GL_COMPILE_STATUS, status, 0)
        if (status[0] == 0) {
            val log = GLES30.glGetShaderInfoLog(id)
            GLES30.glDeleteShader(id)
            throw RuntimeException("GLSL compile error: $log")
        }
        return id
    }

    private fun linkProgram(vertSrc: String, fragSrc: String): Int {
        val vs = compileShader(GLES30.GL_VERTEX_SHADER, vertSrc)
        val fs = compileShader(GLES30.GL_FRAGMENT_SHADER, fragSrc)
        val prog = GLES30.glCreateProgram()
        GLES30.glAttachShader(prog, vs)
        GLES30.glAttachShader(prog, fs)
        GLES30.glLinkProgram(prog)
        GLES30.glDeleteShader(vs)
        GLES30.glDeleteShader(fs)
        return prog
    }

    private fun bindTex2D(loc: Int, unit: Int, texId: Int) {
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0 + unit)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, texId)
        GLES30.glUniform1i(loc, unit)
    }

    private fun bindTex3D(loc: Int, unit: Int, texId: Int) {
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0 + unit)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_3D, texId)
        GLES30.glUniform1i(loc, unit)
    }
}
