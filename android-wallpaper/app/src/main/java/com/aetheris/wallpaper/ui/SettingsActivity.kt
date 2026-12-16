package com.aetheris.wallpaper.ui

import android.app.WallpaperManager
import android.content.ComponentName
import android.content.Intent
import android.opengl.GLSurfaceView
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.KeyboardArrowLeft
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import com.aetheris.wallpaper.data.AppMode
import com.aetheris.wallpaper.data.CameraMode
import com.aetheris.wallpaper.data.FlightDirection
import com.aetheris.wallpaper.data.SettingsRepository
import com.aetheris.wallpaper.data.ShipPreset
import com.aetheris.wallpaper.data.ShipQuality
import com.aetheris.wallpaper.data.SunsetStyle
import com.aetheris.wallpaper.data.WallpaperScrollMode
import com.aetheris.wallpaper.data.WallpaperSettings
import com.aetheris.wallpaper.engine.AetherisGlRenderer
import com.aetheris.wallpaper.engine.DeviceGovernor
import com.aetheris.wallpaper.engine.SolarCalculator
import com.aetheris.wallpaper.service.AetherisWallpaperService
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.TextStyle
import java.util.Locale
import java.util.concurrent.atomic.AtomicReference
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.roundToInt

private val COMPASS_POINTS: List<Pair<String, Float>> = listOf(
    "С" to 0f,
    "СВ" to 45f,
    "В" to 90f,
    "ЮВ" to 135f,
    "Ю" to 180f,
    "ЮЗ" to 225f,
    "З" to 270f,
    "СЗ" to 315f
)

private val MANUAL_SUNSET_CYCLE: List<SunsetStyle> = listOf(
    SunsetStyle.AMBER_GOLD,
    SunsetStyle.CRIMSON_HORIZON,
    SunsetStyle.ROSE_VIOLET,
    SunsetStyle.VOLCANIC_MAGENTA,
    SunsetStyle.NORDIC_COPPER
)

class SettingsActivity : ComponentActivity() {

    private lateinit var repository: SettingsRepository

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        repository = SettingsRepository(applicationContext)

