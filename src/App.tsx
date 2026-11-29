import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Game } from './core/Game';
import {
  classifyWebGPUFailure,
  computeStageProgress,
  type LoadingProgress,
  type WebGPUFailureInfo,
  WebGPUUnsupportedError,
} from './core/WebGPURuntime';
import { PAINT_OPTIONS } from './tracks/TrackConfig';
import { LoadingScreen } from './ui/LoadingScreen';
import { MainMenu } from './ui/MainMenu';
import { VehicleSelection } from './ui/VehicleSelection';
import { RaceHUD } from './ui/RaceHUD';
import { PauseMenu } from './ui/PauseMenu';
import { ResultsScreen } from './ui/ResultsScreen';
import { SettingsModal } from './ui/SettingsModal';
import type {
  GameScreenState,
  GameSettings,
  PaintOption,
  PlayableEnvironmentId,
  RaceHUDData,
  VehicleArchetypeId,
  VehicleInput,
} from './types/game';

const INITIAL_HUD: RaceHUDData = {
  phase: 'countdown',
  countdownValue: 3,
  position: 4,
  totalRacers: 4,
  lap: 1,
  totalLaps: 3,
  raceTimeMs: 0,
  currentLapTimeMs: 0,
  bestLapMs: null,
  speedKmh: 0,
  rpmRatio: 0,
  surface: 'dirt',
  airborne: false,
  drifting: false,
  wrongWay: false,
  cameraMode: 'chase',
  checkpointBanner: null,
  lapBanner: null,
  racers: [],
  standings: [],
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameRef = useRef<Game | null>(null);

  const [screenState, setScreenState] = useState<GameScreenState>('title');
  const [garageOpen, setGarageOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deviceLostMessage, setDeviceLostMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState<LoadingProgress>({
    stage: 'checking',
    progress: computeStageProgress('checking', 0),
    label: 'Checking WebGPU device support',
  });
  const [loadingVisible, setLoadingVisible] = useState(true);
  const [webgpuFailure, setWebgpuFailure] = useState<WebGPUFailureInfo | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);

  const [selectedArchetype, setSelectedArchetype] = useState<VehicleArchetypeId>('buggy');
  const [selectedPaint, setSelectedPaint] = useState<PaintOption>(PAINT_OPTIONS[0]);
  const [selectedEnvironment, setSelectedEnvironment] = useState<PlayableEnvironmentId>('forest');
  const [hud, setHud] = useState<RaceHUDData>(INITIAL_HUD);
  const [minimapPath, setMinimapPath] = useState<Array<{ x: number; z: number }>>([]);
  const [trackBounds, setTrackBounds] = useState({
    minX: -120,
    maxX: 160,
    minZ: -100,
    maxZ: 190,
  });

  const isTouchDevice = useMemo(
    () =>
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0) &&
      window.innerWidth < 1024,
    [],
  );

  const [settings, setSettings] = useState<GameSettings>({
    difficulty: 'normal',
    masterVolume: 0.65,
    muted: false,
    graphicsQuality: 'high',
    showTouchControls: isTouchDevice,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    document.body.dataset.state = 'loading';
    let isMounted = true;
    let activeGame: Game | null = null;
    let fadeTimer: number | null = null;

    setWebgpuFailure(null);
    setDeviceLostMessage(null);
    setLoadingVisible(true);
    setLoading({
      stage: 'checking',
      progress: computeStageProgress('checking', 0.1),
      label: 'Checking WebGPU device support',
    });

    Game.create(canvas, settings, {
      onScreenChange: (next) => setScreenState(next),
      onHUDUpdate: (nextHud) => setHud(nextHud),
      onCameraModeChange: (mode) =>
        setHud((prev) => ({
          ...prev,
          cameraMode: mode,
        })),
      onLoadingProgress: (progress) => {
        if (isMounted) setLoading(progress);
      },
      onDeviceLost: (reason) => {
        if (isMounted) setDeviceLostMessage(reason);
      },
    })
      .then((game) => {
        if (!isMounted) {
          game.dispose();
          return;
        }
        activeGame = game;
        gameRef.current = game;
        canvasRef.current = game.getRenderingCanvas();
        document.body.dataset.state = 'title';

        // Support ?track=forest|city|school|cascade and ?autostart=1 for deep-linked circuit launches
        const params = new URLSearchParams(window.location.search);
        const reqTrack = params.get('track');
        if (
          reqTrack === 'city' ||
          reqTrack === 'school' ||
          reqTrack === 'forest' ||
          reqTrack === 'cascade'
        ) {
          if (reqTrack !== 'forest') {
            game.setEnvironment(reqTrack);
            setSelectedEnvironment(reqTrack);
          }
        }

        setMinimapPath(game.track.getMinimapPath(96));
        setTrackBounds(game.track.bounds);

        const camDistRaw = params.get('camDist');
        if (camDistRaw !== null) {
          const camDist = Number(camDistRaw);
          if (Number.isFinite(camDist)) {
            game.setFlyoverDistance(camDist);
          }
        }

        if (params.get('autostart') === '1') {
          setLoadingVisible(false);
          game.startRace();
        } else {
          fadeTimer = window.setTimeout(() => {
            if (isMounted) setLoadingVisible(false);
          }, 360);
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        const failureInfo =
          err instanceof WebGPUUnsupportedError ? err.info : classifyWebGPUFailure(err);
        document.body.dataset.state = 'webgpu-unsupported';
        setWebgpuFailure(failureInfo);
        setLoadingVisible(false);
      });

    return () => {
      isMounted = false;
      if (fadeTimer !== null) window.clearTimeout(fadeTimer);
      if (activeGame) {
        activeGame.dispose();
      }
      gameRef.current = null;
    };
    // Mount WebGPU canvas once (or retry on user request)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootAttempt]);

  const handleStartRace = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setGarageOpen(false);
    setSettingsOpen(false);
    gameRef.current?.startRace();
    canvasRef.current?.focus();
  }, []);

  // Bind Enter / Space on Title screen to start race
  useEffect(() => {
    if (screenState !== 'title' || garageOpen || settingsOpen || loadingVisible || webgpuFailure) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        handleStartRace();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screenState, garageOpen, settingsOpen, loadingVisible, webgpuFailure, handleStartRace]);

  const handleSelectArchetype = useCallback(
    (id: VehicleArchetypeId) => {
      setSelectedArchetype(id);
      gameRef.current?.setVehicleSelection(id, selectedPaint);
    },
    [selectedPaint],
  );

  const handleSelectPaint = useCallback(
    (paint: PaintOption) => {
      setSelectedPaint(paint);
      gameRef.current?.setVehicleSelection(selectedArchetype, paint);
    },
    [selectedArchetype],
  );

  const handleOpenGarage = useCallback(() => {
    setGarageOpen(true);
    gameRef.current?.setGarageOpen(true);
  }, []);

  const handleCloseGarage = useCallback(() => {
    setGarageOpen(false);
    gameRef.current?.setGarageOpen(false);
  }, []);

  const handleSelectEnvironment = useCallback((envId: PlayableEnvironmentId) => {
    setSelectedEnvironment(envId);
    gameRef.current?.setEnvironment(envId);
    if (gameRef.current) {
      setMinimapPath(gameRef.current.track.getMinimapPath(96));
      setTrackBounds(gameRef.current.track.bounds);
    }
  }, []);

  const handleSettingsChange = useCallback((next: GameSettings) => {
    setSettings(next);
    gameRef.current?.updateSettings(next);
  }, []);

  const handleToggleMute = useCallback(() => {
    setSettings((prev) => {
      const next = { ...prev, muted: !prev.muted };
      gameRef.current?.updateSettings(next);
      return next;
    });
  }, []);

  const handleTouchInput = useCallback((input: Partial<VehicleInput>) => {
    gameRef.current?.setTouchInput(input);
  }, []);

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#0b110d]">
      {/* Full-Viewport Babylon.js 3D Canvas */}
      <canvas
        ref={canvasRef}
        data-testid="game-canvas"
        tabIndex={0}
        className="block w-full h-full outline-none touch-none"
      />

      <LoadingScreen
        loading={loading}
        visible={loadingVisible}
        failure={webgpuFailure}
        onRetry={() => setBootAttempt((n) => n + 1)}
      />

      {deviceLostMessage && !webgpuFailure && (
        <div
          data-testid="webgpu-device-lost"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b110d]/95 p-6 text-center"
        >
          <div className="max-w-sm rounded-xl border border-amber-500/30 bg-[#121a15] p-6">
            <h2 className="font-display text-xl font-bold text-white mb-2">
              WebGPU Device Interrupted
            </h2>
            <p className="text-xs text-slate-300 mb-4">{deviceLostMessage}</p>
            <button
              type="button"
              onClick={() => setBootAttempt((n) => n + 1)}
              className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 font-semibold text-sm cursor-pointer"
            >
              Reinitialize WebGPU
            </button>
          </div>
        </div>
      )}

      {/* Title Screen & Garage */}
      {!loadingVisible && !webgpuFailure && screenState === 'title' && !garageOpen && (
        <MainMenu
          selectedArchetype={selectedArchetype}
          selectedPaint={selectedPaint}
          settings={settings}
          selectedEnvironment={selectedEnvironment}
          onSelectEnvironment={handleSelectEnvironment}
          onStartRace={handleStartRace}
          onOpenGarage={handleOpenGarage}
          onOpenSettings={() => setSettingsOpen(true)}
          onToggleMute={handleToggleMute}
        />
      )}

      {screenState === 'title' && garageOpen && (
        <VehicleSelection
          selectedArchetype={selectedArchetype}
          selectedPaint={selectedPaint}
          onSelectArchetype={handleSelectArchetype}
          onSelectPaint={handleSelectPaint}
          onBack={handleCloseGarage}
          onStartRace={handleStartRace}
        />
      )}

      {/* Playing Race HUD */}
      {screenState === 'playing' && (
        <RaceHUD
          hud={hud}
          minimapPath={minimapPath}
          bounds={trackBounds}
          muted={settings.muted}
          showTouchControls={settings.showTouchControls}
          onPause={() => gameRef.current?.pauseRace()}
          onRestartResetVehicle={() => gameRef.current?.resetPlayerVehicle()}
          onCycleCamera={() => gameRef.current?.cycleCamera()}
          onToggleMute={handleToggleMute}
          onTouchInput={handleTouchInput}
        />
      )}

      {/* Pause Overlay */}
      {screenState === 'paused' && (
        <PauseMenu
          onResume={() => gameRef.current?.resumeRace()}
          onRestart={handleStartRace}
          onOpenSettings={() => setSettingsOpen(true)}
          onMainMenu={() => gameRef.current?.returnToTitle()}
        />
      )}

      {/* Final Race Results */}
      {screenState === 'gameover' && (
        <ResultsScreen
          hud={hud}
          onRestart={handleStartRace}
          onMainMenu={() => gameRef.current?.returnToTitle()}
        />
      )}

      {/* Settings Modal (shared across Title & Pause) */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onChange={handleSettingsChange}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </main>
  );
}
