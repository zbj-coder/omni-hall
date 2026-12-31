import {
  GAME_SPEED_DEFAULT,
  GAME_SPEED_OPTIONS,
  normalizeGameSpeed
} from '../shared/physics.js';

export { GAME_SPEED_DEFAULT, GAME_SPEED_OPTIONS, normalizeGameSpeed };

const STORAGE_KEY = 'shuttle_blade_settings_v1';
const CONTROL_MODES = ['dual', 'onehand'];
const HANDEDNESS = ['right', 'left'];
const MIN_SENSITIVITY = 0.7;
const MAX_SENSITIVITY = 1.5;

export const COURT_THEMES = Object.freeze(['open', 'neon', 'campus']);
export const CAMERA_MODES = Object.freeze(['behind', 'broadcast', 'low', 'sideline']);
export const CAMERA_MODE_LABELS = Object.freeze({
  behind: '背视', broadcast: '转播', low: '贴地', sideline: '侧视'
});

export const DEFAULT_SETTINGS = Object.freeze({
  controlMode: 'dual',
  handedness: 'right',
  joySensitivity: 1.0,
  gameSpeed: GAME_SPEED_DEFAULT,
  softAssist: true,
  haptics: true,
  courtTheme: 'open',
  cameraMode: 'behind',
  bgmEnabled: true,
  autoReplay: true,
  tutorialSeen: false,
  danmakuEnabled: true
});

function clampSensitivity(value) {
  return Math.min(MAX_SENSITIVITY, Math.max(MIN_SENSITIVITY, value));
}

function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawSens = source.joySensitivity;
  const sens = typeof rawSens === 'number'
    ? rawSens
    : (typeof rawSens === 'string' && rawSens.trim() !== '' ? Number(rawSens) : NaN);

  return {
    controlMode: CONTROL_MODES.includes(source.controlMode)
      ? source.controlMode
      : DEFAULT_SETTINGS.controlMode,
    handedness: HANDEDNESS.includes(source.handedness)
      ? source.handedness
      : DEFAULT_SETTINGS.handedness,
    joySensitivity: Number.isFinite(sens)
      ? clampSensitivity(sens)
      : DEFAULT_SETTINGS.joySensitivity,
    gameSpeed: normalizeGameSpeed(source.gameSpeed),
    softAssist: typeof source.softAssist === 'boolean'
      ? source.softAssist
      : DEFAULT_SETTINGS.softAssist,
    haptics: typeof source.haptics === 'boolean'
      ? source.haptics
      : DEFAULT_SETTINGS.haptics,
    courtTheme: COURT_THEMES.includes(source.courtTheme)
      ? source.courtTheme
      : DEFAULT_SETTINGS.courtTheme,
    cameraMode: CAMERA_MODES.includes(source.cameraMode)
      ? source.cameraMode
      : DEFAULT_SETTINGS.cameraMode,
    bgmEnabled: typeof source.bgmEnabled === 'boolean'
      ? source.bgmEnabled
      : DEFAULT_SETTINGS.bgmEnabled,
    autoReplay: typeof source.autoReplay === 'boolean'
      ? source.autoReplay
      : DEFAULT_SETTINGS.autoReplay,
    tutorialSeen: typeof source.tutorialSeen === 'boolean'
      ? source.tutorialSeen
      : DEFAULT_SETTINGS.tutorialSeen,
    danmakuEnabled: typeof source.danmakuEnabled === 'boolean'
      ? source.danmakuEnabled
      : DEFAULT_SETTINGS.danmakuEnabled
  };
}

function readRaw() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const text = localStorage.getItem(STORAGE_KEY);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function writeRaw(settings) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 无痕模式或存储不可用时静默降级为内存设置
  }
}

export function loadSettings() {
  return normalizeSettings(readRaw());
}

export function saveSettings(patch = {}) {
  const current = normalizeSettings(readRaw());
  const merged = normalizeSettings({
    ...current,
    ...(patch && typeof patch === 'object' ? patch : {})
  });
  writeRaw(merged);
  return merged;
}

export function resetSettings() {
  const defaults = normalizeSettings(DEFAULT_SETTINGS);
  writeRaw(defaults);
  return defaults;
}