        setContent {
            val darkPalette = darkColorScheme(
                primary = Color(0xFFF59E0B),
                onPrimary = Color(0xFF0A0D14),
                background = Color(0xFF070A10),
                surface = Color(0xFF101624),
                onBackground = Color(0xFFF1F5F9),
                onSurface = Color(0xFFF1F5F9)
            )
            MaterialTheme(colorScheme = darkPalette) {
                AetherisSettingsScreen(
                    repository = repository,
                    onApplyLiveWallpaper = { openLiveWallpaperPicker() }
                )
            }
        }
    }

    private fun openLiveWallpaperPicker() {
        val intent = Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER).apply {
            putExtra(
                WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT,
                ComponentName(this@SettingsActivity, AetherisWallpaperService::class.java)
            )
        }
        runCatching { startActivity(intent) }.onFailure {
            startActivity(Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AetherisSettingsScreen(
    repository: SettingsRepository,
    onApplyLiveWallpaper: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val settings by repository.settingsFlow.collectAsState(initial = WallpaperSettings())
    val settingsRef = remember { AtomicReference(settings) }.apply { set(settings) }
    val compactParallaxRef = remember { AtomicReference(0.5f) }
    val governor = remember { DeviceGovernor(context) }
    val profile = remember(settings.shipQuality) { governor.resolve(settings.shipQuality) }
    var showAbout by remember { mutableStateOf(false) }
    var fullScreenPreviewOpen by remember { mutableStateOf(false) }
    var previewDesktopIndex by remember { mutableStateOf<Int?>(null) }

    val pages = settings.screenCount.coerceIn(2, 9)
    val clampedHome = settings.homeScreenIndex.coerceIn(1, pages)
    val activePreviewDesktop = (previewDesktopIndex ?: clampedHome).coerceIn(1, pages)
    compactParallaxRef.set(
        if (settings.scrollMode == WallpaperScrollMode.PANORAMA) {
            (activePreviewDesktop - 1).toFloat() / (pages - 1).toFloat()
        } else {
            0.5f
        }
    )

    val updateSettings: ((WallpaperSettings) -> WallpaperSettings) -> Unit = { transform ->
        scope.launch { repository.update(transform) }
    }

    val selectSunsetStyle: (SunsetStyle) -> Unit = { style ->
        updateSettings { cur ->
            val nextMode = if (cur.appMode == AppMode.NOON || cur.appMode == AppMode.NIGHT || cur.appMode == AppMode.AUTO) {
                AppMode.SUNSET
            } else {
                cur.appMode
            }
            cur.copy(sunsetStyle = style, appMode = nextMode)
        }
    }

    val stepSunsetStyle: (Int) -> Unit = { delta ->
        val curIdx = MANUAL_SUNSET_CYCLE.indexOf(settings.sunsetStyle)
        val baseIdx = if (curIdx >= 0) curIdx else 0
        val nextIdx = ((baseIdx + delta) % MANUAL_SUNSET_CYCLE.size + MANUAL_SUNSET_CYCLE.size) % MANUAL_SUNSET_CYCLE.size
        selectSunsetStyle(MANUAL_SUNSET_CYCLE[nextIdx])
    }

    val glbLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            runCatching {
                context.contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            }
            var displayName = "CustomShip.glb"
            context.contentResolver.query(uri, null, null, null, null)?.use { c ->
                val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0 && c.moveToFirst()) {
                    displayName = c.getString(idx) ?: displayName
                }
            }
            updateSettings {
                it.copy(
                    shipEnabled = true,
                    shipPreset = ShipPreset.CUSTOM,
                    customGlbUri = uri.toString(),
                    customGlbName = displayName
                )
            }
        }
    }

    val dailySunset = remember { SolarCalculator.getDailySunsetConfig() }
    val dailyPaletteName = remember(dailySunset) { SolarCalculator.getPalette(dailySunset.style).name }
    val activeSpeedKnots = remember(settings.cameraMode, settings.flightSpeed) {
        (88f * settings.cameraMode.speedMultiplier * settings.flightSpeed * 1.94384f).roundToInt()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF070A10))
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Live native OpenGL ES 3.0 Preview Viewport
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(270.dp)
                    .background(Color.Black)
                    .clickable { fullScreenPreviewOpen = true }
            ) {
                AetherisPreviewGlView(
                    settingsRef = settingsRef,
                    parallaxRef = compactParallaxRef,
                    governor = governor,
                    paused = fullScreenPreviewOpen,
                    modifier = Modifier.fillMaxSize()
                )
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(68.dp)
                        .align(Alignment.BottomCenter)
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(Color.Transparent, Color(0xFF070A10))
                            )
                        )
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .padding(top = 8.dp, start = 16.dp, end = 12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text(
                            text = "AETHERIS",
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 3.sp,
                            color = Color.White
                        )
                        Text(
                            text = "${profile.effectiveQuality.titleRu} · ${profile.targetFps} FPS · $activeSpeedKnots уз",
                            fontSize = 11.sp,
                            color = Color(0xFFFBBF24)
                        )
                    }
                    Row {
                        IconButton(
                            onClick = { updateSettings { WallpaperSettings() } }
                        ) {
                            Icon(Icons.Default.Refresh, contentDescription = "Сбросить настройки", tint = Color.White)
                        }
                        IconButton(onClick = { showAbout = true }) {
                            Icon(Icons.Default.Info, contentDescription = "О нас", tint = Color.White)
                        }
                    }
                }

                // Interactive Full-Screen Preview button
                Surface(
                    onClick = { fullScreenPreviewOpen = true },
                    shape = RoundedCornerShape(10.dp),
                    color = Color(0xCC0A0E17),
                    border = BorderStroke(1.dp, Color(0x66F59E0B)),
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = 14.dp, bottom = 14.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            Icons.Default.PlayArrow,
                            contentDescription = null,
                            tint = Color(0xFFF59E0B),
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(
                            text = "На весь экран",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color.White
                        )
                    }
                }
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                // 1. Scene Mode Selection (Auto / Noon / Sunset / August Night / Demo Sunset / Manual)
                SectionCard(title = "Время и режим сцены") {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        AppMode.entries.forEach { mode ->
                            SelectorTile(
                                label = mode.titleRu,
                                selected = settings.appMode == mode,
                                onClick = { updateSettings { it.copy(appMode = mode) } }
                            )
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    val desc = when (settings.appMode) {
                        AppMode.SUNSET -> {
                            val activeStyleName = if (settings.sunsetStyle == SunsetStyle.AUTO) {
                                "Закат дня: $dailyPaletteName"
                            } else {
                                "Стиль: ${settings.sunsetStyle.titleRu}"
                            }
                            activeStyleName
                        }
                        else -> settings.appMode.subtitleRu
                    }
                    Text(desc, fontSize = 12.sp, color = Color(0xFF94A3B8))

                    Spacer(Modifier.height(8.dp))
                    val h = settings.manualHour.toInt()
                    val m = ((settings.manualHour - h) * 60f).roundToInt().coerceIn(0, 59)
                    SettingSlider(
                        label = "Время суток (ручной сдвиг)",
                        value = settings.manualHour,
                        valueText = String.format(Locale.US, "%02d:%02d", h, m),
                        range = 0f..23.95f,
                        onValueChange = { v ->
                            updateSettings { it.copy(manualHour = v, appMode = AppMode.MANUAL) }
                        }
                    )
                }

                // 2. Sunset Style Carousel & Palette Selector (always visible!)
                SectionCard(title = "Варианты заката (5 стилей + авто)") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        OutlinedButton(
                            onClick = { stepSunsetStyle(-1) },
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, Color(0xFF334155))
                        ) {
                            Icon(Icons.Default.KeyboardArrowLeft, contentDescription = "Предыдущий закат", tint = Color.White)
                        }
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            val shownTitle = if (settings.sunsetStyle == SunsetStyle.AUTO) {
                                "Авто ($dailyPaletteName)"
                            } else {
                                settings.sunsetStyle.titleRu
                            }
                            Text(
                                text = shownTitle,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color(settings.sunsetStyle.swatchHex)
                            )
                            Text(
                                text = "Нажмите стрелки или палитру ниже",
                                fontSize = 11.sp,
                                color = Color(0xFF64748B)
                            )
                        }
                        OutlinedButton(
                            onClick = { stepSunsetStyle(1) },
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, Color(0xFF334155))
                        ) {
                            Icon(Icons.Default.KeyboardArrowRight, contentDescription = "Следующий закат", tint = Color.White)
                        }
                    }

                    Spacer(Modifier.height(10.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        SunsetStyle.entries.forEach { style ->
                            val selected = settings.sunsetStyle == style
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (selected) Color(0xFFF59E0B) else Color(0xFF1A2234))
                                    .clickable { selectSunsetStyle(style) }
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(10.dp)
                                        .clip(CircleShape)
                                        .background(Color(style.swatchHex))
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = style.titleRu,
                                    fontSize = 12.sp,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                    color = if (selected) Color(0xFF0A0D14) else Color(0xFFE2E8F0)
                                )
                            }
                        }
                    }
                }

                // 3. Course, Flight Direction, Camera Altitude & Lens
                SectionCard(title = "Курс, высота и камера") {
                    Text("Направление полёта", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                    Spacer(Modifier.height(6.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        FlightDirection.entries.forEach { dir ->
                            SelectorTile(
                                label = dir.titleRu,
                                selected = settings.flightDirection == dir,
                                onClick = { updateSettings { it.copy(flightDirection = dir) } }
                            )
                        }
                    }

                    if (settings.flightDirection == FlightDirection.CARDINAL) {
                        Spacer(Modifier.height(10.dp))
                        Text("Сторона света", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                        Spacer(Modifier.height(6.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            COMPASS_POINTS.forEach { (label, deg) ->
                                SelectorTile(
                                    label = label,
                                    selected = settings.flightCardinalDeg == deg,
                                    onClick = { updateSettings { it.copy(flightCardinalDeg = deg) } }
                                )
                            }
                        }
                    }

                    if (settings.flightDirection == FlightDirection.FREE) {
                        Spacer(Modifier.height(8.dp))
                        SettingSlider(
                            label = "Курс полёта",
                            value = settings.manualHeadingDeg,
                            valueText = "${settings.manualHeadingDeg.roundToInt()}°",
                            range = 0f..359f,
                            onValueChange = { v -> updateSettings { it.copy(manualHeadingDeg = v) } }
                        )
                    }

                    Spacer(Modifier.height(10.dp))
                    Text("Эшелон высоты", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                    Spacer(Modifier.height(6.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        CameraMode.entries.forEach { mode ->
                            SelectorTile(
                                label = "${mode.titleRu} (${mode.targetAltitude.toInt()} м)",
                                selected = settings.cameraMode == mode,
                                onClick = {
                                    updateSettings {
                                        it.copy(
                                            cameraMode = mode,
                                            cameraPitchDeg = mode.targetPitchDeg
                                        )
                                    }
                                }
                            )
                        }
                    }

                    Spacer(Modifier.height(10.dp))
                    SettingSlider(
                        label = "Скорость полёта",
                        value = settings.flightSpeed,
                        valueText = "${String.format(Locale.US, "%.1f", settings.flightSpeed)}× ($activeSpeedKnots уз)",
                        range = 0f..6f,
                        onValueChange = { v -> updateSettings { it.copy(flightSpeed = v) } }
                    )
                    SettingSlider(
                        label = "Масштаб сцены (облака + корабль)",
                        value = settings.sceneZoomScale,
                        valueText = "${String.format(Locale.US, "%.2f", settings.sceneZoomScale)}×",
                        range = 0.50f..1.50f,
                        onValueChange = { v -> updateSettings { it.copy(sceneZoomScale = v) } }
                    )
                    SettingSlider(
                        label = "Высота кадра (облака + корабль)",
                        value = settings.sceneVerticalOffset,
                        valueText = run {
                            val pct = (settings.sceneVerticalOffset * 100f).roundToInt()
                            when {
                                pct > 0 -> "+$pct% (выше)"
                                pct < 0 -> "$pct% (ниже)"
                                else -> "0% (центр)"
                            }
                        },
                        range = -1.0f..1.0f,
                        onValueChange = { v -> updateSettings { it.copy(sceneVerticalOffset = v) } }
                    )
                    SettingSlider(
                        label = "Наклон камеры",
                        value = settings.cameraPitchDeg,
                        valueText = "${String.format(Locale.US, "%.1f", settings.cameraPitchDeg)}°",
                        range = -30f..20f,
                        onValueChange = { v -> updateSettings { it.copy(cameraPitchDeg = v) } }
                    )
                    SettingSlider(
                        label = "Эффект линзы",
                        value = settings.lensEffect,
                        valueText = "${(settings.lensEffect * 100).roundToInt()}%",
                        range = 0f..1f,
                        onValueChange = { v -> updateSettings { it.copy(lensEffect = v) } }
                    )
                    SettingSlider(
                        label = "Изгиб облачного горизонта",
                        value = settings.lensBend,
                        valueText = "${(settings.lensBend * 100).roundToInt()}%",
                        range = -1f..1f,
                        onValueChange = { v -> updateSettings { it.copy(lensBend = v) } }
                    )
                }

                // 3b. Multi-Desktop Panorama & Specific Desktop Frame Binding
                SectionCard(title = "Рабочие столы (несколько экранов)") {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        WallpaperScrollMode.entries.forEach { mode ->
                            SelectorTile(
                                label = mode.titleRu,
                                selected = settings.scrollMode == mode,
                                onClick = { updateSettings { it.copy(scrollMode = mode) } }
                            )
                        }
                    }

                    if (settings.scrollMode == WallpaperScrollMode.PANORAMA) {
                        Spacer(Modifier.height(10.dp))
                        Text("Сколько всего рабочих столов", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                        Spacer(Modifier.height(6.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            for (count in 2..7) {
                                SelectorTile(
                                    label = "$count",
                                    selected = pages == count,
                                    onClick = {
                                        previewDesktopIndex = null
                                        updateSettings { cur ->
                                            cur.copy(
                                                screenCount = count,
                                                homeScreenIndex = cur.homeScreenIndex.coerceIn(1, count)
                                            )
                                        }
                                    }
                                )
                            }
                            if (settings.detectedScreenCount >= 2 && settings.detectedScreenCount != pages) {
                                SelectorTile(
                                    label = "Оболочка: ${settings.detectedScreenCount}",
                                    selected = false,
                                    onClick = {
                                        val d = settings.detectedScreenCount.coerceIn(2, 9)
                                        previewDesktopIndex = null
                                        updateSettings { cur ->
                                            cur.copy(
                                                screenCount = d,
                                                homeScreenIndex = cur.homeScreenIndex.coerceIn(1, d)
                                            )
                                        }
                                    }
                                )
                            }
                        }

                        Spacer(Modifier.height(10.dp))
                        Text("Привязать главный кадр к столу №", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                        Spacer(Modifier.height(6.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            for (idx in 1..pages) {
                                SelectorTile(
                                    label = if (idx == clampedHome) "$idx (основной)" else "$idx",
                                    selected = idx == clampedHome,
                                    onClick = {
                                        previewDesktopIndex = null
                                        updateSettings { it.copy(homeScreenIndex = idx) }
                                    }
                                )
                            }
                        }

                        Spacer(Modifier.height(10.dp))
                        Text("Проверить вид на рабочем столе", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                        Spacer(Modifier.height(6.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            val homeFrac = (clampedHome - 1).toFloat() / (pages - 1).toFloat()
                            val signedSpan = if (settings.scrollReverse) -settings.scrollSpanDeg else settings.scrollSpanDeg
                            for (idx in 1..pages) {
                                val idxFrac = (idx - 1).toFloat() / (pages - 1).toFloat()
                                val offsetDeg = ((idxFrac - homeFrac) * signedSpan).roundToInt()
                                val degStr = if (offsetDeg > 0) "+$offsetDeg°" else "$offsetDeg°"
                                SelectorTile(
                                    label = if (idx == clampedHome) "$idx центр (0°)" else "$idx ($degStr)",
                                    selected = activePreviewDesktop == idx,
                                    onClick = {
                                        previewDesktopIndex = if (idx == clampedHome) null else idx
                                    }
                                )
                            }
                        }

                        Spacer(Modifier.height(10.dp))
                        SettingSlider(
                            label = "Размах панорамы по столам",
                            value = settings.scrollSpanDeg,
                            valueText = "${settings.scrollSpanDeg.roundToInt()}°",
                            range = 20f..180f,
                            onValueChange = { v -> updateSettings { it.copy(scrollSpanDeg = v) } }
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Направление перелистывания", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                            SelectorTile(
                                label = if (settings.scrollReverse) "Обратное" else "Обычное",
                                selected = settings.scrollReverse,
                                onClick = { updateSettings { it.copy(scrollReverse = !it.scrollReverse) } }
                            )
                        }
                    }
                }

                // 4. Ship Selection, Motion, Transform & Quality
                SectionCard(title = "Небесный корабль") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Корабль в небе", fontSize = 13.sp, color = Color(0xFFE2E8F0))
                        SelectorTile(
                            label = if (settings.shipEnabled) "Включён" else "Выключен",
                            selected = settings.shipEnabled,
                            onClick = { updateSettings { it.copy(shipEnabled = !it.shipEnabled) } }
                        )
                    }

                    Spacer(Modifier.height(10.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        ShipPreset.entries.forEach { preset ->
                            SelectorTile(
                                label = if (preset == ShipPreset.CUSTOM && settings.customGlbName != null) {
                                    settings.customGlbName!!
                                } else preset.titleRu,
                                selected = settings.shipPreset == preset,
                                onClick = {
                                    if (preset == ShipPreset.CUSTOM && settings.customGlbUri == null) {
                                        glbLauncher.launch(arrayOf("model/gltf-binary", "application/octet-stream", "*/*"))
                                    } else {
                                        updateSettings { it.copy(shipPreset = preset, shipEnabled = true) }
                                    }
                                }
                            )
                        }
                    }

                    Spacer(Modifier.height(8.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = {
                                glbLauncher.launch(arrayOf("model/gltf-binary", "application/octet-stream", "*/*"))
                            },
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, Color(0xFF334155))
                        ) {
                            Icon(Icons.Default.Add, contentDescription = null, tint = Color(0xFFF59E0B))
                            Spacer(Modifier.width(6.dp))
                            Text("Загрузить .GLB", color = Color.White, fontSize = 12.sp)
                        }
                        OutlinedButton(
                            onClick = {
                                updateSettings { it.copy(shipModelYawDeg = (it.shipModelYawDeg + 180) % 360) }
                            },
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, Color(0xFF334155))
                        ) {
                            Text("Развернуть 180°", color = Color.White, fontSize = 12.sp)
                        }
                        OutlinedButton(
                            onClick = {
                                updateSettings { it.copy(shipModelYawDeg = (it.shipModelYawDeg + 90) % 360) }
                            },
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, Color(0xFF334155))
                        ) {
                            Text("Поворот: ${settings.shipModelYawDeg}°", color = Color.White, fontSize = 12.sp)
                        }
                    }

                    Spacer(Modifier.height(10.dp))
                    SettingSlider(
                        label = "Масштаб корабля",
                        value = settings.shipModelScale,
                        valueText = "${String.format(Locale.US, "%.2f", settings.shipModelScale)}×",
                        range = 0.4f..2.2f,
                        onValueChange = { v -> updateSettings { it.copy(shipModelScale = v) } }
                    )
                    SettingSlider(
                        label = "Скорость качки и парусов",
                        value = settings.shipSpeed,
                        valueText = "${String.format(Locale.US, "%.1f", settings.shipSpeed)}×",
                        range = 0f..2.5f,
                        onValueChange = { v -> updateSettings { it.copy(shipSpeed = v) } }
                    )
                    SettingSlider(
                        label = "Амплитуда покачиваний",
                        value = settings.shipSwayAmp,
                        valueText = "${(settings.shipSwayAmp * 100).roundToInt()}%",
                        range = 0f..2.0f,
                        onValueChange = { v -> updateSettings { it.copy(shipSwayAmp = v) } }
                    )
                    SettingSlider(
                        label = "Удаление и приближение",
                        value = settings.shipSurgeAmp,
                        valueText = "${(settings.shipSurgeAmp * 100).roundToInt()}%",
                        range = 0f..2.0f,
                        onValueChange = { v -> updateSettings { it.copy(shipSurgeAmp = v) } }
                    )
                    SettingSlider(
                        label = "Покачиваний до порыва",
                        value = settings.shipGustRocks.toFloat(),
                        valueText = "${settings.shipGustRocks}",
                        range = 1f..20f,
                        onValueChange = { v -> updateSettings { it.copy(shipGustRocks = v.roundToInt()) } }
                    )

                    Spacer(Modifier.height(6.dp))
                    Text("Качество рендера", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                    Spacer(Modifier.height(6.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        ShipQuality.entries.forEach { q ->
                            SelectorTile(
                                label = q.titleRu,
                                selected = settings.shipQuality == q,
                                onClick = { updateSettings { it.copy(shipQuality = q) } }
                            )
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "${profile.socName} · ${profile.gpuName} · ${profile.displayRefreshHz} Hz · ${profile.batteryPct}% · RAM ${String.format(Locale.US, "%.1f", profile.totalRamGb)} ГБ",
                        fontSize = 11.sp,
                        color = Color(0xFF64748B)
                    )
                }

                // 5. Clouds & Exposure (always visible!)
                SectionCard(title = "Облачный ковёр и свет") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Автоизменение плотности", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                        SelectorTile(
                            label = if (settings.autoEvolve) "Авто плотность" else "Фиксировано",
                            selected = settings.autoEvolve,
                            onClick = { updateSettings { it.copy(autoEvolve = !it.autoEvolve) } }
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    SettingSlider(
                        label = "Кучность облаков (Мало — Ковёр)",
                        value = settings.cloudCoverage,
                        valueText = "${(settings.cloudCoverage * 100).roundToInt()}%",
                        range = 0.05f..1.0f,
                        onValueChange = { v -> updateSettings { it.copy(cloudCoverage = v) } }
                    )
                    SettingSlider(
                        label = "Плотность облаков",
                        value = settings.cloudDensity,
                        valueText = "${(settings.cloudDensity * 100).roundToInt()}%",
                        range = 0.5f..1.5f,
                        onValueChange = { v -> updateSettings { it.copy(cloudDensity = v) } }
                    )
                    SettingSlider(
                        label = "Экспозиция (яркость)",
                        value = settings.exposure,
                        valueText = "${String.format(Locale.US, "%.2f", settings.exposure)}×",
                        range = 0.7f..1.5f,
                        onValueChange = { v -> updateSettings { it.copy(exposure = v) } }
                    )
                }

                Spacer(Modifier.height(8.dp))
            }

            // Bottom Action Bar: Full-Screen Preview + Apply Live Wallpaper
            Surface(
                color = Color(0xFF0E1420),
                tonalElevation = 6.dp
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedButton(
                        onClick = { fullScreenPreviewOpen = true },
                        modifier = Modifier.height(50.dp),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, Color(0xFF334155))
                    ) {
                        Icon(Icons.Default.Home, contentDescription = null, tint = Color(0xFFF59E0B))
                        Spacer(Modifier.width(6.dp))
                        Text("Макет", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Button(
                        onClick = onApplyLiveWallpaper,
                        modifier = Modifier
                            .weight(1f)
                            .height(50.dp),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFF59E0B))
                    ) {
                        Icon(Icons.Default.Check, contentDescription = null, tint = Color(0xFF0A0D14))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = "Установить обои",
                            color = Color(0xFF0A0D14),
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp
                        )
                    }
                }
            }
        }

        if (fullScreenPreviewOpen) {
            FullScreenWallpaperPreview(
                settings = settings,
                settingsRef = settingsRef,
                governor = governor,
                onSelectMode = { mode -> updateSettings { it.copy(appMode = mode) } },
                onStepSunset = stepSunsetStyle,
                onDismiss = { fullScreenPreviewOpen = false },
                onApplyLiveWallpaper = onApplyLiveWallpaper
            )
        }
    }

    if (showAbout) {
        AlertDialog(
            onDismissRequest = { showAbout = false },
            containerColor = Color(0xFF101624),
            title = { Text("Живые обои Aetheris", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "Нативный OpenGL ES 3.0 рендер объёмных облаков, физической атмосферы, луны, звёзд и парусников с несущим облаком.\n\n" +
                        "• Курс на солнце, луну или стороны света\n" +
                        "• 5 палитр заката и режим Августовской ночи\n" +
                        "• Полная остановка рендера при сворачивании экрана\n" +
                        "• Адаптивное разрешение и плавный VSync",
                    color = Color(0xFFCBD5E1),
                    fontSize = 13.sp
                )
            },
            confirmButton = {
                TextButton(onClick = { showAbout = false }) {
                    Text("Закрыть", color = Color(0xFFF59E0B))
                }
            }
        )
    }
}

@Composable
private fun FullScreenWallpaperPreview(
    settings: WallpaperSettings,
    settingsRef: AtomicReference<WallpaperSettings>,
    governor: DeviceGovernor,
    onSelectMode: (AppMode) -> Unit,
    onStepSunset: (Int) -> Unit,
    onDismiss: () -> Unit,
    onApplyLiveWallpaper: () -> Unit
) {
    BackHandler(onBack = onDismiss)

    val pages = settings.screenCount.coerceIn(2, 9)
    val clampedHome = settings.homeScreenIndex.coerceIn(1, pages)
    val homeFrac = (clampedHome - 1).toFloat() / (pages - 1).toFloat()
    var previewParallax by remember(pages, clampedHome) { mutableFloatStateOf(homeFrac) }
    val parallaxRef = remember { AtomicReference(homeFrac) }.apply { set(previewParallax) }
    var showLauncherMockup by remember { mutableStateOf(true) }

    val nowTime = remember { LocalTime.now() }
    val nowDate = remember { LocalDate.now() }
    val timeLabel = remember(nowTime) {
        String.format(Locale.US, "%02d:%02d", nowTime.hour, nowTime.minute)
    }
    val dayOfWeek = remember(nowDate) {
        nowDate.dayOfWeek.getDisplayName(TextStyle.FULL, Locale("ru")).replaceFirstChar { it.uppercase() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .pointerInput(Unit) {
                detectHorizontalDragGestures { _, dragAmount ->
                    val next = (previewParallax - dragAmount / 700f).coerceIn(0f, 1f)
                    previewParallax = next
                    parallaxRef.set(next)
                }
            }
    ) {
        AetherisPreviewGlView(
            settingsRef = settingsRef,
            parallaxRef = parallaxRef,
            governor = governor,
            paused = false,
            modifier = Modifier.fillMaxSize()
        )

        if (showLauncherMockup) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 18.dp),
                verticalArrangement = Arrangement.SpaceBetween
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.Top
                    ) {
                        Column(
                            modifier = Modifier
                                .clip(RoundedCornerShape(18.dp))
                                .background(Color(0x40070B14))
                                .border(1.dp, Color(0x30FFFFFF), RoundedCornerShape(18.dp))
                                .padding(horizontal = 16.dp, vertical = 12.dp)
                        ) {
                            Text(
                                text = timeLabel,
                                fontSize = 32.sp,
                                fontWeight = FontWeight.Light,
                                color = Color.White
                            )
                            Text(
                                text = "${nowDate.dayOfMonth}, $dayOfWeek",
                                fontSize = 12.sp,
                                color = Color(0xFFE2E8F0)
                            )
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            LauncherMockIcon(Icons.Default.Star, "Галерея", Color(0xFFF59E0B))
                            LauncherMockIcon(Icons.Default.Search, "Поиск", Color(0xFF38BDF8))
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        LauncherMockIcon(Icons.Default.Info, "Погода", Color(0xFF60A5FA))
                        LauncherMockIcon(Icons.Default.PlayArrow, "Видео", Color(0xFFF87171))
                        LauncherMockIcon(Icons.Default.Refresh, "Музыка", Color(0xFF34D399))
                        LauncherMockIcon(Icons.Default.Add, "Заметки", Color(0xFFA78BFA))
                    }
                }

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 132.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    val activePageIdx = (previewParallax * (pages - 1) + 0.5f).toInt().coerceIn(0, pages - 1) + 1
                    val pageNote = if (settings.scrollMode == WallpaperScrollMode.PANORAMA) {
                        if (activePageIdx == clampedHome) "Стол $activePageIdx из $pages · Главный кадр" else "Стол $activePageIdx из $pages · Листайте"
                    } else {
                        "Фиксированный экран · Проведите влево/вправо"
                    }
                    Text(
                        text = pageNote,
                        fontSize = 11.sp,
                        color = Color(0xCCFFFFFF)
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (i in 1..pages) {
                            val active = i == activePageIdx
                            Box(
                                modifier = Modifier
                                    .size(if (active) 9.dp else 6.dp)
                                    .clip(CircleShape)
                                    .background(
                                        when {
                                            active -> Color(0xFFF59E0B)
                                            i == clampedHome -> Color(0xBBFFFFFF)
                                            else -> Color(0x66FFFFFF)
                                        }
                                    )
                                    .clickable {
                                        val frac = (i - 1).toFloat() / (pages - 1).toFloat()
                                        previewParallax = frac
                                        parallaxRef.set(frac)
                                    }
                            )
                        }
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(24.dp))
                            .background(Color(0x45090E1A))
                            .border(1.dp, Color(0x2EFFFFFF), RoundedCornerShape(24.dp))
                            .padding(horizontal = 22.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        LauncherDockSlot(Icons.Default.Home, Color(0xFF34D399))
                        LauncherDockSlot(Icons.Default.Search, Color(0xFF60A5FA))
                        LauncherDockSlot(Icons.Default.Star, Color(0xFFFBBF24))
                        LauncherDockSlot(Icons.Default.Info, Color(0xFFF472B6))
                    }
                }
            }
        }

        // Quick Floating Mode + Sunset Switcher + Action Bar
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = Color(0xCC0A0E17),
                border = BorderStroke(1.dp, Color(0x33FFFFFF)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        listOf(
                            AppMode.AUTO to "Авто",
                            AppMode.NOON to "Полдень",
                            AppMode.SUNSET to "Закат",
                            AppMode.NIGHT to "Ночь"
                        ).forEach { (mode, shortLabel) ->
                            val selected = settings.appMode == mode
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (selected) Color(0xFFF59E0B) else Color(0xFF1A2234))
                                    .clickable { onSelectMode(mode) }
                                    .padding(vertical = 7.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = shortLabel,
                                    fontSize = 11.sp,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                    color = if (selected) Color(0xFF0A0D14) else Color.White
                                )
                            }
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        IconButton(onClick = { onStepSunset(-1) }, modifier = Modifier.size(32.dp)) {
                            Icon(Icons.Default.KeyboardArrowLeft, contentDescription = "Предыдущий закат", tint = Color.White)
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(9.dp)
                                    .clip(CircleShape)
                                    .background(Color(settings.sunsetStyle.swatchHex))
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                text = "Закат: ${settings.sunsetStyle.titleRu}",
                                fontSize = 12.sp,
                                color = Color.White
                            )
                        }
                        IconButton(onClick = { onStepSunset(1) }, modifier = Modifier.size(32.dp)) {
                            Icon(Icons.Default.KeyboardArrowRight, contentDescription = "Следующий закат", tint = Color.White)
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    onClick = onDismiss,
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xCC0A0E17),
                    border = BorderStroke(1.dp, Color(0x44FFFFFF))
                ) {
                    Box(
                        modifier = Modifier.padding(12.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Default.Close, contentDescription = "Закрыть", tint = Color.White)
                    }
                }

                Surface(
                    onClick = { showLauncherMockup = !showLauncherMockup },
                    shape = RoundedCornerShape(12.dp),
                    color = Color(0xCC0A0E17),
                    border = BorderStroke(1.dp, Color(0x44FFFFFF))
                ) {
                    Text(
                        text = if (showLauncherMockup) "Скрыть иконки" else "Макет экрана",
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 13.dp)
                    )
                }

                Button(
                    onClick = onApplyLiveWallpaper,
                    modifier = Modifier
                        .weight(1f)
                        .height(48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFF59E0B))
                ) {
                    Icon(Icons.Default.Check, contentDescription = null, tint = Color(0xFF0A0D14))
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = "Применить",
                        color = Color(0xFF0A0D14),
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp
                    )
                }
            }
        }
    }
}

