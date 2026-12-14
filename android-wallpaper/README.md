# Живые обои Aetheris (Android OpenGL ES 3.0)

Нативное Android-приложение живых обоев (`WallpaperService`) с процедурными объёмными облаками, физической атмосферой, сменой времени суток и 3D-парусниками с анимированными парусами и несущим облаком.

## Энергоэффективность и архитектура
- **Без WebView**: прямой нативный пайплайн на `EGL14` + `OpenGL ES 3.0` (4 прохода: облака → 2×2 TAA репроекция → 3D-корабль + несущее облако → AgX композит).
- **Нулевой фоновый расход**: цикл `Choreographer` мгновенно останавливается при `onVisibilityChanged(false)` (открытие приложений, блокировка экрана).
- **2×2 темпоральное масштабирование**: облака рендерятся в уменьшенном разрешении и восстанавливаются темпоральной репроекцией с сохранением чёткого 3D-корабля.
- **Адаптивный профиль (`DeviceGovernor`)**: распознаёт GPU (Adreno / Mali / Immortalis / PowerVR), объём ОЗУ, режим энергосбережения Android и нагрев (`ThermalStatus`), динамически ограничивая FPS (24–45) и глубину raymarching.
- **Наклон камеры по умолчанию**: `-2.0°` во всех режимах превью и запуска.

## Структура
- `app/src/main/assets/shaders/` — оптимизированные шейдеры GLSL ES 3.0 (`cloud_raymarch.frag`, `temporal_resolve.frag`, `ship.*`, `carrier_cloud.*`, `composite.frag`).
- `app/src/main/java/com/aetheris/wallpaper/service/AetherisWallpaperService.kt` — `WallpaperService.Engine` с параллаксом рабочих столов.
- `app/src/main/java/com/aetheris/wallpaper/engine/` — рендерер, процедурные шумы/текстуры, астрономический расчёт солнца, генератор Фрегата/Галеона и загрузчик пользовательских `.glb`.
- `app/src/main/java/com/aetheris/wallpaper/ui/SettingsActivity.kt` — интерфейс настройки на Jetpack Compose с живым предпросмотром.

## Автоматическая сборка APK на GitHub
В корне репозитория настроен workflow `.github/workflows/android-apk.yml`:
1. Загрузите репозиторий в GitHub.
2. На каждый `push` в `main`/`master` GitHub Actions автоматически соберёт `app-debug.apk` и `app-release.apk` (доступны во вкладке **Actions → Artifacts**).
3. При создании тега версии (`git tag v1.0.0 && git push --tags`) APK автоматически публикуются в разделе **Releases**.
4. *(Опционально)* Для боевой подписи Release APK добавьте в Settings → Secrets вашего репозитория:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_STORE_PASSWORD`
   - `ANDROID_KEY_PASSWORD`
