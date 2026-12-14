package com.aetheris.wallpaper.engine

import android.content.Context
import android.opengl.GLES30
import com.aetheris.wallpaper.data.AppMode
import com.aetheris.wallpaper.data.ShipPreset
import com.aetheris.wallpaper.data.WallpaperSettings
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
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
    private var temporalProg = 0
    private var blitProg = 0
    private var shipProg = 0
    private var carrierCloudProg = 0
    private var compositeProg = 0

    // Render targets
    private var screenW = 1
    private var screenH = 1
    private var cloudW = 1
    private var cloudH = 1
    private var sceneW = 1
    private var sceneH = 1
    private var currentCloudScale = -1f

    private var cloudRawFbo = 0
    private var cloudRawTex = 0
    private val historyFbo = IntArray(2)
    private val historyTex = IntArray(2)
    private var historyIdx = 0
    private var historyValid = false

    private var sceneFbo = 0
    private var sceneColorTex = 0
    private var sceneDepthRbo = 0

    private var prevViewProj = Math3D.identity()

    // Ship assets
    private var loadedPreset: ShipPreset? = null
    private var loadedCustomUri: String? = null
    private var shipModel: ShipModel? = null

    // Simulation state
    private var simTime = 0f
    private var camTravelZ = 0f
    private var frameCounter = 0
    private var smoothParallax = 0.5f

    private var lastProfile: ResolvedDeviceProfile = governor.resolve(com.aetheris.wallpaper.data.ShipQuality.AUTO)

    fun onSurfaceCreated() {
        val rendererName = GLES30.glGetString(GLES30.GL_RENDERER)
        governor.updateGpuInfo(rendererName)

        textures.initAll()
        createQuad()

        val quadVert = readAsset("shaders/fullscreen_quad.vert")
        cloudProg = linkProgram(quadVert, readAsset("shaders/cloud_raymarch.frag"))
        temporalProg = linkProgram(quadVert, readAsset("shaders/temporal_resolve.frag"))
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

        initialized = true
        historyValid = false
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
        if (kotlin.math.abs(profile.cloudScale - currentCloudScale) > 0.02f) {
            allocateRenderTargets(profile)
        }
        ensureShipLoaded(settings)

        val dt = dtSec.coerceIn(0.001f, 0.1f)
        simTime += dt
        camTravelZ += settings.flightSpeed * dt * 11.5f
        smoothParallax += (targetParallax - smoothParallax) * (1f - kotlin.math.exp(-dt * 8f))
        frameCounter++

        val aspect = screenW.toFloat() / screenH.toFloat()
        val fovDeg = 54f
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

        // Camera basis & launcher swipe parallax
        val pitchRad = Math.toRadians(settings.cameraPitchDeg.toDouble()).toFloat()
        val baseForward = Vec3(0f, sin(pitchRad), cos(pitchRad)).normalized()

        val parallaxYaw = (smoothParallax - 0.5f) * settings.parallaxStrength * 0.24f
        val camYaw = parallaxYaw
        val camForward = Vec3(sin(camYaw) * cos(pitchRad), sin(pitchRad), cos(camYaw) * cos(pitchRad)).normalized()
        val camRight = camForward.cross(Vec3(0f, 1f, 0f)).normalized()
        val camUp = camRight.cross(camForward).normalized()
        val camPos = Vec3(0f, 2360f, camTravelZ)

        val view = Math3D.lookAt(camPos, camPos + camForward, camUp)
        val proj = Math3D.perspective(fovDeg, aspect, 1.5f, 12000f)
        val viewProj = Math3D.multiply(proj, view)
        val invViewProj = Math3D.invert(viewProj)

        val effectiveCoverage = if (settings.appMode == AppMode.AUTO && settings.cachedCloudCover > 0f) {
            settings.cachedCloudCover
        } else {
            settings.cloudCoverage
        }

        // ============================================================
        // PASS 1: Volumetric Cloud & Physical Atmosphere Raymarch
        // ============================================================
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, cloudRawFbo)
        GLES30.glViewport(0, 0, cloudW, cloudH)
        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glDisable(GLES30.GL_BLEND)

        GLES30.glUseProgram(cloudProg)
        bindTexture3D(cloudProg, "uBaseNoise", 0, textures.baseNoiseTex)
        bindTexture3D(cloudProg, "uDetailNoise", 1, textures.detailNoiseTex)
        bindTexture2D(cloudProg, "uWeatherMap", 2, textures.weatherMapTex)
        bindTexture2D(cloudProg, "uBlueNoise", 3, textures.blueNoiseTex)
        bindTexture2D(cloudProg, "uMoonTex", 4, textures.moonTex)

        setVec3(cloudProg, "uCameraPos", camPos)
        setVec3(cloudProg, "uCamRight", camRight)
        setVec3(cloudProg, "uCamUp", camUp)
        setVec3(cloudProg, "uCamForward", camForward)
        setFloat(cloudProg, "uAspect", aspect)
        setFloat(cloudProg, "uTanHalfFov", tanHalfFov)
        setFloat(cloudProg, "uLensEffect", settings.lensEffect)
        setFloat(cloudProg, "uLensBend", settings.lensBend)
        setVec3(cloudProg, "uSunDir", solar.sunDir)
        setVec3(cloudProg, "uMoonDir", solar.moonDir)
        setFloat(cloudProg, "uSunIntensity", solar.sunIntensity)
        setFloat(cloudProg, "uTime", simTime)
        setFloat(cloudProg, "uCoverage", effectiveCoverage)
        setFloat(cloudProg, "uDensity", settings.cloudDensity)
        setInt(cloudProg, "uMaxSteps", profile.raymarchSteps)
        setInt(cloudProg, "uFrameIndex", frameCounter)

        setVec3(cloudProg, "uSunsetPrimary", sunsetPalette.primary)
        setVec3(cloudProg, "uSunsetSecondary", sunsetPalette.secondary)
        setVec3(cloudProg, "uSunsetZenith", sunsetPalette.zenith)
        setVec3(cloudProg, "uSunsetHorizon", sunsetPalette.horizon)
        setFloat(cloudProg, "uSunsetBeamIntensity", sunsetPalette.beamIntensity)
        setFloat(cloudProg, "uSunsetAerosol", sunsetPalette.aerosol)

        drawFullscreenQuad()

        // ============================================================
        // PASS 2: 2x2 Temporal Reprojection / TAA Upscaling
        // ============================================================
        val prevIdx = historyIdx
        val currIdx = 1 - historyIdx
        historyIdx = currIdx

        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, historyFbo[currIdx])
        GLES30.glViewport(0, 0, cloudW, cloudH)
        GLES30.glUseProgram(temporalProg)
        bindTexture2D(temporalProg, "uCurrentCloudTex", 0, cloudRawTex)
        bindTexture2D(temporalProg, "uHistoryCloudTex", 1, historyTex[prevIdx])
        setMat4(temporalProg, "uInvViewProj", invViewProj)
        setMat4(temporalProg, "uPrevViewProj", if (historyValid) prevViewProj else viewProj)
        setFloat(temporalProg, "uBlendFactor", if (historyValid) 0.34f else 1.0f)
        setVec2(temporalProg, "uTexelSize", 1f / cloudW, 1f / cloudH)
        drawFullscreenQuad()

        historyValid = true
        System.arraycopy(viewProj, 0, prevViewProj, 0, 16)

        // ============================================================
        // PASS 3: Scene FBO -> Background Cloud Blit + 3D Ship + Carrier Cloud
        // ============================================================
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, sceneFbo)
        GLES30.glViewport(0, 0, sceneW, sceneH)
        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glDisable(GLES30.GL_BLEND)
        GLES30.glUseProgram(blitProg)
        bindTexture2D(blitProg, "uTex", 0, historyTex[currIdx])
        drawFullscreenQuad()

        GLES30.glClear(GLES30.GL_DEPTH_BUFFER_BIT)
        GLES30.glEnable(GLES30.GL_DEPTH_TEST)
        GLES30.glDepthMask(true)

        val model = shipModel
        if (model != null) {
            val sway = settings.shipSwayAmp
            val gustPeriod = (2f * PI.toFloat()) / (settings.shipGustRocks.coerceAtLeast(1) * 0.45f)
            val gustEnvelope = 0.72f + 0.28f * sin(simTime * gustPeriod)
            val rollRad = (sin(simTime * 0.95f) * 0.048f + cos(simTime * 1.65f) * 0.022f) * sway * gustEnvelope
            val pitchShipRad = (cos(simTime * 0.82f) * 0.032f) * sway * gustEnvelope
            val heaveY = sin(simTime * 1.15f) * 1.25f * sway

            // Position ship gracefully ahead of the flight path, 3/4 view sailing onward
            val shipBasePos = camPos + baseForward * 94f + Vec3(0f, -10.5f + heaveY, 0f)
            val shipMat = Math3D.buildShipModelMatrix(
                pos = shipBasePos,
                yawRad = 0.28f, // 16 deg scenic starboard 3/4 angle
                pitchRad = pitchShipRad,
                rollRad = rollRad,
                scale = 0.94f
            )

            // 3A. Draw Ship Hull, Masts, Gold Trim, Sails & Flags
            GLES30.glUseProgram(shipProg)
            setMat4(shipProg, "uModel", shipMat)
            setMat4(shipProg, "uViewProj", viewProj)
            setFloat(shipProg, "uTime", simTime)
            bindTexture2D(shipProg, "uCloudDepthTex", 1, historyTex[currIdx])
            setVec2(shipProg, "uResolution", sceneW.toFloat(), sceneH.toFloat())
            setVec3(shipProg, "uCameraPos", camPos)
            setVec3(shipProg, "uSunDir", solar.sunDir)
            setVec3(shipProg, "uMoonDir", solar.moonDir)
            setVec3(shipProg, "uSunsetPrimary", sunsetPalette.primary)
            setVec3(shipProg, "uSunsetSecondary", sunsetPalette.secondary)
            setFloat(shipProg, "uSunsetWeight", solar.sunsetWeight)
            setFloat(shipProg, "uNightWeight", solar.nightWeight)
            setInt(shipProg, "uLanternCount", profile.lanternCount)

            for (sub in model.subMeshes) {
                if (sub.partKind > 0) {
                    GLES30.glDisable(GLES30.GL_CULL_FACE)
                } else {
                    GLES30.glEnable(GLES30.GL_CULL_FACE)
                    GLES30.glCullFace(GLES30.GL_BACK)
                }
                setInt(shipProg, "uPartKind", sub.partKind)
                setVec3(shipProg, "uBaseColor", sub.baseColor)
                setFloat(shipProg, "uRoughness", sub.roughness)
                setFloat(shipProg, "uMetalness", sub.metalness)
                setFloat(shipProg, "uEmissiveGlow", sub.emissiveGlow)
                setInt(shipProg, "uIsSail", if (sub.isSail) 1 else 0)
                val texId = if (sub.customTexId != 0) sub.customTexId else textures.getShipTexture(sub.texKind)
                bindTexture2D(shipProg, "uAlbedoTex", 0, texId)

                GLES30.glBindVertexArray(sub.vao)
                GLES30.glDrawElements(GLES30.GL_TRIANGLES, sub.indexCount, GLES30.GL_UNSIGNED_INT, 0)
            }
            GLES30.glDisable(GLES30.GL_CULL_FACE)

            // 3B. Draw Supporting Cumulus Carrier Cloud underneath the keel
            GLES30.glEnable(GLES30.GL_BLEND)
            GLES30.glBlendFunc(GLES30.GL_SRC_ALPHA, GLES30.GL_ONE_MINUS_SRC_ALPHA)
            GLES30.glDepthMask(false)

            GLES30.glUseProgram(carrierCloudProg)
            setMat4(carrierCloudProg, "uModel", shipMat)
            setMat4(carrierCloudProg, "uViewProj", viewProj)
            setFloat(carrierCloudProg, "uTime", simTime)
            setVec3(carrierCloudProg, "uSunDir", solar.sunDir)
            setVec3(carrierCloudProg, "uMoonDir", solar.moonDir)
            setFloat(carrierCloudProg, "uSunsetWeight", solar.sunsetWeight)
            setFloat(carrierCloudProg, "uNightWeight", solar.nightWeight)
            setVec3(carrierCloudProg, "uSunsetPrimary", sunsetPalette.primary)
            setVec3(carrierCloudProg, "uSunsetSecondary", sunsetPalette.secondary)
            setVec3(carrierCloudProg, "uCameraPos", camPos)
            bindTexture2D(carrierCloudProg, "uCloudDepthTex", 0, historyTex[currIdx])
            setVec2(carrierCloudProg, "uResolution", sceneW.toFloat(), sceneH.toFloat())
            setFloat(carrierCloudProg, "uCloudQuality", profile.cloudQualityFloat)

            GLES30.glBindVertexArray(model.carrierCloud.vao)
            GLES30.glDrawElements(GLES30.GL_TRIANGLES, model.carrierCloud.indexCount, GLES30.GL_UNSIGNED_INT, 0)

            GLES30.glDepthMask(true)
            GLES30.glDisable(GLES30.GL_BLEND)
        }
        GLES30.glDisable(GLES30.GL_DEPTH_TEST)

        // ============================================================
        // PASS 4: AgX Tone Mapping + Bloom + Dither -> Default Screen
        // ============================================================
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        GLES30.glViewport(0, 0, screenW, screenH)
        GLES30.glUseProgram(compositeProg)
        bindTexture2D(compositeProg, "uSceneTex", 0, sceneColorTex)
        bindTexture2D(compositeProg, "uBlueNoise", 1, textures.blueNoiseTex)
        setVec2(compositeProg, "uTexelSize", 1f / sceneW, 1f / sceneH)
        setFloat(compositeProg, "uExposure", settings.exposure)
        drawFullscreenQuad()
    }

    fun release() {
        shipModel?.release()
        shipModel = null
        textures.release()
        deleteRenderTargets()
        if (quadVao != 0) GLES30.glDeleteVertexArrays(1, intArrayOf(quadVao), 0)
        if (quadVbo != 0) GLES30.glDeleteBuffers(1, intArrayOf(quadVbo), 0)
        val progs = intArrayOf(cloudProg, temporalProg, blitProg, shipProg, carrierCloudProg, compositeProg)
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
        cloudW = (screenW * profile.cloudScale).toInt().coerceAtLeast(160)
        cloudH = (screenH * profile.cloudScale).toInt().coerceAtLeast(160)
        sceneW = (screenW * profile.shipScale).toInt().coerceAtLeast(360)
        sceneH = (screenH * profile.shipScale).toInt().coerceAtLeast(360)

        val raw = createColorFbo(cloudW, cloudH, withDepth = false)
        cloudRawFbo = raw.first; cloudRawTex = raw.second

        for (i in 0..1) {
            val h = createColorFbo(cloudW, cloudH, withDepth = false)
            historyFbo[i] = h.first; historyTex[i] = h.second
        }
        val sc = createColorFbo(sceneW, sceneH, withDepth = true)
        sceneFbo = sc.first; sceneColorTex = sc.second; sceneDepthRbo = sc.third
        historyValid = false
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

        // Fallback gracefully to RGBA8 if driver lacks EXT_color_buffer_half_float
        if (GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER) != GLES30.GL_FRAMEBUFFER_COMPLETE) {
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, texs[0])
            GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8, w, h, 0, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null)
        }
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        return Triple(fbos[0], texs[0], depthRbo)
    }

    private fun deleteRenderTargets() {
        val fbos = intArrayOf(cloudRawFbo, historyFbo[0], historyFbo[1], sceneFbo).filter { it != 0 }.toIntArray()
        if (fbos.isNotEmpty()) GLES30.glDeleteFramebuffers(fbos.size, fbos, 0)
        val texs = intArrayOf(cloudRawTex, historyTex[0], historyTex[1], sceneColorTex).filter { it != 0 }.toIntArray()
        if (texs.isNotEmpty()) GLES30.glDeleteTextures(texs.size, texs, 0)
        if (sceneDepthRbo != 0) GLES30.glDeleteRenderbuffers(1, intArrayOf(sceneDepthRbo), 0)
        cloudRawFbo = 0; cloudRawTex = 0
        historyFbo[0] = 0; historyFbo[1] = 0; historyTex[0] = 0; historyTex[1] = 0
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

    private fun bindTexture2D(prog: Int, name: String, unit: Int, texId: Int) {
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0 + unit)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, texId)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(prog, name), unit)
    }

    private fun bindTexture3D(prog: Int, name: String, unit: Int, texId: Int) {
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0 + unit)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_3D, texId)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(prog, name), unit)
    }

    private fun setVec3(prog: Int, name: String, v: Vec3) =
        GLES30.glUniform3f(GLES30.glGetUniformLocation(prog, name), v.x, v.y, v.z)

    private fun setVec2(prog: Int, name: String, x: Float, y: Float) =
        GLES30.glUniform2f(GLES30.glGetUniformLocation(prog, name), x, y)

    private fun setFloat(prog: Int, name: String, v: Float) =
        GLES30.glUniform1f(GLES30.glGetUniformLocation(prog, name), v)

    private fun setInt(prog: Int, name: String, v: Int) =
        GLES30.glUniform1i(GLES30.glGetUniformLocation(prog, name), v)

    private fun setMat4(prog: Int, name: String, m: FloatArray) =
        GLES30.glUniformMatrix4fv(GLES30.glGetUniformLocation(prog, name), 1, false, m, 0)
}
