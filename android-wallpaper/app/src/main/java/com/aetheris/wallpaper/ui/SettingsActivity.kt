package com.aetheris.wallpaper.ui

import android.app.WallpaperManager
import android.content.ComponentName
import android.content.Intent
import android.opengl.GLSurfaceView
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material.icons.filled.Wallpaper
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
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import com.aetheris.wallpaper.data.AppMode
import com.aetheris.wallpaper.data.SettingsRepository
import com.aetheris.wallpaper.data.ShipPreset
import com.aetheris.wallpaper.data.ShipQuality
import com.aetheris.wallpaper.data.WallpaperSettings
import com.aetheris.wallpaper.engine.AetherisGlRenderer
import com.aetheris.wallpaper.engine.DeviceGovernor
import com.aetheris.wallpaper.engine.SolarCalculator
import com.aetheris.wallpaper.service.AetherisWallpaperService
import kotlinx.coroutines.launch
import java.util.Locale
import java.util.concurrent.atomic.AtomicReference
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.roundToInt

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
    val governor = remember { DeviceGovernor(context) }
    val profile = remember(settings.shipQuality) { governor.resolve(settings.shipQuality) }
    var showAbout by remember { mutableStateOf(false) }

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
            scope.launch {
                repository.update {
                    it.copy(
                        shipPreset = ShipPreset.CUSTOM,
                        customGlbUri = uri.toString(),
                        customGlbName = displayName
                    )
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF070A10))
    ) {
        // Live native OpenGL ES 3.0 Preview Viewport
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(270.dp)
                .background(Color.Black)
        ) {
            AetherisPreviewGlView(
                settingsRef = settingsRef,
                governor = governor,
                modifier = Modifier.fillMaxSize()
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(64.dp)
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
                    .padding(top = 36.dp, start = 16.dp, end = 12.dp),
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
                        text = "${profile.effectiveQuality.titleRu} · ${profile.targetFps} FPS" +
                            if (profile.powerSaveActive) " · Энергосбережение" else "",
                        fontSize = 11.sp,
                        color = Color(0xFFFBBF24)
                    )
                }
                Row {
                    IconButton(
                        onClick = {
                            scope.launch { repository.update { WallpaperSettings() } }
                        }
                    ) {
                        Icon(Icons.Default.Refresh, contentDescription = "Сброс", tint = Color.White)
                    }
                    IconButton(onClick = { showAbout = true }) {
                        Icon(Icons.Default.Info, contentDescription = "О нас", tint = Color.White)
                    }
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
            // Mode selection (Auto / Noon / Sunset / Manual)
            SectionCard(title = "Режим сцены") {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    AppMode.entries.forEach { mode ->
                        val selected = settings.appMode == mode
                        SelectorTile(
                            label = mode.titleRu,
                            selected = selected,
                            onClick = {
                                scope.launch { repository.update { it.copy(appMode = mode) } }
                            }
                        )
                    }
                }
                Spacer(Modifier.height(6.dp))
                val desc = if (settings.appMode == AppMode.SUNSET) {
                    val (palette, _) = SolarCalculator.getDailySunsetConfig()
                    "Закат дня: ${palette.name}"
                } else {
                    settings.appMode.subtitleRu
                }
                Text(desc, fontSize = 12.sp, color = Color(0xFF94A3B8))
            }

            // Ship selection & Quality
            SectionCard(title = "Небесный корабль и графика") {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    ShipPreset.entries.forEach { preset ->
                        val selected = settings.shipPreset == preset
                        SelectorTile(
                            label = if (preset == ShipPreset.CUSTOM && settings.customGlbName != null) {
                                settings.customGlbName!!
                            } else preset.titleRu,
                            selected = selected,
                            onClick = {
                                if (preset == ShipPreset.CUSTOM && settings.customGlbUri == null) {
                                    glbLauncher.launch(arrayOf("model/gltf-binary", "application/octet-stream", "*/*"))
                                } else {
                                    scope.launch { repository.update { it.copy(shipPreset = preset) } }
                                }
                            }
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = {
                        glbLauncher.launch(arrayOf("model/gltf-binary", "application/octet-stream", "*/*"))
                    },
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, Color(0xFF334155))
                ) {
                    Icon(Icons.Default.UploadFile, contentDescription = null, tint = Color(0xFFF59E0B))
                    Spacer(Modifier.width(8.dp))
                    Text("Загрузить свою модель (.GLB)", color = Color.White, fontSize = 13.sp)
                }

                Spacer(Modifier.height(10.dp))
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
                            onClick = {
                                scope.launch { repository.update { it.copy(shipQuality = q) } }
                            }
                        )
                    }
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "GPU: ${profile.gpuName} · RAM: ${String.format(Locale.US, "%.1f", profile.totalRamGb)} ГБ",
                    fontSize = 11.sp,
                    color = Color(0xFF64748B)
                )
            }

            // Camera, Motion, Lens & Atmosphere Controls
            SectionCard(title = "Камера, линза и движение") {
                SettingSlider(
                    label = "Наклон камеры",
                    value = settings.cameraPitchDeg,
                    valueText = "${String.format(Locale.US, "%.1f", settings.cameraPitchDeg)}°",
                    range = -15f..15f,
                    onValueChange = { v -> scope.launch { repository.update { it.copy(cameraPitchDeg = v) } } }
                )
                SettingSlider(
                    label = "Скорость полёта",
                    value = settings.flightSpeed,
                    valueText = String.format(Locale.US, "%.1f", settings.flightSpeed),
                    range = 0f..6f,
                    onValueChange = { v -> scope.launch { repository.update { it.copy(flightSpeed = v) } } }
                )
                SettingSlider(
                    label = "Амплитуда покачиваний",
                    value = settings.shipSwayAmp,
                    valueText = "${(settings.shipSwayAmp * 100).roundToInt()}%",
                    range = 0f..1.5f,
                    onValueChange = { v -> scope.launch { repository.update { it.copy(shipSwayAmp = v) } } }
                )
                SettingSlider(
                    label = "Порывы ветра (цикл)",
                    value = settings.shipGustRocks.toFloat(),
                    valueText = "${settings.shipGustRocks}",
                    range = 2f..20f,
                    onValueChange = { v -> scope.launch { repository.update { it.copy(shipGustRocks = v.roundToInt()) } } }
                )
                SettingSlider(
                    label = "Эффект линзы",
                    value = settings.lensEffect,
                    valueText = "${(settings.lensEffect * 100).roundToInt()}%",
                    range = 0f..1f,
                    onValueChange = { v -> scope.launch { repository.update { it.copy(lensEffect = v) } } }
                )
                SettingSlider(
                    label = "Изгиб горизонта",
                    value = settings.lensBend,
                    valueText = "${(settings.lensBend * 100).roundToInt()}%",
                    range = -0.5f..0.8f,
                    onValueChange = { v -> scope.launch { repository.update { it.copy(lensBend = v) } } }
                )
                SettingSlider(
                    label = "Параллакс рабочего стола",
                    value = settings.parallaxStrength,
                    valueText = "${(settings.parallaxStrength * 100).roundToInt()}%",
                    range = 0f..1f,
                    onValueChange = { v -> scope.launch { repository.update { it.copy(parallaxStrength = v) } } }
                )
            }

            if (settings.appMode == AppMode.MANUAL) {
                SectionCard(title = "Ручное время и облака") {
                    val h = settings.manualHour.toInt()
                    val m = ((settings.manualHour - h) * 60f).roundToInt()
                    SettingSlider(
                        label = "Время суток",
                        value = settings.manualHour,
                        valueText = String.format(Locale.US, "%02d:%02d", h, m.coerceIn(0, 59)),
                        range = 0f..23.9f,
                        onValueChange = { v -> scope.launch { repository.update { it.copy(manualHour = v) } } }
                    )
                    SettingSlider(
                        label = "Облачность",
                        value = settings.cloudCoverage,
                        valueText = "${(settings.cloudCoverage * 100).roundToInt()}%",
                        range = 0.1f..0.92f,
                        onValueChange = { v -> scope.launch { repository.update { it.copy(cloudCoverage = v) } } }
                    )
                    SettingSlider(
                        label = "Плотность облаков",
                        value = settings.cloudDensity,
                        valueText = String.format(Locale.US, "%.2f", settings.cloudDensity),
                        range = 0.4f..1.6f,
                        onValueChange = { v -> scope.launch { repository.update { it.copy(cloudDensity = v) } } }
                    )
                    SettingSlider(
                        label = "Экспозиция",
                        value = settings.exposure,
                        valueText = String.format(Locale.US, "%.2f", settings.exposure),
                        range = 0.7f..1.6f,
                        onValueChange = { v -> scope.launch { repository.update { it.copy(exposure = v) } } }
                    )
                }
            }

            Spacer(Modifier.height(8.dp))
        }

        // Bottom Install Wallpaper Action Bar
        Surface(
            color = Color(0xFF0E1420),
            tonalElevation = 6.dp
        ) {
            Button(
                onClick = onApplyLiveWallpaper,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 14.dp)
                    .height(52.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFF59E0B))
            ) {
                Icon(Icons.Default.Wallpaper, contentDescription = null, tint = Color(0xFF0A0D14))
                Spacer(Modifier.width(10.dp))
                Text(
                    text = "Установить как живые обои",
                    color = Color(0xFF0A0D14),
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp
                )
            }
        }
    }

    if (showAbout) {
        AlertDialog(
            onDismissRequest = { showAbout = false },
            containerColor = Color(0xFF101624),
            title = { Text("Живые обои Aetheris", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "Нативный OpenGL ES 3.0 рендер объёмных облаков, физической атмосферы и парусников с несущим облаком.\n\n" +
                        "Энергоэффективность:\n" +
                        "• Полная остановка рендера при сворачивании рабочего стола и выключении экрана\n" +
                        "• 2×2 темпоральное масштабирование (TAA) облаков\n" +
                        "• Автоматическая подстройка под GPU, ОЗУ, режим энергосбережения и нагрев устройства",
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
private fun AetherisPreviewGlView(
    settingsRef: AtomicReference<WallpaperSettings>,
    governor: DeviceGovernor,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val lifecycleOwner = context as? LifecycleOwner
    val glView = remember {
        GLSurfaceView(context).apply {
            setEGLContextClientVersion(3)
            val renderer = AetherisGlRenderer(context, governor)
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
                    val now = System.nanoTime()
                    val dt = ((now - lastNs) / 1e9f).coerceIn(0.005f, 0.1f)
                    lastNs = now
                    renderer.renderFrame(dt, settingsRef.get(), 0.5f)
                }
            })
            renderMode = GLSurfaceView.RENDERMODE_CONTINUOUSLY
        }
    }

    DisposableEffect(lifecycleOwner) {
        val obs = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) glView.onResume()
            else if (event == Lifecycle.Event.ON_PAUSE) glView.onPause()
        }
        lifecycleOwner?.lifecycle?.addObserver(obs)
        onDispose { lifecycleOwner?.lifecycle?.removeObserver(obs) }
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
