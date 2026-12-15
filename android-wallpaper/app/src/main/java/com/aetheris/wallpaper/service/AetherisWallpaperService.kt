package com.aetheris.wallpaper.service

import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.os.Handler
import android.os.Looper
import android.service.wallpaper.WallpaperService
import android.view.Choreographer
import android.view.SurfaceHolder
import com.aetheris.wallpaper.data.SettingsRepository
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
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import kotlin.math.abs

/**
 * Native OpenGL ES 3.0 Live Wallpaper Service (zero WebView overhead).
 * Strictly halts the render loop when hidden, yields GPU headroom during active launcher
 * home-screen swipes so app icons scroll at full 60/90/120Hz, and runs zero Binder IPC per frame.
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

        @Volatile
        private var visible = false

        @Volatile
        private var launcherParallax = 0.5f

        @Volatile
        private var lastSwipeNs = 0L

        private var lastRenderNs = 0L

        override fun onCreate(surfaceHolder: SurfaceHolder?) {
            super.onCreate(surfaceHolder)
            setOffsetNotificationsEnabled(true)
            serviceScope.launch {
                repo.settingsFlow.collectLatest { updated ->
                    settingsRef.set(updated)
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
            val next = xOffset.coerceIn(0f, 1f)
            if (abs(next - launcherParallax) > 0.0008f) {
                lastSwipeNs = System.nanoTime()
            }
            launcherParallax = next
        }

        override fun doFrame(frameTimeNanos: Long) {
            if (!visible) return
            val thread = renderThread ?: return
            val settings = settingsRef.get()
            val isLauncherSwiping = (frameTimeNanos - lastSwipeNs) < 420_000_000L
            val minIntervalNs = thread.getFrameIntervalNs(settings, isLauncherSwiping)

            // 2.5ms tolerance aligns cleanly to display VSync divisors without double-drop cadence jitter
            if (lastRenderNs == 0L || (frameTimeNanos - lastRenderNs) >= (minIntervalNs - 2_500_000L).coerceAtLeast(0L)) {
                val dt = if (lastRenderNs == 0L) 0.016f else ((frameTimeNanos - lastRenderNs) / 1e9f)
                lastRenderNs = frameTimeNanos
                thread.requestDraw(dt, settings, launcherParallax)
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
            private val lock = ReentrantLock()
            private val wakeCondition = lock.newCondition()
            private var running = true
            private var drawPending = false
            private var pendingDt = 0.016f
            private var pendingSettings = WallpaperSettings()
            private var pendingParallax = 0.5f

            private var pendingResizeW = -1
            private var pendingResizeH = -1

            private var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
            private var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
            private var eglSurface: EGLSurface = EGL14.EGL_NO_SURFACE
            private val renderer = AetherisGlRenderer(applicationContext, governor)

            fun getFrameIntervalNs(s: WallpaperSettings, isLauncherSwiping: Boolean): Long =
                renderer.getTargetFrameIntervalNs(s, isLauncherSwiping)

            fun resize(w: Int, h: Int, s: WallpaperSettings) {
                lock.withLock {
                    pendingResizeW = w
                    pendingResizeH = h
                    pendingSettings = s
                    drawPending = true
                    wakeCondition.signalAll()
                }
            }

            fun requestDraw(dt: Float, s: WallpaperSettings, parallax: Float) {
                lock.withLock {
                    pendingDt = dt
                    pendingSettings = s
                    pendingParallax = parallax
                    drawPending = true
                    wakeCondition.signalAll()
                }
            }

            fun shutdown() {
                lock.withLock {
                    running = false
                    wakeCondition.signalAll()
                }
                runCatching { join(1200) }
            }

            override fun run() {
                if (!initEgl()) {
                    releaseEgl()
                    return
                }
                try {
                    renderer.onSurfaceCreated()

                    while (true) {
                        var dt = 0.016f
                        var s = WallpaperSettings()
                        var p = 0.5f
                        var rw = -1
                        var rh = -1
                        var shouldStop = false

                        lock.withLock {
                            while (running && !drawPending && pendingResizeW <= 0) {
                                wakeCondition.await()
                            }
                            if (!running) {
                                shouldStop = true
                            } else {
                                dt = pendingDt
                                s = pendingSettings
                                p = pendingParallax
                                rw = pendingResizeW
                                rh = pendingResizeH
                                pendingResizeW = -1
                                pendingResizeH = -1
                                drawPending = false
                            }
                        }

                        if (shouldStop) break

                        if (rw > 0 && rh > 0) {
                            renderer.onSurfaceChanged(rw, rh, s)
                        }
                        renderer.renderFrame(dt, s, p)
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
