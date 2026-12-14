import { useEffect, useRef, useState } from 'react';
import {
  Aperture,
  ChevronDown,
  Clock,
  CloudSun,
  Compass,
  Info,
  Moon,
  Navigation,
  Play,
  RotateCcw,
  RotateCw,
  Ship,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Sunset,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CloudEngine } from './engine/CloudEngine';
import {
  deleteSavedShip,
  listSavedShips,
  saveCustomShip,
  SavedCustomShip,
  updateSavedShipTransform,
} from './engine/shipStorage';
import { formatSolarHour, getDailySunsetConfig } from './engine/solarTime';
import {
  AppViewMode,
  CAMERA_MODES,
  CameraModeId,
  CloudSettings,
  FlightDirectionMode,
  LocalWeatherInfo,
  QualityLevel,
  ResolvedShipQuality,
  ShipQualityMode,
  SUNSET_STYLES,
  SunsetMode,
  TelemetryData,
  TimeMode,
} from './engine/types';
import { fetchLocalWeatherForSunset } from './engine/weatherService';

export const DEFAULT_PREVIEW_SETTINGS: CloudSettings = {
  timeMode: 'auto',
  manualHour: 17.75,
  sunsetMode: 'auto',
  cameraMode: 'skim',
  quality: 'high',
  cloudCoverage: 0.42,
  autoEvolve: true,
  cloudDensity: 1.0,
  flightSpeed: 2.5,
  flightDirection: 'celestial',
  flightCardinalDeg: 0,
  lensEffect: 0.45,
  lensBend: 0.25,
  cameraPitchDeg: -2.0,
  shipEnabled: true,
  shipSelection: 'frigate',
  shipSpeed: 1.0,
  shipSwayAmp: 0.5,
  shipSurgeAmp: 1.0,
  shipGustRocks: 10,
  shipModelScale: 1.0,
  shipModelYawDeg: 0,
  shipQuality: 'auto',
  audioEnabled: false,
};

const COMPASS_POINTS: { label: string; deg: number }[] = [
  { label: 'С', deg: 0 },
  { label: 'СВ', deg: 45 },
  { label: 'В', deg: 90 },
  { label: 'ЮВ', deg: 135 },
  { label: 'Ю', deg: 180 },
  { label: 'ЮЗ', deg: 225 },
  { label: 'З', deg: 270 },
  { label: 'СЗ', deg: 315 },
];

