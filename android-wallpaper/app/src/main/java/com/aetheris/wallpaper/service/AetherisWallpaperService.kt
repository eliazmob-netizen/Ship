package com.aetheris.wallpaper.service

import android.app.WallpaperManager
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.service.wallpaper.WallpaperService
import android.view.Choreographer
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.ViewConfiguration
import com.aetheris.wallpaper.data.SettingsRepository
import com.aetheris.wallpaper.data.WallpaperScrollMode
import com.aetheris.wallpaper.data.WallpaperSettings
import com.aetheris.wallpaper.data.WeatherSyncWorker
import com.aetheris.wallpaper.engine.AetherisGlRenderer
import com.aetheris.wallpaper.engine.DeviceGovernor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.locks.LockSupport
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.roundToInt

/**
 * Native OpenGL ES 3.0 Live Wallpaper Service.
 * - Yields GPU & CPU priority (THREAD_PRIORITY_LESS_FAVORABLE + swipe pacing) so 120Hz launchers
 *   such as Honor MagicOS / One UI scroll desktop icons with zero stutter.
 * - Hybrid multi-desktop panorama supporting native launcher xOffset AND virtual swipe paging
 *   when launchers (e.g. MagicOS) suppress or cancel offset notifications.
 */
class AetherisWallpaperService : WallpaperService() {

    override fun onCreate() {
        super.onCreate()
        WeatherSyncWorker.schedule(applicationContext)
    }

    override fun onCreateEngine(): Engine = AetherisEngine()

    inner class AetherisEngine : Engine(), Choreographer.FrameCallback {

        private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        private val settingsRef = AtomicReference(WallpaperSettings())
        private val governor by lazy { DeviceGovernor(applicationContext) }
        private val repo by lazy { SettingsRepository(applicationContext) }

        private var renderThread: RenderThread? = null
        private val mainHandler = Handler(Looper.getMainLooper())
        private val touchSlop: Float by lazy {
            ViewConfiguration.get(applicationContext).scaledTouchSlop.toFloat().coerceAtLeast(16f)
        }

        @Volatile
        private var visible = false

        @Volatile
        private var lockOnlyEngine = false

        @Volatile
        private var lastSwipeNs = 0L

        @Volatile
        private var cachedNormalIntervalNs = 1_000_000_000L / 40L

        @Volatile
        private var cachedSwipeIntervalNs = 1_000_000_000L / 20L

        private var lastRenderNs = 0L

        // Multi-desktop panorama state (native launcher offsets + virtual MagicOS fallback)
        private val panLock = Any()
        private var nativeOffset = 0.5f
        private var lastNativeOffset: Float? = null
        private var nativeMoveCount = 0
        private var hasNativeLauncherScroll = false
        private var lastNativeMoveMs = 0L
        private var detectedScreenCount = 0

        private var virtualPage = 0
        private var targetVirtualOffset = 0.0
        private var animatedVirtualOffset = 0.0
        private var lastPanStepMs = 0L

        // Touch tracking for Honor MagicOS / One UI swipe detection
        private var touchStartX = 0f
        private var touchStartY = 0f
        private var touchBestDx = 0f
        private var touchBestDy = 0f
        private var swipeConsumed = false
        private var isLiveDragging = false
        private var dragStartOffset = 0.0

        private var prevScrollMode: WallpaperScrollMode? = null
        private var prevScreenCount: Int = -1
        private var prevHomeIndex: Int = -1

        override fun onCreate(surfaceHolder: SurfaceHolder?) {
            super.onCreate(surfaceHolder)
            lockOnlyEngine = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                resolveIsLockOnly(wallpaperFlags)
            } else {
                false
            }
            setOffsetNotificationsEnabled(true)
            setTouchEventsEnabled(!lockOnlyEngine)

            serviceScope.launch {
                repo.settingsFlow.collectLatest { updated ->
                    settingsRef.set(updated)
                    syncPagingConfig(updated)
                }
            }
        }

        private fun resolveIsLockOnly(flags: Int): Boolean {
            return (flags and WallpaperManager.FLAG_LOCK) != 0 &&
                (flags and WallpaperManager.FLAG_SYSTEM) == 0
        }