@Composable
private fun LauncherMockIcon(icon: ImageVector, label: String, accent: Color) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            modifier = Modifier
                .size(48.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(Color(0x550D1322))
                .border(1.dp, Color(0x38FFFFFF), RoundedCornerShape(14.dp)),
            contentAlignment = Alignment.Center
        ) {
            Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(24.dp))
        }
        Spacer(Modifier.height(4.dp))
        Text(label, fontSize = 11.sp, color = Color.White)
    }
}

@Composable
private fun LauncherDockSlot(icon: ImageVector, accent: Color) {
    Box(
        modifier = Modifier
            .size(46.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Color(0x66121B2E))
            .border(1.dp, Color(0x33FFFFFF), RoundedCornerShape(14.dp)),
        contentAlignment = Alignment.Center
    ) {
        Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(24.dp))
    }
}

@Composable
private fun AetherisPreviewGlView(
    settingsRef: AtomicReference<WallpaperSettings>,
    parallaxRef: AtomicReference<Float>,
    governor: DeviceGovernor,
    paused: Boolean,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val lifecycleOwner = context as? LifecycleOwner
    val renderer = remember { AetherisGlRenderer(context, governor) }
    val glView = remember {
        GLSurfaceView(context).apply {
            setEGLContextClientVersion(3)
            setEGLConfigChooser(8, 8, 8, 8, 16, 0)
            preserveEGLContextOnPause = true
            setRenderer(object : GLSurfaceView.Renderer {
                private var lastNs = 0L
                override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
                    renderer.onSurfaceCreated()
                    lastNs = System.nanoTime()
                }
                override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
                    renderer.onSurfaceChanged(width, height, settingsRef.get())
                }
                override fun onDrawFrame(gl: GL10?) {
                    val s = settingsRef.get()
                    val now = System.nanoTime()
                    val minIntervalNs = renderer.getTargetFrameIntervalNs(s)
                    val elapsedNs = now - lastNs
                    if (elapsedNs < minIntervalNs - 2_500_000L) {
                        val sleepMs = ((minIntervalNs - elapsedNs) / 1_000_000L).coerceIn(1L, 30L)
                        runCatching { Thread.sleep(sleepMs) }
                    }
                    val drawNow = System.nanoTime()
                    val dt = ((drawNow - lastNs) / 1e9f).coerceIn(0.005f, 0.08f)
                    lastNs = drawNow
                    renderer.renderFrame(dt, s, parallaxRef.get())
                }
            })
            renderMode = GLSurfaceView.RENDERMODE_CONTINUOUSLY
        }
    }

    LaunchedEffect(paused) {
        if (paused) glView.onPause() else glView.onResume()
    }

    DisposableEffect(lifecycleOwner) {
        val obs = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME && !paused) glView.onResume()
            else if (event == Lifecycle.Event.ON_PAUSE) glView.onPause()
        }
        lifecycleOwner?.lifecycle?.addObserver(obs)
        onDispose {
            lifecycleOwner?.lifecycle?.removeObserver(obs)
            glView.queueEvent { renderer.release() }
            glView.onPause()
        }
    }

    AndroidView(factory = { glView }, modifier = modifier)
}