const QUALITY_OPTIONS: { id: QualityLevel; label: string }[] = [
  { id: 'eco', label: 'Eco' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];

const SHIP_QUALITY_OPTIONS: { id: ShipQualityMode; label: string }[] = [
  { id: 'auto', label: 'Авто' },
  { id: 'low', label: 'Низкое' },
  { id: 'medium', label: 'Среднее' },
  { id: 'high', label: 'Высокое' },
];

const SHIP_QUALITY_LABELS: Record<ResolvedShipQuality, string> = {
  low: 'Низкое',
  medium: 'Среднее',
  high: 'Высокое',
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CloudEngine | null>(null);

  const [settings, setSettings] = useState<CloudSettings>(DEFAULT_PREVIEW_SETTINGS);
  const [appMode, setAppMode] = useState<AppViewMode>('auto');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [resolvedShipQuality, setResolvedShipQuality] =
    useState<ResolvedShipQuality>('medium');
  const [shipQualityReason, setShipQualityReason] = useState<string>('Анализ устройства');

  const [weatherInfo, setWeatherInfo] = useState<LocalWeatherInfo | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryData>({
    altitudeMeters: 2750,
    speedKnots: 300,
    headingDeg: 180,
    fps: 60,
    solarTimeFormatted: '--:--',
    sunElevationDeg: 0.0,
    localCoveragePct: 42,
    upcomingRegimeLabel: 'Переменная',
  });
  const [hudHidden, setHudHidden] = useState(true);
  const [flightOpen, setFlightOpen] = useState(false);
  const [shipOpen, setShipOpen] = useState(false);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [savedShips, setSavedShips] = useState<SavedCustomShip[]>([]);
  const [shipLoadError, setShipLoadError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const shipFileInputRef = useRef<HTMLInputElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    try {
      const engine = new CloudEngine(container, DEFAULT_PREVIEW_SETTINGS, {
        onTelemetry: setTelemetry,
        onContextLost: setContextLost,
        onFlightDirectionChange: (mode) => {
          setSettings((prev) =>
            prev.flightDirection === mode ? prev : { ...prev, flightDirection: mode },
          );
        },
        onCameraPitchChange: (deg) => {
          setSettings((prev) =>
            prev.cameraPitchDeg === deg ? prev : { ...prev, cameraPitchDeg: deg },
          );
        },
        onShipQualityChange: (resolved, reason) => {
          setResolvedShipQuality(resolved);
          setShipQualityReason(reason);
        },
      });
      engineRef.current = engine;
    } catch (err) {
      setWebglError(
        err instanceof Error ? err.message : 'WebGL2 initialization failed.',
      );
    }

    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void fetchLocalWeatherForSunset().then((info) => {
      if (!active) return;
      setWeatherInfo(info);
      engineRef.current?.setWeatherContext(info.recommendedSunset, info.latitude);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void listSavedShips().then(async (ships) => {
      if (!active) return;
      setSavedShips(ships);
      const lastSelection = localStorage.getItem('aetheris_active_ship');
      if (lastSelection === 'galleon' || lastSelection === 'frigate') {
        setSettings((prev) => ({ ...prev, shipSelection: lastSelection }));
      } else if (lastSelection?.startsWith('custom:')) {
        const match = ships.find((s) => `custom:${s.id}` === lastSelection);
        if (match && engineRef.current) {
          try {
            await engineRef.current.loadCustomShipFromBuffer(
              match.name,
              match.ext,
              match.buffer,
            );
            if (!active) return;
            setSettings((prev) => ({
              ...prev,
              shipSelection: lastSelection,
              shipModelYawDeg: match.yawDeg,
              shipModelScale: match.scale,
            }));
          } catch {
            // Fallback silently to default built-in frigate
          }
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.updateSettings(settings);
    if (settings.shipSelection.startsWith('custom:')) {
      const id = settings.shipSelection.slice('custom:'.length);
      void updateSavedShipTransform(
        id,
        settings.shipModelYawDeg,
        settings.shipModelScale,
      );
      setSavedShips((prev) =>
        prev.map((s) =>
          s.id === id
            ? { ...s, yawDeg: settings.shipModelYawDeg, scale: settings.shipModelScale }
            : s,
        ),
      );
    }
  }, [settings]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'Escape' && aboutOpen) {
        setAboutOpen(false);
        return;
      }
      if (e.key === 'h' || e.key === 'H' || e.key === 'р' || e.key === 'Р') {
        setHudHidden((prev) => {
          const nextHidden = !prev;
          if (!nextHidden) {
            setAppMode('manual');
          }
          return nextHidden;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [aboutOpen]);

  const handleSelectTopMode = (mode: AppViewMode) => {
    setAboutOpen(false);
    if (mode === 'manual') {
      if (appMode === 'manual') {
        setHudHidden((prev) => !prev);
      } else {
        setAppMode('manual');
        setHudHidden(false);
      }
      return;
    }

    setAppMode(mode);
    setHudHidden(true);
    setFlightOpen(false);
    setShipOpen(false);
    setTuneOpen(false);

    const nextTimeMode: TimeMode =
      mode === 'noon'
        ? 'noon'
        : mode === 'sunset'
          ? 'daily-sunset'
          : 'auto';

    setSettings((prev) => ({
      ...DEFAULT_PREVIEW_SETTINGS,
      timeMode: nextTimeMode,
      sunsetMode: 'auto',
      shipSelection: prev.shipSelection,
      shipModelScale: prev.shipModelScale,
      shipModelYawDeg: prev.shipModelYawDeg,
      shipQuality: prev.shipQuality,
      audioEnabled: prev.audioEnabled,
    }));
  };

  const handleResetManualDefaults = () => {
    setSettings((prev) => ({
      ...DEFAULT_PREVIEW_SETTINGS,
      shipSelection: prev.shipSelection,
      shipModelScale: prev.shipModelScale,
      shipModelYawDeg: prev.shipModelYawDeg,
      audioEnabled: prev.audioEnabled,
    }));
  };

  const handleTimeMode = (mode: TimeMode) => {
    setSettings((prev) => ({
      ...prev,
      timeMode: mode,
    }));
  };

  const handleSunsetMode = (mode: SunsetMode) => {
    setSettings((prev) => ({
      ...prev,
      sunsetMode: mode,
    }));
  };

  const handleCameraMode = (modeId: CameraModeId) => {
    setSettings((prev) => ({
      ...prev,
      cameraMode: modeId,
    }));
  };

  const handleFlightDirection = (mode: FlightDirectionMode) => {
    setSettings((prev) => ({
      ...prev,
      flightDirection: mode,
    }));
  };

  const handleSelectShip = async (selection: string) => {
    setShipLoadError(null);
    if (selection === 'frigate' || selection === 'galleon') {
      engineRef.current?.setShipPreset(selection);
      localStorage.setItem('aetheris_active_ship', selection);
      setSettings((prev) => ({
        ...prev,
        shipEnabled: true,
        shipSelection: selection,
        shipModelYawDeg: 0,
        shipModelScale: 1.0,
      }));
      return;
    }

    const id = selection.replace(/^custom:/, '');
    const match = savedShips.find((s) => s.id === id);
    if (!match || !engineRef.current) return;
    try {
      await engineRef.current.loadCustomShipFromBuffer(
        match.name,
        match.ext,
        match.buffer,
      );
      localStorage.setItem('aetheris_active_ship', selection);
      setSettings((prev) => ({
        ...prev,
        shipEnabled: true,
        shipSelection: selection,
        shipModelYawDeg: match.yawDeg,
        shipModelScale: match.scale,
      }));
    } catch (err) {
      setShipLoadError(
        err instanceof Error ? err.message : 'Не удалось переключиться на модель.',
      );
    }
  };

  const handleShipFile = async (file: File | undefined | null) => {
    if (!file || !engineRef.current) return;
    setShipLoadError(null);
    try {
      const { name, ext, buffer } = await engineRef.current.loadCustomShipModel(file);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const entry: SavedCustomShip = {
        id,
        name,
        ext,
        buffer,
        yawDeg: 0,
        scale: 1.0,
        createdAt: Date.now(),
      };
      await saveCustomShip(entry);
      const selection = `custom:${id}`;
      localStorage.setItem('aetheris_active_ship', selection);
      setSavedShips((prev) => [...prev, entry]);
      setSettings((prev) => ({
        ...prev,
        shipEnabled: true,
        shipSelection: selection,
        shipModelYawDeg: 0,
        shipModelScale: 1.0,
      }));
    } catch (err) {
      setShipLoadError(
        err instanceof Error ? err.message : 'Не удалось загрузить 3D-модель.',
      );
    }
  };

  const handleDeleteSavedShip = async (id: string) => {
    await deleteSavedShip(id);
    setSavedShips((prev) => prev.filter((s) => s.id !== id));
    if (settings.shipSelection === `custom:${id}`) {
      await handleSelectShip('frigate');
    }
  };

  const matchedWeatherStyle = weatherInfo
    ? SUNSET_STYLES.find((s) => s.id === weatherInfo.recommendedSunset)
    : null;

  const dailySunset = getDailySunsetConfig(weatherInfo?.latitude ?? 48.0);
  const dailySunsetStyle =
    SUNSET_STYLES.find((s) => s.id === dailySunset.styleId) ?? SUNSET_STYLES[0];

  return (
    <div
      className="relative w-screen h-screen overflow-hidden bg-[#0b1b36]"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer?.files?.[0];
        if (file) {
          setAppMode('manual');
          setHudHidden(false);
          setShipOpen(true);
          setFlightOpen(false);
          setTuneOpen(false);
          void handleShipFile(file);
        }
      }}
    >
      {/* Hidden 3D ship model file picker */}
      <input
        ref={shipFileInputRef}
        type="file"
        accept=".glb,.gltf,.obj,.fbx"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          void handleShipFile(file);
          e.target.value = '';
        }}
      />

      {/* Isolated WebGL2 Viewport */}
      <div
        ref={mountRef}
        className="absolute inset-0 w-full h-full"
        aria-label="Interactive procedural volumetric clouds viewport"
      />

      {/* Drag & Drop 3D Model Overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#09111e]/70 border-2 border-dashed border-amber-300/75">
          <div className="rounded-xl bg-[#09111e]/90 border border-white/15 px-6 py-4 text-center shadow-2xl">
            <p className="text-sm font-medium text-amber-200">
              Отпустите 3D-модель корабля (.glb, .gltf, .obj, .fbx)
            </p>
          </div>
        </div>
      )}

      {/* Fallback when WebGL2 is unavailable or context is lost */}
      {(webglError || contextLost) && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center p-6"
          style={{
            background:
              'linear-gradient(180deg, #12366e 0%, #3d79be 52%, #dce9f7 100%)',
          }}
        >
          <div className="max-w-md rounded-xl bg-[#09111e]/90 border border-white/15 px-6 py-5 text-center">
            <h1 className="text-lg font-semibold text-white">
              {contextLost ? 'Графика приостановлена' : 'WebGL2 недоступен'}
            </h1>
            <p className="mt-2 text-sm text-slate-300 leading-relaxed">
              {webglError ??
                'Контекст WebGL временно прерван. Ожидаем восстановления.'}
            </p>
          </div>
        </div>
      )}

      {/* Minimal Top-Left Title & Flight/Solar Readout */}
      <header className="pointer-events-none fixed top-5 left-6 z-10">
        <div className="flex flex-col gap-0.5 rounded-lg bg-[#09111e]/78 border border-white/14 px-3.5 py-2 shadow-lg">
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold tracking-tight text-white">
              Aetheris
            </h1>
            <span className="text-[11px] font-mono-tabular text-amber-200/90">
              {telemetry.solarTimeFormatted}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs text-white/80 font-mono-tabular">
            <span>{telemetry.altitudeMeters.toLocaleString()} м</span>
            <span aria-hidden="true" className="text-white/40">
              ·
            </span>
            <span>{telemetry.speedKnots} уз</span>
            <span aria-hidden="true" className="text-white/40">
              ·
            </span>
            <span>{String(telemetry.headingDeg).padStart(3, '0')}°</span>
            <span aria-hidden="true" className="text-white/40">
              ·
            </span>
            <span>☀ {telemetry.sunElevationDeg.toFixed(1)}°</span>
          </div>
        </div>
      </header>

      {/* Top-Right 5-Item Mode & Navigation Menu */}
      <nav
        aria-label="Режимы просмотра"
        className="fixed top-5 right-6 z-20 flex flex-wrap items-center justify-end gap-1 rounded-xl bg-[#09111e]/82 border border-white/14 p-1 shadow-xl max-w-[calc(100vw-3rem)]"
      >
        <button
          type="button"
          onClick={() => handleSelectTopMode('auto')}
          title="Автоматический режим по реальному времени и местной погоде"
          className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            appMode === 'auto'
              ? 'bg-white text-[#09111e]'
              : 'text-white/80 hover:text-white hover:bg-white/10'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Авто</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTopMode('noon')}
          title="Солнце на 2/3 от горизонта и 1/3 от верхнего края экрана"
          className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            appMode === 'noon'
              ? 'bg-sky-300 text-[#09111e]'
              : 'text-sky-100/85 hover:text-white hover:bg-white/10'
          }`}
        >
          <Sun className="w-3.5 h-3.5" />
          <span>Полдень</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectTopMode('sunset')}
          title={`Закат дня: ${dailySunsetStyle.label} (каждый день новый)`}
          className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            appMode === 'sunset'
              ? 'bg-amber-300 text-[#09111e]'
              : 'text-amber-100/85 hover:text-white hover:bg-white/10'
          }`}
        >
          <Sunset className="w-3.5 h-3.5" />
          <span>Закат</span>
        </button>

        <div className="hidden sm:block h-4 w-px bg-white/14 mx-0.5" />

        <button
          type="button"
          onClick={() => handleSelectTopMode('manual')}
          title="Открыть панель ручных настроек (H)"
          className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            appMode === 'manual' && !hudHidden
              ? 'bg-emerald-300 text-[#09111e]'
              : 'text-white/85 hover:text-white hover:bg-white/10'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Ручные настройки</span>
        </button>

        <button
          type="button"
          onClick={() => setAboutOpen((prev) => !prev)}
          title="О проекте Aetheris"
          className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            aboutOpen
              ? 'bg-white/22 text-white'
              : 'text-white/75 hover:text-white hover:bg-white/10'
          }`}
        >
          <Info className="w-3.5 h-3.5" />
          <span>О нас</span>
        </button>
      </nav>

      {/* Quiet Bottom-Right Controls Hint when manual dock is tucked away */}
      {hudHidden && !aboutOpen && (
        <p className="pointer-events-none fixed bottom-5 right-6 z-10 hidden md:block rounded-lg bg-[#09111e]/68 border border-white/12 px-3 py-1.5 text-xs text-white/75">
          Мышь — обзор · Колесо — высота · WASD — курс
        </p>
      )}

      {/* About Us Modal */}
      {aboutOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="about-title"
          onClick={() => setAboutOpen(false)}
          className="fixed inset-0 z-30 flex items-center justify-center bg-[#050a14]/65 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#09111e]/94 border border-white/15 p-6 text-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="about-title" className="text-lg font-semibold tracking-tight">
                  Aetheris
                </h2>
                <p className="mt-0.5 text-xs text-amber-200/85">
                  Живое объёмное небо и парящие парусники
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAboutOpen(false)}
                aria-label="Закрыть окно О нас"
                className="rounded-lg p-1.5 text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm text-white/80 leading-relaxed">
              <p>
                Aetheris объединяет процедурную атмосферу с объёмными кучевыми
                облаками, физическим положением солнца и луны и живой погодой
                вашего региона.
              </p>
              <p>
                В небе парят парусные корабли на собственном несущем облаке — с
                анимацией наполненных ветром парусов, бортовой качкой и поддержкой
                ваших 3D-моделей в форматах <span className="text-white">.glb</span>,{' '}
                <span className="text-white">.gltf</span>,{' '}
                <span className="text-white">.obj</span> и{' '}
                <span className="text-white">.fbx</span>.
              </p>
            </div>

            <div className="mt-4 rounded-xl bg-white/6 border border-white/10 px-4 py-3 text-xs text-white/75 space-y-1.5">
              <div className="flex items-center justify-between">
                <span>Обзор камеры</span>
                <span className="text-white/95">Зажмите левую кнопку мыши</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Высота полёта</span>
                <span className="text-white/95">Колесо мыши или Q / E</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Управление курсом</span>
                <span className="text-white/95">WASD или стрелки</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Скрыть / открыть настройки</span>
                <span className="text-white/95">Клавиша H</span>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setAboutOpen(false)}
                className="rounded-lg bg-white px-4 py-1.5 text-xs font-medium text-[#09111e] hover:bg-white/90 transition-colors cursor-pointer"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Unified Bottom Control Dock (flies in when Manual Settings selected) */}
      <div
        className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-max max-w-[96vw] transition-all duration-200 ${
          hudHidden
            ? 'translate-y-32 opacity-0 pointer-events-none'
            : 'translate-y-0 opacity-100'
        }`}
      >
        <div className="flex flex-col items-center">
          {/* Collapse Handle */}
          <button
            type="button"
            onClick={() => setHudHidden(true)}
            title="Скрыть панель (H)"
            className="mb-1.5 flex items-center gap-1 rounded-md bg-[#09111e]/75 hover:bg-[#09111e]/90 border border-white/12 px-2.5 py-1 text-[11px] font-medium text-white/75 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <ChevronDown className="w-3 h-3" />
            <span>Скрыть</span>
          </button>

          {/* Dedicated Flight Settings Panel (Speed + Direction) */}
          {flightOpen && (
            <div className="mb-2 w-full rounded-xl bg-[#09111e]/90 border border-white/14 px-5 py-4 shadow-2xl">
              <div className="flex flex-col gap-3.5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                  <label className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-white/75">Скорость полёта</span>
                      <span className="font-mono-tabular text-white/95">
                        {settings.flightSpeed.toFixed(1)}× ({telemetry.speedKnots} уз)
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={6}
                      step={0.1}
                      value={settings.flightSpeed}
                      onChange={(e) =>
                        setSettings((prev) => ({
                          ...prev,
                          flightSpeed: Number(e.target.value),
                        }))
                      }
                      className="aether-slider w-full"
                    />
                  </label>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs text-white/75">Направление полёта</span>
                    <div className="flex flex-wrap items-center gap-1 rounded-lg bg-white/8 p-0.5">
                      <button
                        type="button"
                        onClick={() => handleFlightDirection('celestial')}
                        title="В сторону солнца, а после заката — к луне"
                        className={`flex items-center justify-center gap-1 flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          settings.flightDirection === 'celestial'
                            ? 'bg-emerald-300 text-[#09111e]'
                            : 'text-emerald-200/85 hover:text-white'
                        }`}
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Солнце и Луна</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFlightDirection('free')}
                        className={`flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          settings.flightDirection === 'free'
                            ? 'bg-white text-[#09111e]'
                            : 'text-white/75 hover:text-white'
                        }`}
                      >
                        Свободно
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFlightDirection('sun')}
                        className={`flex items-center justify-center gap-1 flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          settings.flightDirection === 'sun'
                            ? 'bg-amber-300 text-[#09111e]'
                            : 'text-amber-200/85 hover:text-white'
                        }`}
                      >
                        <Sun className="w-3 h-3" />
                        <span>На солнце</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFlightDirection('moon')}
                        className={`flex items-center justify-center gap-1 flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          settings.flightDirection === 'moon'
                            ? 'bg-indigo-300 text-[#09111e]'
                            : 'text-indigo-200/85 hover:text-white'
                        }`}
                      >
                        <Moon className="w-3 h-3" />
                        <span>На луну</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFlightDirection('cardinal')}
                        className={`flex items-center justify-center gap-1 flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          settings.flightDirection === 'cardinal'
                            ? 'bg-sky-300 text-[#09111e]'
                            : 'text-sky-200/85 hover:text-white'
                        }`}
                      >
                        <Compass className="w-3 h-3" />
                        <span>Сторона света</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Compass Cardinal Selector */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                  <span className="text-[11px] text-white/65">Курс по сторонам света:</span>
                  <div className="flex flex-wrap items-center gap-1">
                    {COMPASS_POINTS.map((pt) => {
                      const active =
                        settings.flightDirection === 'cardinal' &&
                        settings.flightCardinalDeg === pt.deg;
                      return (
                        <button
                          key={pt.label}
                          type="button"
                          onClick={() =>
                            setSettings((prev) => ({
                              ...prev,
                              flightDirection: 'cardinal',
                              flightCardinalDeg: pt.deg,
                            }))
                          }
                          title={`${pt.label} (${pt.deg}°)`}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-sky-300 text-[#09111e]'
                              : 'bg-white/8 text-white/75 hover:text-white hover:bg-white/14'
                          }`}
                        >
                          {pt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Dedicated Ship Settings Panel */}
          {shipOpen && (
            <div className="mb-2 w-full rounded-xl bg-[#09111e]/90 border border-white/14 px-5 py-4 shadow-2xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-center">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-white/75">Корабль в небе</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSettings((prev) => ({
                        ...prev,
                        shipEnabled: !prev.shipEnabled,
                      }))
                    }
                    className={`flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      settings.shipEnabled
                        ? 'bg-amber-300 text-[#09111e]'
                        : 'bg-white/10 text-white/75 hover:text-white hover:bg-white/16'
                    }`}
                  >
                    <Ship className="w-3.5 h-3.5" />
                    <span>{settings.shipEnabled ? 'Включён' : 'Выключен'}</span>
                  </button>
                </div>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/75">Скорость корабля</span>
                    <span className="font-mono-tabular text-white/95">
                      {settings.shipSpeed.toFixed(1)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2.5}
                    step={0.1}
                    value={settings.shipSpeed}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        shipSpeed: Number(e.target.value),
                      }))
                    }
                    className="aether-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/75">Покачиваний до порыва</span>
                    <span className="font-mono-tabular text-white/95">
                      {settings.shipGustRocks}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={20}
                    step={1}
                    value={settings.shipGustRocks}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        shipGustRocks: Number(e.target.value),
                      }))
                    }
                    className="aether-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/75">Амплитуда покачиваний</span>
                    <span className="font-mono-tabular text-white/95">
                      {Math.round(settings.shipSwayAmp * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2.0}
                    step={0.05}
                    value={settings.shipSwayAmp}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        shipSwayAmp: Number(e.target.value),
                      }))
                    }
                    className="aether-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/75">Удаление и приближение</span>
                    <span className="font-mono-tabular text-white/95">
                      {Math.round(settings.shipSurgeAmp * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2.0}
                    step={0.05}
                    value={settings.shipSurgeAmp}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        shipSurgeAmp: Number(e.target.value),
                      }))
                    }
                    className="aether-slider w-full"
                  />
                </label>
              </div>

              {/* Ship Quality Selector (Auto / Low / Medium / High) */}
              <div className="mt-3.5 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-white/65">Качество корабля:</span>
                  <div className="flex items-center gap-1 rounded-lg bg-white/8 p-0.5">
                    {SHIP_QUALITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            shipQuality: opt.id,
                          }))
                        }
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          settings.shipQuality === opt.id
                            ? 'bg-amber-300 text-[#09111e]'
                            : 'text-white/75 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <span className="text-[11px] text-amber-200/80">
                  {settings.shipQuality === 'auto'
                    ? `Авто: ${SHIP_QUALITY_LABELS[resolvedShipQuality]} (${shipQualityReason})`
                    : `Выбрано: ${SHIP_QUALITY_LABELS[resolvedShipQuality]}`}
                </span>
              </div>

              {/* Ship Selector + Orientation + Upload Row */}
              <div className="mt-3 pt-3 border-t border-white/10 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-white/60 mr-1">Выбрать корабль:</span>

                    <button
                      type="button"
                      onClick={() => void handleSelectShip('frigate')}
                      className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        settings.shipSelection === 'frigate'
                          ? 'bg-amber-300 text-[#09111e]'
                          : 'bg-white/10 text-white/80 hover:text-white hover:bg-white/18'
                      }`}
                    >
                      Фрегат
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSelectShip('galleon')}
                      className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        settings.shipSelection === 'galleon'
                          ? 'bg-amber-300 text-[#09111e]'
                          : 'bg-white/10 text-white/80 hover:text-white hover:bg-white/18'
                      }`}
                    >
                      Галеон
                    </button>

                    {savedShips.map((ship) => {
                      const sel = `custom:${ship.id}`;
                      const active = settings.shipSelection === sel;
                      const shortName = ship.name.replace(/\.(glb|gltf|obj|fbx)$/i, '');
                      return (
                        <div
                          key={ship.id}
                          className={`flex items-center rounded-lg overflow-hidden border transition-colors ${
                            active
                              ? 'bg-amber-300 border-amber-300 text-[#09111e]'
                              : 'bg-white/10 border-white/12 text-white/85 hover:bg-white/16'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleSelectShip(sel)}
                            title={ship.name}
                            className="px-2.5 py-1 text-xs font-medium max-w-[140px] truncate cursor-pointer"
                          >
                            {shortName}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSavedShip(ship.id)}
                            title="Удалить модель"
                            className={`px-1.5 py-1 transition-colors cursor-pointer ${
                              active
                                ? 'hover:bg-black/15 text-[#09111e]/75'
                                : 'hover:bg-white/15 text-white/55 hover:text-white'
                            }`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => shipFileInputRef.current?.click()}
                      className="flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/18 border border-white/12 px-2.5 py-1 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5 text-amber-300" />
                      <span>Добавить (.glb / .obj / .fbx)</span>
                    </button>
                  </div>
                </div>

                {/* Orientation & Scale Controls for Active Ship */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          shipModelYawDeg: (prev.shipModelYawDeg + 180) % 360,
                        }))
                      }
                      title="Развернуть корабль на 180°"
                      className="flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/18 px-2.5 py-1 text-xs text-white/90 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCw className="w-3.5 h-3.5 text-amber-300" />
                      <span>Развернуть 180°</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          shipModelYawDeg: (prev.shipModelYawDeg + 90) % 360,
                        }))
                      }
                      title="Повернуть модель на 90°"
                      className="flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/18 px-2.5 py-1 text-xs text-white/90 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      <span>Поворот: {settings.shipModelYawDeg}°</span>
                    </button>
                  </div>

                  <label className="flex items-center gap-2.5 min-w-[180px]">
                    <span className="text-xs text-white/75 whitespace-nowrap">Масштаб</span>
                    <input
                      type="range"
                      min={0.4}
                      max={2.2}
                      step={0.05}
                      value={settings.shipModelScale}
                      onChange={(e) =>
                        setSettings((prev) => ({
                          ...prev,
                          shipModelScale: Number(e.target.value),
                        }))
                      }
                      className="aether-slider w-24"
                    />
                    <span className="text-xs font-mono-tabular text-white/95 w-9 text-right">
                      {settings.shipModelScale.toFixed(1)}×
                    </span>
                  </label>
                </div>
              </div>

              {shipLoadError && (
                <p className="mt-2 text-xs text-rose-300">{shipLoadError}</p>
              )}
            </div>
          )}

          {/* Expandable Fine-Tune Panel */}
          {tuneOpen && (
            <div className="mb-2 w-full rounded-xl bg-[#09111e]/88 border border-white/14 px-5 py-4 shadow-2xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/75">Плотность облаков</span>
                    <span className="font-mono-tabular text-white/95">
                      {Math.round(settings.cloudDensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1.5}
                    step={0.05}
                    value={settings.cloudDensity}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        cloudDensity: Number(e.target.value),
                      }))
                    }
                    className="aether-slider w-full"
                  />
                </label>

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-white/75">Детализация облаков</span>
                  <div className="flex items-center gap-1 rounded-lg bg-white/8 p-0.5">
                    {QUALITY_OPTIONS.map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() =>
                          setSettings((prev) => ({ ...prev, quality: q.id }))
                        }
                        className={`flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          settings.quality === q.id
                            ? 'bg-white text-[#09111e]'
                            : 'text-white/75 hover:text-white'
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Main Compact Control Bar */}
          <div className="flex flex-col gap-2 rounded-xl bg-[#09111e]/86 border border-white/14 px-3.5 py-2.5 shadow-2xl">
            {/* Row 1: Time of Day + Camera Modes + Extra/Audio */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-white/6 p-0.5">
                <button
                  type="button"
                  onClick={() => handleTimeMode('august-night')}
                  title="Звёздное августовское небо с Луной и Млечным Путём"
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    settings.timeMode === 'august-night'
                      ? 'bg-indigo-300 text-[#09111e]'
                      : 'text-indigo-200/90 hover:text-white hover:bg-white/8'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span>Август. ночь</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTimeMode('auto')}
                  title="Привязка к реальному времени суток"
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    settings.timeMode === 'auto'
                      ? 'bg-white text-[#09111e]'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Авто время</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTimeMode('noon')}
                  title="Всегда полдень (12:00)"
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    settings.timeMode === 'noon'
                      ? 'bg-sky-300 text-[#09111e]'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>12:00</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTimeMode('manual')}
                  title="Ручная настройка времени суток"
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    settings.timeMode === 'manual'
                      ? 'bg-white text-[#09111e]'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Вручную</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTimeMode('demo')}
                  title="Ускоренная демонстрация заката"
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    settings.timeMode === 'demo'
                      ? 'bg-amber-400 text-[#09111e]'
                      : 'text-amber-200/90 hover:text-white hover:bg-white/8'
                  }`}
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Демо закат</span>
                </button>
              </div>

              {settings.timeMode === 'manual' && (
                <div className="flex items-center gap-2 rounded-lg bg-white/6 px-2.5 py-1">
                  <input
                    type="range"
                    aria-label="Время суток вручную"
                    min={0}
                    max={23.95}
                    step={0.05}
                    value={settings.manualHour}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        manualHour: Number(e.target.value),
                      }))
                    }
                    className="aether-slider w-24 sm:w-28"
                  />
                  <span className="text-xs font-mono-tabular text-white/95 w-10 text-right">
                    {formatSolarHour(settings.manualHour)}
                  </span>
                </div>
              )}

              <div className="hidden sm:block h-5 w-px bg-white/12" />

              <div className="flex items-center gap-1 rounded-lg bg-white/6 p-0.5">
                {CAMERA_MODES.map((mode) => {
                  const active = settings.cameraMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => handleCameraMode(mode.id)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white/18 text-white'
                          : 'text-white/70 hover:text-white'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              <div className="hidden sm:block h-5 w-px bg-white/12" />

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setFlightOpen((prev) => !prev);
                    setShipOpen(false);
                    setTuneOpen(false);
                  }}
                  title="Настройка скорости и направления полёта"
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    flightOpen || settings.flightDirection !== 'free'
                      ? 'bg-emerald-300 text-[#09111e]'
                      : 'text-white/75 hover:text-white hover:bg-white/8'
                  }`}
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>Курс и скорость</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShipOpen((prev) => !prev);
                    setFlightOpen(false);
                    setTuneOpen(false);
                  }}
                  title="Настройка корабля"
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    shipOpen || settings.shipEnabled
                      ? 'bg-amber-300 text-[#09111e]'
                      : 'text-white/75 hover:text-white hover:bg-white/8'
                  }`}
                >
                  <Ship className="w-3.5 h-3.5" />
                  <span>Корабль</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      lensEffect: prev.lensEffect > 0.05 ? 0 : 0.45,
                    }))
                  }
                  title="Широкоугольный эффект линзы — туннель из облаков"
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    settings.lensEffect > 0.05
                      ? 'bg-sky-300 text-[#09111e]'
                      : 'text-white/75 hover:text-white hover:bg-white/8'
                  }`}
                >
                  <Aperture className="w-3.5 h-3.5" />
                  <span>Линза</span>
                </button>

                {settings.lensEffect > 0.05 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg bg-white/8 px-2.5 py-1">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="range"
                        aria-label="Сила эффекта линзы"
                        min={0.15}
                        max={1.0}
                        step={0.05}
                        value={settings.lensEffect}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            lensEffect: Number(e.target.value),
                          }))
                        }
                        className="aether-slider w-14 sm:w-16"
                      />
                      <span className="text-[11px] font-mono-tabular text-sky-200 w-8 text-right">
                        {Math.round(settings.lensEffect * 100)}%
                      </span>
                    </div>
                    <div className="h-3.5 w-px bg-white/15" />
                    <div className="flex items-center gap-1.5" title="Изгиб облачного горизонта при линзе">
                      <span className="text-[11px] text-white/65">Изгиб</span>
                      <input
                        type="range"
                        aria-label="Величина изгиба облаков при линзе"
                        min={-1.0}
                        max={1.0}
                        step={0.05}
                        value={settings.lensBend}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            lensBend: Number(e.target.value),
                          }))
                        }
                        className="aether-slider w-14 sm:w-16"
                      />
                      <span className="text-[11px] font-mono-tabular text-sky-200 w-9 text-right">
                        {settings.lensBend > 0.01 ? '+' : ''}
                        {Math.round(settings.lensBend * 100)}%
                      </span>
                    </div>
                    <div className="h-3.5 w-px bg-white/15" />
                    <div className="flex items-center gap-1.5" title="Угол наклона камеры (синхронизируется с перетаскиванием мышкой)">
                      <span className="text-[11px] text-white/65">Наклон</span>
                      <input
                        type="range"
                        aria-label="Угол наклона камеры в градусах"
                        min={-30}
                        max={20}
                        step={0.5}
                        value={settings.cameraPitchDeg}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            cameraPitchDeg: Number(e.target.value),
                          }))
                        }
                        className="aether-slider w-14 sm:w-16"
                      />
                      <span className="text-[11px] font-mono-tabular text-sky-200 w-10 text-right">
                        {settings.cameraPitchDeg > 0 ? '+' : ''}
                        {settings.cameraPitchDeg.toFixed(1)}°
                      </span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setTuneOpen((prev) => !prev);
                    setFlightOpen(false);
                    setShipOpen(false);
                  }}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    tuneOpen
                      ? 'bg-white/18 text-white'
                      : 'text-white/75 hover:text-white hover:bg-white/8'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Ещё</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetManualDefaults}
                  title="Сбросить настройки превью к значениям по умолчанию"
                  className="flex items-center justify-center rounded-md p-1.5 text-white/70 hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      audioEnabled: !prev.audioEnabled,
                    }))
                  }
                  aria-label={
                    settings.audioEnabled ? 'Выключить звук ветра' : 'Включить звук ветра'
                  }
                  title={settings.audioEnabled ? 'Выключить звук' : 'Звук ветра'}
                  className={`flex items-center justify-center rounded-md p-1.5 transition-colors cursor-pointer ${
                    settings.audioEnabled
                      ? 'bg-white/18 text-white'
                      : 'text-white/70 hover:text-white hover:bg-white/8'
                  }`}
                >
                  {settings.audioEnabled ? (
                    <Volume2 className="w-4 h-4" />
                  ) : (
                    <VolumeX className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Row 2: 5 Sunset Styles + Local Weather Auto Sunset */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 border-t border-white/10 pt-2">
              <button
                type="button"
                onClick={() => handleSunsetMode('auto')}
                title={
                  weatherInfo
                    ? `${weatherInfo.locationName}: ${weatherInfo.weatherSummary}, ${weatherInfo.temperatureC}°C, влажн. ${weatherInfo.humidityPct}%`
                    : 'Автовыбор заката по погоде вашего региона'
                }
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  settings.sunsetMode === 'auto'
                    ? 'bg-white text-[#09111e]'
                    : 'bg-white/8 text-white/80 hover:text-white hover:bg-white/14'
                }`}
              >
                <CloudSun className="w-3.5 h-3.5" />
                <span>Авто закат</span>
                {weatherInfo && matchedWeatherStyle && (
                  <span
                    className={`text-[10px] ${
                      settings.sunsetMode === 'auto'
                        ? 'text-[#09111e]/75'
                        : 'text-white/55'
                    }`}
                  >
                    ({weatherInfo.locationName} · {matchedWeatherStyle.label})
                  </span>
                )}
              </button>

              <div className="hidden sm:block h-4 w-px bg-white/10 mx-0.5" />

              {SUNSET_STYLES.map((style) => {
                const active = settings.sunsetMode === style.id;
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => handleSunsetMode(style.id)}
                    className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#09111e]'
                        : 'bg-white/6 text-white/75 hover:text-white hover:bg-white/12'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: style.swatch }}
                    />
                    <span>{style.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Row 3: Cloud Coverage Slider + Beyond-Horizon Auto Fronts */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 border-t border-white/10 pt-2 px-1">
              <span className="text-[11px] font-medium text-white/65 whitespace-nowrap">
                Мало
              </span>
              <input
                type="range"
                aria-label="Кучность облаков от нескольких до сплошного ковра"
                min={0.05}
                max={1.0}
                step={0.01}
                value={settings.cloudCoverage}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setSettings((prev) => ({
                    ...prev,
                    cloudCoverage: val,
                    autoEvolve: false,
                  }));
                }}
                className="aether-slider flex-1 min-w-[140px]"
              />
              <span className="text-[11px] font-medium text-white/65 whitespace-nowrap">
                Ковёр
              </span>
              <span className="text-xs font-mono-tabular text-white/90 w-9 text-right">
                {settings.autoEvolve
                  ? `${telemetry.localCoveragePct}%`
                  : `${Math.round(settings.cloudCoverage * 100)}%`}
              </span>
              <button
                type="button"
                onClick={() =>
                  setSettings((prev) => ({
                    ...prev,
                    autoEvolve: !prev.autoEvolve,
                  }))
                }
                title="Автоматическая смена плотности облаков за горизонтом без изменения видимых облаков"
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  settings.autoEvolve
                    ? 'bg-white text-[#09111e]'
                    : 'bg-white/10 text-white/75 hover:text-white hover:bg-white/16'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>Авто плотность</span>
              </button>
              {settings.autoEvolve && (
                <span className="text-[11px] text-sky-200/85 whitespace-nowrap">
                  Впереди: {telemetry.upcomingRegimeLabel}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