        override fun onWallpaperFlagsChanged(which: Int) {
            super.onWallpaperFlagsChanged(which)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val nextLockOnly = resolveIsLockOnly(which)
                if (nextLockOnly != lockOnlyEngine) {
                    lockOnlyEngine = nextLockOnly
                    setTouchEventsEnabled(!lockOnlyEngine)
                }
            }
        }

        private fun syncPagingConfig(s: WallpaperSettings) {
            synchronized(panLock) {
                val pages = s.screenCount.coerceIn(2, 9)
                val home = s.homeScreenIndex.coerceIn(1, pages)
                if (prevScrollMode != s.scrollMode || prevScreenCount != pages || prevHomeIndex != home) {
                    prevScrollMode = s.scrollMode
                    prevScreenCount = pages
                    prevHomeIndex = home
                    hasNativeLauncherScroll = false
                    lastNativeOffset = null
                    nativeMoveCount = 0
                    virtualPage = (home - 1).coerceIn(0, pages - 1)
                    val homeFrac = virtualPage.toDouble() / (pages - 1).toDouble()
                    targetVirtualOffset = homeFrac
                    animatedVirtualOffset = homeFrac
                } else {
                    virtualPage = virtualPage.coerceIn(0, pages - 1)
                    targetVirtualOffset = virtualPage.toDouble() / (pages - 1).toDouble()
                }
            }
        }

        private fun currentTargetOffset(): Float {
            val s = settingsRef.get()
            if (lockOnlyEngine || s.scrollMode != WallpaperScrollMode.PANORAMA) {
                return 0.5f
            }
            synchronized(panLock) {
                val now = SystemClock.uptimeMillis()
                if (!hasNativeLauncherScroll) {
                    val dt = if (lastPanStepMs == 0L) 16L else (now - lastPanStepMs).coerceIn(1L, 64L)
                    lastPanStepMs = now
                    val alpha = (1.0 - exp(-dt / 85.0)).coerceIn(0.05, 0.45)
                    val diff = targetVirtualOffset - animatedVirtualOffset
                    animatedVirtualOffset = if (abs(diff) > 0.0005) {
                        animatedVirtualOffset + diff * alpha
                    } else {
                        targetVirtualOffset
                    }
                    return animatedVirtualOffset.toFloat().coerceIn(0f, 1f)
                } else {
                    lastPanStepMs = 0L
                    return nativeOffset.coerceIn(0f, 1f)
                }
            }
        }

        override fun onSurfaceCreated(holder: SurfaceHolder) {
            super.onSurfaceCreated(holder)
            renderThread?.shutdown()
            renderThread = RenderThread(holder).also { it.start() }
        }

        override fun onSurfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
            super.onSurfaceChanged(holder, format, width, height)
            renderThread?.resize(width, height, settingsRef.get())
        }

        override fun onVisibilityChanged(visible: Boolean) {
            super.onVisibilityChanged(visible)
            this.visible = visible
            if (visible) {
                lastRenderNs = 0L
                scheduleNextFrame()
            } else {
                mainHandler.post {
                    Choreographer.getInstance().removeFrameCallback(this)
                }
            }
        }

        override fun onOffsetsChanged(
            xOffset: Float,
            yOffset: Float,
            xOffsetStep: Float,
            yOffsetStep: Float,
            xPixelOffset: Int,
            yPixelOffset: Int
        ) {
            if (!xOffset.isFinite()) return
            val clamped = xOffset.coerceIn(0f, 1f)

            synchronized(panLock) {
                nativeOffset = clamped
                if (!isPreview && !lockOnlyEngine) {
                    val hasStepSupport = xOffsetStep.isFinite() && xOffsetStep > 0.001f
                    if (!hasStepSupport) {
                        hasNativeLauncherScroll = false
                        lastNativeOffset = null
                        nativeMoveCount = 0
                    } else {
                        val prevNative = lastNativeOffset
                        lastNativeOffset = clamped
                        if (prevNative != null) {
                            val delta = abs(clamped - prevNative)
                            if (delta > 0.002f) {
                                lastNativeMoveMs = SystemClock.uptimeMillis()
                                lastSwipeNs = System.nanoTime()
                                if (delta < 0.45f || nativeMoveCount >= 1) {
                                    hasNativeLauncherScroll = true
                                }
                                nativeMoveCount++
                            }
                        }
                    }

                    val pages = if (xOffsetStep.isFinite()) {
                        when {
                            xOffsetStep > 0.001f && xOffsetStep < 0.99f ->
                                ((1.0f / xOffsetStep).roundToInt() + 1).coerceIn(2, 12)
                            xOffsetStep >= 0.99f -> 2
                            else -> null
                        }
                    } else {
                        null
                    }
                    if (pages != null && pages != detectedScreenCount) {
                        detectedScreenCount = pages
                        serviceScope.launch {
                            repo.setDetectedScreenCount(pages)
                        }
                    }
                }
            }
        }

        override fun onTouchEvent(event: MotionEvent) {
            super.onTouchEvent(event)
            if (lockOnlyEngine) return

            // Immediately yield GPU bandwidth during any active touch/scroll on the launcher (Honor MagicOS fix)
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN,
                MotionEvent.ACTION_MOVE -> {
                    lastSwipeNs = System.nanoTime()
                }
            }

            val s = settingsRef.get()
            if (s.scrollMode != WallpaperScrollMode.PANORAMA) return

            synchronized(panLock) {
                val nativeRecentlyActive = hasNativeLauncherScroll &&
                    (SystemClock.uptimeMillis() - lastNativeMoveMs) < 1500L
                if (nativeRecentlyActive) return

                val pages = s.screenCount.coerceIn(2, 9)
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        touchStartX = event.x
                        touchStartY = event.y
                        touchBestDx = 0f
                        touchBestDy = 0f
                        swipeConsumed = false
                        isLiveDragging = false
                        dragStartOffset = animatedVirtualOffset
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = event.x - touchStartX
                        val dy = event.y - touchStartY
                        if (abs(dx) > abs(touchBestDx)) touchBestDx = dx
                        if (abs(dy) > abs(touchBestDy)) touchBestDy = dy

                        if (!swipeConsumed && abs(dx) > touchSlop && abs(dx) > abs(dy) * 1.2f) {
                            isLiveDragging = true
                            val screenW = resources.displayMetrics.widthPixels.coerceAtLeast(360).toFloat()
                            val pageDelta = (-dx / (screenW * 0.85f)).toDouble()
                            val stepPerPage = 1.0 / (pages - 1).toDouble()
                            targetVirtualOffset = (dragStartOffset + pageDelta * stepPerPage).coerceIn(0.0, 1.0)
                            lastSwipeNs = System.nanoTime()
                        }
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        lastSwipeNs = System.nanoTime()
                        if (!swipeConsumed) {
                            val dx = event.x - touchStartX
                            val dy = event.y - touchStartY
                            val effDx = if (abs(dx) >= abs(touchBestDx)) dx else touchBestDx
                            val effDy = if (abs(dy) >= abs(touchBestDy)) dy else touchBestDy
                            // Launchers like MagicOS / One UI often intercept horizontal drags and send
                            // ACTION_CANCEL after ~8-14px; catch that gesture for fallback page panning.
                            val endThreshold = if (event.actionMasked == MotionEvent.ACTION_CANCEL) {
                                maxOf(touchSlop * 0.35f, 8f)
                            } else {
                                maxOf(touchSlop * 0.65f, 14f)
                            }
                            if (abs(effDx) >= endThreshold && abs(effDx) > abs(effDy) * 1.1f) {
                                swipeConsumed = true
                                hasNativeLauncherScroll = false
                                val deltaPage = if (effDx < 0f) 1 else -1
                                virtualPage = (virtualPage + deltaPage).coerceIn(0, pages - 1)
                                targetVirtualOffset = virtualPage.toDouble() / (pages - 1).toDouble()
                            } else if (isLiveDragging) {
                                targetVirtualOffset = virtualPage.toDouble() / (pages - 1).toDouble()
                            }
                        }
                        isLiveDragging = false
                    }
                }
            }
        }

        override fun doFrame(frameTimeNanos: Long) {
            if (!visible) return
            val thread = renderThread ?: return
            // Keep UI thread completely lock-free & free of Binder calls
            val isLauncherSwiping = (frameTimeNanos - lastSwipeNs) < 620_000_000L
            val minIntervalNs = if (isLauncherSwiping) cachedSwipeIntervalNs else cachedNormalIntervalNs

            if (lastRenderNs == 0L || (frameTimeNanos - lastRenderNs) >= (minIntervalNs - 2_500_000L).coerceAtLeast(0L)) {
                val dt = if (lastRenderNs == 0L) 0.016f else ((frameTimeNanos - lastRenderNs) / 1e9f)
                lastRenderNs = frameTimeNanos
                thread.requestDraw(dt, isLauncherSwiping)
            }
            Choreographer.getInstance().postFrameCallback(this)
        }

        private fun scheduleNextFrame() {
            mainHandler.post {
                Choreographer.getInstance().removeFrameCallback(this)
                if (visible) Choreographer.getInstance().postFrameCallback(this)
            }
        }

        override fun onSurfaceDestroyed(holder: SurfaceHolder) {
            visible = false
            mainHandler.post {
                Choreographer.getInstance().removeFrameCallback(this)
            }
            renderThread?.shutdown()
            renderThread = null
            super.onSurfaceDestroyed(holder)
        }

        override fun onDestroy() {
            serviceScope.cancel()
            super.onDestroy()
        }

        private inner class RenderThread(private val holder: SurfaceHolder) : Thread("Aetheris-GL") {
            private val drawPending = AtomicBoolean(false)
            private val running = AtomicBoolean(true)

            @Volatile
            private var pendingDt = 0.016f

            @Volatile
            private var pendingSwiping = false

            private val pendingResizeW = AtomicInteger(-1)
            private val pendingResizeH = AtomicInteger(-1)

            private var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
            private var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
            private var eglSurface: EGLSurface = EGL14.EGL_NO_SURFACE
            private val renderer = AetherisGlRenderer(applicationContext, governor)

            fun resize(w: Int, h: Int, s: WallpaperSettings) {
                pendingResizeW.set(w)
                pendingResizeH.set(h)
                drawPending.set(true)
                cachedNormalIntervalNs = renderer.getTargetFrameIntervalNs(s, isLauncherSwiping = false)
                cachedSwipeIntervalNs = renderer.getTargetFrameIntervalNs(s, isLauncherSwiping = true)
                LockSupport.unpark(this)
            }

            fun requestDraw(dt: Float, isSwiping: Boolean) {
                pendingDt = dt
                pendingSwiping = isSwiping
                drawPending.set(true)
                LockSupport.unpark(this)
            }

            fun shutdown() {
                running.set(false)
                LockSupport.unpark(this)
                runCatching { join(1200) }
            }

            override fun run() {
                runCatching {
                    Process.setThreadPriority(Process.THREAD_PRIORITY_LESS_FAVORABLE)
                }
                if (!initEgl()) {
                    releaseEgl()
                    return
                }
                try {
                    renderer.onSurfaceCreated()

                    while (running.get()) {
                        while (running.get() && !drawPending.getAndSet(false) && pendingResizeW.get() <= 0) {
                            LockSupport.park(this)
                        }
                        if (!running.get()) break

                        val dt = pendingDt
                        val swiping = pendingSwiping
                        val rw = pendingResizeW.getAndSet(-1)
                        val rh = pendingResizeH.getAndSet(-1)

                        val s = settingsRef.get()
                        cachedNormalIntervalNs = renderer.getTargetFrameIntervalNs(s, isLauncherSwiping = false)
                        cachedSwipeIntervalNs = renderer.getTargetFrameIntervalNs(s, isLauncherSwiping = true)

                        if (rw > 0 && rh > 0) {
                            renderer.onSurfaceChanged(rw, rh, s)
                        }

                        val offset = currentTargetOffset()
                        renderer.renderFrame(
                            dtSec = dt,
                            settings = s,
                            targetParallax = offset,
                            isLauncherSwiping = swiping,
                            disablePanorama = lockOnlyEngine
                        )
                        EGL14.eglSwapBuffers(eglDisplay, eglSurface)
                    }
                } finally {
                    releaseEgl()
                }
            }

            private fun initEgl(): Boolean {
                eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
                val vers = IntArray(2)
                if (!EGL14.eglInitialize(eglDisplay, vers, 0, vers, 1)) return false

                val attribList = intArrayOf(
                    EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT or 0x0040, // EGL_OPENGL_ES3_BIT_KHR
                    EGL14.EGL_RED_SIZE, 8,
                    EGL14.EGL_GREEN_SIZE, 8,
                    EGL14.EGL_BLUE_SIZE, 8,
                    EGL14.EGL_ALPHA_SIZE, 8,
                    EGL14.EGL_NONE
                )
                val configs = arrayOfNulls<EGLConfig>(1)
                val numConfig = IntArray(1)
                EGL14.eglChooseConfig(eglDisplay, attribList, 0, configs, 0, 1, numConfig, 0)
                val config = configs[0] ?: return false

                val ctxAttribs = intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE)
                eglContext = EGL14.eglCreateContext(eglDisplay, config, EGL14.EGL_NO_CONTEXT, ctxAttribs, 0)
                eglSurface = EGL14.eglCreateWindowSurface(eglDisplay, config, holder.surface, intArrayOf(EGL14.EGL_NONE), 0)
                if (!EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)) return false
                // Choreographer paces VSync; swapInterval=0 prevents double-VSync stalls while Launcher is compositing
                EGL14.eglSwapInterval(eglDisplay, 0)
                return true
            }

            private fun releaseEgl() {
                renderer.release()
                if (eglDisplay != EGL14.EGL_NO_DISPLAY) {
                    EGL14.eglMakeCurrent(eglDisplay, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
                    if (eglSurface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(eglDisplay, eglSurface)
                    if (eglContext != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(eglDisplay, eglContext)
                    EGL14.eglTerminate(eglDisplay)
                }
                eglDisplay = EGL14.EGL_NO_DISPLAY
                eglContext = EGL14.EGL_NO_CONTEXT
                eglSurface = EGL14.EGL_NO_SURFACE
            }

            init {
                setUncaughtExceptionHandler { _, _ -> releaseEgl() }
            }
        }
    }
}