@Composable
private fun SectionCard(
    title: String,
    content: @Composable () -> Unit
) {
    Card(
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFF101624)),
        border = BorderStroke(1.dp, Color(0xFF1E293B)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
            Spacer(Modifier.height(10.dp))
            content()
        }
    }
}

@Composable
private fun SelectorTile(
    label: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) Color(0xFFF59E0B) else Color(0xFF1A2234))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp)
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            color = if (selected) Color(0xFF0A0D14) else Color(0xFFE2E8F0),
            maxLines = 1
        )
    }
}

@Composable
private fun SettingSlider(
    label: String,
    value: Float,
    valueText: String,
    range: ClosedFloatingPointRange<Float>,
    onValueChange: (Float) -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(label, fontSize = 12.sp, color = Color(0xFFCBD5E1))
            Text(valueText, fontSize = 12.sp, color = Color(0xFFFBBF24), fontWeight = FontWeight.Medium)
        }
        Slider(
            value = value.coerceIn(range.start, range.endInclusive),
            onValueChange = onValueChange,
            valueRange = range,
            colors = SliderDefaults.colors(
                thumbColor = Color(0xFFF59E0B),
                activeTrackColor = Color(0xFFF59E0B),
                inactiveTrackColor = Color(0xFF283548)
            )
        )
    }
}
