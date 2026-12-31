import {
  COURT,
  PHYSICS,
  GAME_SPEED_DEFAULT,
  GAME_SPEED_OPTIONS,
  normalizeGameSpeed,
  getFlightRate,
  SHOT_TYPES,
  createShuttleState, replaceShuttle,
  createPlayerState,
  createMatchState,
  resetForServe, resetForServeDoubles, detectStrokeHand, triggerSplitStep,
  flightSeconds, stepShuttle,
  predictLandingPoint, computePositioningScore, positioningGrade,
  evaluateHitWindow,
  executeHit, attemptSwing,
  resolvePoint,
  applySoftMoveAssist,
  applyLoadoutToPlayer,
  updatePlayerStamina,
  addBladeEnergy, canTriggerBurst,
  updatePlayerMovement
} from '../shared/physics.js';
import { AI_PRESETS, createAIController, createDoublesAIController } from './ai.js';
import { createRenderer } from './renderer.js';
import { createControls } from './controls.js';
import { createAudio } from './audio.js';
import { createNetClient, getRoomFromUrl, buildRoomInviteUrl, getSpectateFromUrl, buildSpectateUrl } from './net.js';
import { createAuthClient } from './auth.js';
import { createDanmakuSystem } from './danmaku.js';
import { createEasterEggState, resetRallyEasterEggs, checkLinLeeDuel, onEasterEggHit,
  onEasterEggPoint, getEasterEggSummary } from './easter_eggs.js';
import { createUI, matchVfx as vfx } from './ui.js';
import { CAMERA_MODES, COURT_THEMES, loadSettings, saveSettings } from './settings.js';
import { createReplayBuffer, createReplayController, shouldTriggerHighlight, speedMpsToKmh } from './replay.js';
import {
  TOURNAMENT_ROUNDS, getRankForPoints, getDailySeed, getCharacterById,
  getCombinedLoadoutStats, getEffectiveAttributes, getCharacterBurstSpec, loadProfile, setLoadout, recordMatchResult
} from './profile.js';

const EMOTE_LABELS = { nice: '好球!', steady: '稳住!', again: '再来!', fire: '燃起来!' };
const TUTORIAL_STEPS = [
  { title: '走位移动', desc: '拖动摇杆、划屏或按 WASD，移动到接球位置。' },
  { title: '挥拍回球', desc: '按下击球键或划屏出拍，试试把球打过网。' },
  { title: '黄金重杀', desc: '抓住金光闪现的时机，按下重杀打出完美重杀！' }
];
const TUTORIAL_STEP_MS = 5000;

const WELCOME_AUTH_KEY = 'kunlun_blade_welcome_auth_seen_v1';

function hasSeenWelcomeAuth() {
  try {
    return localStorage.getItem(WELCOME_AUTH_KEY) === '1';
  } catch {
    return true;
  }
}

function markWelcomeAuthSeen() {
  try {
    localStorage.setItem(WELCOME_AUTH_KEY, '1');
  } catch {
    // 无痕或禁用存储时静默忽略
  }
}

let settings = loadSettings();
let roomGameSpeed = normalizeGameSpeed(settings.gameSpeed);
const danmaku = createDanmakuSystem(document.getElementById('danmaku-layer'), { enabled: settings.danmakuEnabled });
let easterEggState = createEasterEggState();
let lastCrowdMs = -Infinity;
let joiningInvite = false;
let profile = loadProfile();
let matchFormat = 'singles';
let roster = [];
let nearPartner = null;
let farPartner = null;
let bots = [];
let lastStriker = null;
let lowStamina = false;

function onSelectMatchFormat(format) {
  if (mode !== 'idle') return;
  matchFormat = format === 'doubles' ? 'doubles' : 'singles';
  if (ui.getMatchFormat?.() !== matchFormat) ui.setMatchFormat?.(matchFormat, { silent: true });
}

function onSelectTeammate(charId) {
  profile = setLoadout(profile.characterId, profile.racketId, charId);
  renderProfile();
}

function onSelectCharacter(charId) {
  return selectLoadout(charId, profile.racketId);
}

const canvas = document.getElementById('game-canvas');
const renderer = createRenderer(canvas);
const audio = createAudio();
const auth = createAuthClient();
let serveType = 'short';
let doublesTactic = 'auto';
const missedPlayers = new Set();
const realism = { enableRealism: true, enableOutRisk: true };
window.addEventListener('click', audio.unlock, { once: true, capture: true });
const ui = createUI({
  onSettingsChange: updateSettings,
  onInvite: acceptInvite,
  onToggleDanmaku: () => updateSettings({ danmakuEnabled: !settings.danmakuEnabled }),
  onSendChat(text) {
    if (!text || mode === 'idle') return false;
    if (isNetworkMatch()) return netClient.sendChat(text, 'danmaku');
    receiveChat({ text, sender: nickname, role: 'player' });
    return true;
  },
  async onAuthSubmit({ mode, name, password }) {
    const result = await (mode === 'register' ? auth.register(name, password) : auth.login(name, password));
    if (result.ok) {
      markWelcomeAuthSeen();
      syncAccount();
    }
    return result;
  },
  onAuthDismiss(wasWelcome) {
    if (wasWelcome) markWelcomeAuthSeen();
  },
  onGameSpeedChange: (speed) => setGameSpeed(speed, { toast: true }),
  onCycleGameSpeed: () => cycleGameSpeed(),
  onAuthLogout() {
    auth.logout();
    ui.lobby.clearPrivate();
    syncAccount();
  },
  onToggleServeTactic(next) {
    serveType = next === 'deep' ? 'flick' : next;
    matchState.serveType = serveType;
    syncServeTactic();
  },
  onToggleDoublesTactic(next) {
    doublesTactic = next ?? { auto: 'attack', attack: 'defend', defend: 'auto' }[doublesTactic];
    syncTactics();
  },
  onCycleCamera: cycleCameraMode,
  onCameraModeChange: setCameraMode,
  onToggleFullscreen: () => toggleGameFullscreen(),
  onToggleBgm: () => {
    audio.unlock();
    updateSettings({ bgmEnabled: settings.bgmEnabled === false });
  },
  onEmote: sendEmote,
  onReplayTutorial: () => {
    if (mode === 'idle') requestGameFullscreen();
    replayTutorial();
  },
  onSkipReplay: stopReplay,
  onSkipTutorial: finishTutorial,
  onSelectMatchFormat, onSelectTeammate, onSelectCharacter,
  onLoadoutChange: selectLoadout,
  onStartTournament: () => { requestGameFullscreen(); startTournament(); },
  onStartTraining: () => { requestGameFullscreen(); startTraining(); },
  onStartDaily: () => { requestGameFullscreen(); startDailyChallenge(); },
  onNextTournamentRound: nextTournamentRound,
  onStartSingle: (difficulty) => { requestGameFullscreen(); startSinglePlayer(difficulty); },
  onCreateRoom: () => { requestGameFullscreen(); createOnlineRoom(); },
  onJoinRoom: (roomId) => { requestGameFullscreen(); joinOnlineRoom(roomId); },
  onSpectateRoom: (roomId) => { requestGameFullscreen(); spectateRoom(roomId); },
  onCopySpectateLink: copySpectateLink,
  onQuickMatch: () => { requestGameFullscreen(); startQuickMatch(); },
  onCancelMatch: () => cancelWaiting(),
  onRematch: () => rematch(),
  onBackHome: () => backHome(),
  onExit: () => backHome(),
  onToggleMute: () => {
    audio.unlock();
    audio.setMuted(!audio.isMuted());
    ui.setMuted(audio.isMuted());
  },
  onNicknameChange(name) {
    nickname = name;
    netClient?.updatePresence();
  },
  onLobbySend: (text, peer) => netClient.sendLobby(text, peer),
  onLobbyInvite(peer) {
    if (roomId && presenceStatus === 'waiting') sendInvitation(peer);
    else createOnlineRoom(peer);
  },
  onLobbyJoin(code) {
    if (presenceStatus === 'waiting') cancelWaiting();
    joinOnlineRoom(code);
  }
});
ui.setMuted(audio.isMuted());

let userExitedFullscreen = false;
let wasFullscreen = false;
let touchDetected = false;

function isGameFullscreen() {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
}

function swallowPromise(result) {
  if (result && typeof result.then === 'function') {
    result.then(undefined, () => {});
  }
}

function requestGameFullscreen({ manual = false } = {}) {
  if (typeof document === 'undefined') return false;
  if (!manual && userExitedFullscreen) return false;
  if (isGameFullscreen()) {
    if (manual) userExitedFullscreen = false;
    return true;
  }
  if (manual) userExitedFullscreen = false;
  const el = document.documentElement;
  if (!el) return false;
  try {
    if (typeof el.requestFullscreen === 'function') {
      try {
        swallowPromise(el.requestFullscreen({ navigationUI: 'hide' }));
      } catch (_) {
        swallowPromise(el.requestFullscreen());
      }
      return true;
    }
    if (typeof el.webkitRequestFullscreen === 'function') {
      swallowPromise(el.webkitRequestFullscreen());
      return true;
    }
    if (typeof el.mozRequestFullScreen === 'function') {
      swallowPromise(el.mozRequestFullScreen());
      return true;
    }
    if (typeof el.msRequestFullscreen === 'function') {
      swallowPromise(el.msRequestFullscreen());
      return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

function exitGameFullscreen() {
  userExitedFullscreen = true;
  if (typeof document === 'undefined' || !isGameFullscreen()) return true;
  try {
    if (typeof document.exitFullscreen === 'function') {
      swallowPromise(document.exitFullscreen());
      return true;
    }
    if (typeof document.webkitExitFullscreen === 'function') {
      swallowPromise(document.webkitExitFullscreen());
      return true;
    }
    if (typeof document.mozCancelFullScreen === 'function') {
      swallowPromise(document.mozCancelFullScreen());
      return true;
    }
    if (typeof document.msExitFullscreen === 'function') {
      swallowPromise(document.msExitFullscreen());
      return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

function toggleGameFullscreen() {
  return isGameFullscreen() ? exitGameFullscreen() : requestGameFullscreen({ manual: true });
}

function detectTouchDevice() {
  if (typeof window === 'undefined') return false;
  const coarse = Boolean(
    window.matchMedia?.('(pointer: coarse)')?.matches ||
    window.matchMedia?.('(any-pointer: coarse)')?.matches
  );
  const maxTouch = typeof navigator !== 'undefined' && Number(navigator.maxTouchPoints) > 0;
  const hasTouchStart = 'ontouchstart' in window;
  const fineHover = Boolean(
    window.matchMedia?.('(pointer: fine) and (hover: hover)')?.matches
  );
  // Avoid false positives on non-touch desktop Chrome exposing ontouchstart with maxTouchPoints === 0
  const touchStartReliable = hasTouchStart && (
    typeof navigator?.maxTouchPoints !== 'number' ||
    navigator.maxTouchPoints > 0 ||
    !fineHover
  );
  return touchDetected || coarse || maxTouch || touchStartReliable;
}

function updateViewportState() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const w = Math.max(1, window.innerWidth || 390);
  const h = Math.max(1, window.innerHeight || 844);
  const isTouch = detectTouchDevice();
  const isWidePortrait = w < h && w >= 600;
  const body = document.body;
  if (body) {
    body.classList.toggle('is-touch', isTouch);
    body.classList.toggle('is-wide-portrait', isWidePortrait);
  }
  const rootStyle = document.documentElement?.style;
  if (!rootStyle) return;
  if (isWidePortrait) {
    rootStyle.setProperty('--portrait-scale', clamp(w / 485, 1.25, 2.25).toFixed(3));
    rootStyle.setProperty('--hud-scale', clamp(w / 520, 1.2, 1.92).toFixed(3));
    rootStyle.setProperty('--ctrl-scale', clamp(Math.min(w / 475, h / 900), 1.25, 2.1).toFixed(3));
  } else {
    rootStyle.removeProperty('--portrait-scale');
    rootStyle.removeProperty('--hud-scale');
    rootStyle.removeProperty('--ctrl-scale');
  }
}

function syncFullscreenState() {
  const active = isGameFullscreen();
  if (wasFullscreen && !active) userExitedFullscreen = true;
  if (active) userExitedFullscreen = false;
  wasFullscreen = active;
  ui.setFullscreenState?.(active);
  resize();
  requestAnimationFrame(resize);
  setTimeout(resize, 120);
}

let mode = 'idle';
let tournamentRound = null;
let daily = null;
let trainingDeadline = 0;
let trainingStreak = 0;
let bestTrainingStreak = 0;
let resultRecorded = false;
let difficulty = 'club';
let nickname = ui.getNickname();
let farName = '对手';
let roomId = '';
let myRole = 'p1';
let netConnected = false;
let pingMs = null;
let netClient = null;
let spectatorCount = 0;
let reconnecting = false;
let peerReconnecting = false;
let spectatorNearName = '';
const remoteTargets = { near: null, far: null };
let shuttleCorrection = null;

let matchState = createMatchState();
let nearPlayer = createPlayerState('near');
let farPlayer = createPlayerState('far');
let shuttle = createShuttleState();
let aiController = null;
let landing = null;
let hitWindow = evaluateHitWindow(nearPlayer, shuttle, matchState, true);

let slowMoStart = -Infinity;
let singleTimeMs = 0;
let lastHitstopMs = 0;
let holdFrameUntil = 0;
let captureImpact = false;
let serveTimer = null;
let lastNetSound = 0;
let hudThrottle = 0;
let lastFrameTime = performance.now();
let accumulator = 0;
let matchStats = freshStats();
let emoteReplyTimer = null;
let tutorial = null;
let lastSqueakMs = -Infinity;
let lastFastMove = null;
let previousFootwork = null;

const REPLAY_FPS = 60;
const REPLAY_HISTORY_SEC = 3;
const replayBuffer = createReplayBuffer({ fps: REPLAY_FPS, durationSec: REPLAY_HISTORY_SEC });
const replayCtrl = createReplayController(replayBuffer);
const replaySnapshot = { near: {}, far: {}, shuttle: {} };
const replaySwings = { near: null, far: null };
// 与 player_mesh 的动画时长一致。静止球员和联机对手的 swingTimer 不会逐帧更新。
const SWING_SECONDS = {
  jump_smash: 0.68, net_kill: 0.36, dive_save: 0.76, burst: 0.82,
  drive: 0.32, serve: 0.4, clear: 0.44
};
let replayAccumulator = 0;
let replayTime = 0;
let netVib = 0;
let lastWinningHit = null;
let lastReplayFrameTime = 0;
let afterReplay = null;

function isNetworkMatch() {
  return mode === 'online' || mode === 'spectator';
}

function canPlay() {
  return mode !== 'idle' && mode !== 'spectator' && !resultRecorded && !reconnecting && !peerReconnecting;
}

function resetInterpolation() {
  for (const key of Object.keys(remoteTargets)) remoteTargets[key] = null;
  shuttleCorrection = null;
  accumulator = 0;
}

function receivePosition(data) {
  if (!isNetworkMatch() || resultRecorded) return;
  const src = data.player || data.pos || data;
  const vel = data.vel || src.vel;
  const player = remotePlayer(data);
  if (!player) return;
  if (player === nearPartner && Number.isSafeInteger(data.misses) && data.misses > matchStats.partnerMisses
      && Number.isFinite(data.missTotal) && data.missTotal >= 0 && data.missTotal <= data.misses) {
    matchStats.partnerMisses = data.misses;
    matchStats.partnerMissTotal = data.missTotal;
  }
  const side = player.slot;
  const previous = remoteTargets[side] || player;
  if (Number.isFinite(data.staggerTimer)) {
    if (data.staggerTimer > 0 && !player.staggerTimer && shuttle.isFeint) feintDeceived(player);
    player.staggerTimer = clamp(data.staggerTimer, 0, 0.4);
  }
  if (Number.isFinite(data.stamina)) player.stamina = clamp(data.stamina, 0, 1);
  const partner = player === farPlayer ? farPartner : mode === 'spectator' && player === nearPlayer ? nearPartner : null;
  if (partner && !occupied(partner) && Number.isFinite(data.partnerX)) {
    receivePosition({ slot: partner.seat, x: data.partnerX, z: data.partnerZ,
      vx: data.partnerVx, vz: data.partnerVz, stamina: data.partnerStamina, staggerTimer: data.partnerStagger });
  }
  const vx = vel?.vx ?? vel?.x ?? src.vx ?? data.vx;
  const vz = vel?.vz ?? vel?.z ?? src.vz ?? data.vz;
  remoteTargets[side] = {
    x: Number.isFinite(src.x) ? src.x : previous.x,
    z: Number.isFinite(src.z) ? src.z : previous.z,
    vx: Number.isFinite(vx) ? vx : 0,
    vz: Number.isFinite(vz) ? vz : 0
  };
}

function smoothPlayer(player, alpha) {
  const target = remoteTargets[player.slot];
  if (!target) return;
  player.x += (target.x - player.x) * alpha;
  player.z += (target.z - player.z) * alpha;
  player.vx += (target.vx - player.vx) * alpha;
  player.vz += (target.vz - player.vz) * alpha;
}

function renderProfile() {
  ui.renderProfile(profile, getRankForPoints(profile.rankPoints));
  ui.setLoadoutUI?.(profile.characterId, profile.racketId, profile.teammateId);
}

function getActiveGameSpeed() {
  return isNetworkMatch() ? roomGameSpeed : normalizeGameSpeed(settings.gameSpeed);
}

function isSpeedLocked() {
  return mode === 'spectator' || (mode === 'online' && myRole !== 'p1');
}

function syncGameSpeedUI() {
  const speed = getActiveGameSpeed();
  matchState.gameSpeed = speed;
  const locked = isSpeedLocked();
  const note = mode === 'spectator'
    ? `观战模式：速率由房主同步（当前 ${speed.toFixed(1)}x）`
    : locked
      ? `联机对局：由房主控制速率（当前 ${speed.toFixed(1)}x）`
      : mode === 'online'
        ? '房主调整后将实时同步给全房间'
        : '';
  ui.updateGameSpeed?.(speed, { locked, note, isOnline: isNetworkMatch(), isHost: mode === 'online' && myRole === 'p1' });
}

function setGameSpeed(nextSpeed, { toast = true } = {}) {
  const normalized = normalizeGameSpeed(nextSpeed);
  if (isSpeedLocked()) {
    if (toast) ui.showSpeedToast?.(`联机由房主控制速率（当前 ${roomGameSpeed.toFixed(1)}x）`);
    return roomGameSpeed;
  }
  settings = saveSettings({ gameSpeed: normalized });
  if (mode === 'online' && myRole === 'p1') {
    roomGameSpeed = normalized;
    netClient?.setGameSpeed?.(normalized);
  } else if (!isNetworkMatch()) {
    roomGameSpeed = normalized;
  }
  syncGameSpeedUI();
  if (toast) ui.showSpeedToast?.(`对局速率：${normalized.toFixed(1)}x`);
  return normalized;
}

function cycleGameSpeed() {
  if (isSpeedLocked()) {
    return setGameSpeed(roomGameSpeed, { toast: true });
  }
  const current = getActiveGameSpeed();
  const idx = GAME_SPEED_OPTIONS.indexOf(current);
  const next = GAME_SPEED_OPTIONS[(idx + 1) % GAME_SPEED_OPTIONS.length];
  return setGameSpeed(next, { toast: true });
}

function roomOptions() {
  return {
    nickname, matchFormat,
    gameSpeed: normalizeGameSpeed(settings.gameSpeed),
    characterId: profile.characterId, partnerCharacterId: profile.teammateId
  };
}

function occupied(player) {
  return roster.find(entry => entry.slot === player.seat);
}

function remotePlayer(data) {
  if (!nearPartner) return mode === 'spectator' && data.side === 'near' ? nearPlayer : farPlayer;
  const seat = data.aiPartner ? ({ p1: 'p3', p2: 'p4' })[data.slot] : data.slot;
  return [nearPlayer, nearPartner, farPlayer, farPartner].find(p => p.seat === seat);
}

function applyLoadout() {
  const configs = {};
  function equip(key, player, id, racketId = 'carbon') {
    const { character: c, racket } = getEffectiveAttributes(id, racketId);
    const stats = getCombinedLoadoutStats(c, racket);
    applyLoadoutToPlayer(player, stats);
    player.characterId = c.id;
    player.matchFormat = matchState.matchFormat;
    configs[key] = { characterId: c.id, handedness: c.handedness, primaryColor: c.primaryColor,
      accentColor: c.accentColor, racket };
  }
  equip('near', nearPlayer, mode === 'spectator' ? occupied(nearPlayer)?.characterId : profile.characterId, profile.racketId);
  if (nearPartner) {
    equip('nearPartner', nearPartner, occupied(nearPartner)?.characterId || occupied(nearPlayer)?.partnerCharacterId || profile.teammateId);
    equip('far', farPlayer, occupied(farPlayer)?.characterId || 'leechongwei');
    equip('farPartner', farPartner, occupied(farPartner)?.characterId || occupied(farPlayer)?.partnerCharacterId || 'zhangli');
  }
  // setPlayersConfig 将球拍传给对应 mesh.applyRacketVisual，换拍时保留动作。
  renderer.setPlayersConfig?.(configs);
  controls.setBurstSpec(nearPlayer.burstSpec);
  controls.setBurstState(canTriggerBurst(nearPlayer), nearPlayer.burstSpec);
}

function feintDeceived(player) {
  if (player.side === 'far') matchStats.feints++;
  ui.showHitFeedback?.('假动作晃骗!', 'perfect');
  renderer.spawnFeintVFX?.({ x: player.x, y: 1.3, z: player.z }, shuttle.strokeHand);
}

function syncTactics() {
  matchState.serveType = serveType;
  for (const { player, controller } of bots) {
    if (player === nearPartner) controller.setTacticMode?.(doublesTactic);
  }
  syncServeTactic();
  ui.setDoublesTactic?.(doublesTactic, !!nearPartner && canPlay());
}

function syncServeTactic() {
  const serving = canPlay() && matchState.phase === 'serve' && matchState.server === 'near';
  // UI 将偷后场标为 deep，物理层使用 flick。
  ui.setServeTactic?.(serveType === 'flick' ? 'deep' : serveType, serving && nearPlayer.role !== 'back');
}

function setupControllers() {
  bots = [];
  function add(player, teammate) {
    const create = teammate ? createDoublesAIController : createAIController;
    const controller = create(difficulty, {
      ally: player === nearPartner,
      mode: mode === 'training' ? 'training_smash' : 'standard', seed: daily?.seed,
      onFeintDeceived: () => feintDeceived(player)
    });
    bots.push({ player, teammate, controller });
    return controller;
  }
  aiController = isNetworkMatch() ? null : add(farPlayer, farPartner);
  if (!nearPartner || mode === 'spectator') return;
  if (!occupied(nearPartner)) add(nearPartner, nearPlayer);
  if (!isNetworkMatch()) add(farPartner, farPlayer);
}

function prepareServeState() {
  missedPlayers.clear();
  lastStriker = null;
  if (nearPartner) resetForServeDoubles(matchState, [nearPlayer, nearPartner, farPlayer, farPartner], shuttle);
  else resetForServe(matchState, nearPlayer, farPlayer, shuttle);
}

function selectLoadout(characterId, racketId, teammateId = profile.teammateId) {
  if (teammateId === characterId) teammateId = profile.characterId === characterId
    ? (characterId === 'liyan' ? 'xulei' : 'liyan') : profile.characterId;
  profile = setLoadout(characterId, racketId, teammateId);
  renderProfile();
  applyLoadout();
  if (mode !== 'idle') syncBroadcastHud();
  return { ...profile };
}

function resetRally() {
  resetRallyEasterEggs(easterEggState);
  vfx?.setTrailStyle('normal');
  const changed = shuttle.needsChange;
  if (changed) {
    replaceShuttle(shuttle, matchState);
    matchStats.shuttleChanges = matchState.shuttleChanges;
    audio.playShuttleChange?.();
    ui.updateShuttleDurability?.(shuttle.durability, shuttle.frayed);
    ui.announce?.('羽毛球打坏，换新球!', 'serve', 1100);
  }
  resetReplayHistory();
  // 物理层换发保留装备和能量；特训无局间休息，体力也连续计算。
  const nearStamina = nearPlayer.stamina;
  const farStamina = farPlayer.stamina;
  prepareServeState();
  resetInterpolation();
  lastFastMove = null;
  previousFootwork = null;
  if (tutorial?.step === 1) {
    tutorial.x = nearPlayer.x;
    tutorial.z = nearPlayer.z;
  }
  if (mode === 'training') {
    nearPlayer.stamina = nearStamina;
    farPlayer.stamina = farStamina;
  }
  landing = null;
  syncBroadcastHud();
  syncServeTactic();
  return changed;
}

function freshStats() {
  return {
    positionTotal: 0, positionAttempts: 0, missTotal: 0, misses: 0, partnerMisses: 0, partnerMissTotal: 0,
    get positioningAccuracy() {
      const n = this.positionAttempts + this.partnerMisses;
      return n ? Math.round(100 * (this.positionTotal + this.partnerMissTotal) / n) : null;
    },
    forehandPoints: 0, backhandPoints: 0, forehands: 0, backhands: 0, netShots: 0, feints: 0, sweetspots: 0,
    maxSpeedKmh: 0, frameHits: 0, shuttleChanges: 0, outs: 0, partnerPoints: 0, partnerSmashes: 0,
    smashes: 0, perfects: 0, parries: 0, longestRally: 0, rallyHistory: [], speedSamples: []
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function normalizeDifficulty(id) {
  return AI_PRESETS && AI_PRESETS[id] ? id : 'club';
}

function clearServeTimer() {
  if (serveTimer !== null) {
    clearTimeout(serveTimer);
    serveTimer = null;
  }
}

function safeCall(fn, ...args) {
  if (typeof fn === 'function') {
    try { return fn(...args); } catch (_) { return undefined; }
  }
  return undefined;
}

function showEmote(side, key) {
  if (mode === 'idle' || resultRecorded || !Object.hasOwn(EMOTE_LABELS, key)) return;
  ui.showEmoteBubble?.(side, EMOTE_LABELS[key], renderer.projectPlayerHead?.(side));
  audio.playEmote?.();
}

function sendEmote(key) {
  if (!canPlay() || !Object.hasOwn(EMOTE_LABELS, key)) return;
  showEmote('near', key);
  if (mode === 'online') {
    safeCall(() => netClient?.sendEmote?.(key));
  } else if (aiController && Math.random() < 0.55) {
    clearTimeout(emoteReplyTimer);
    emoteReplyTimer = setTimeout(() => {
      const keys = Object.keys(EMOTE_LABELS);
      showEmote('far', keys[Math.floor(Math.random() * keys.length)]);
    }, 800);
  }
}

function receiveEmote(data) {
  if (!isNetworkMatch()) return;
  showEmote(data?.side || 'far', typeof data === 'string' ? data : data?.emote ?? data?.key);
}

function cancelTutorial() {
  if (!tutorial) return;
  clearTimeout(tutorial.timer);
  tutorial = null;
  ui.hideTutorial?.();
}

function finishTutorial() {
  if (!tutorial) return;
  cancelTutorial();
  updateSettings({ tutorialSeen: true });
}

function replayTutorial() {
  if (mode === 'spectator') return;
  if (mode === 'idle' || resultRecorded) {
    startSinglePlayer();
    if (tutorial) return;
  }
  startTutorial();
}

function startTutorial() {
  cancelTutorial();
  tutorial = { step: 1, start: performance.now(), x: nearPlayer.x, z: nearPlayer.z };
  updateTutorial();
}

// 使用真实时间，慢动作不延长引导。掉帧时按原定截止时间补进度。
function updateTutorial(hit = false) {
  if (!tutorial) return;
  const now = performance.now();
  const moved = Math.hypot(nearPlayer.x - tutorial.x, nearPlayer.z - tutorial.z) > 0.6;
  let completed = tutorial.step === 1 ? moved : hit;
  while (completed || now >= tutorial.start + TUTORIAL_STEP_MS) {
    if (tutorial.step === TUTORIAL_STEPS.length) return finishTutorial();
    clearTimeout(tutorial.timer);
    tutorial.timer = null;
    tutorial.step++;
    tutorial.start = Math.min(now, tutorial.start + TUTORIAL_STEP_MS);
    completed = false;
  }
  const elapsed = now - tutorial.start;
  if (!tutorial.timer) {
    tutorial.timer = setTimeout(() => {
      tutorial.timer = null;
      updateTutorial();
    }, TUTORIAL_STEP_MS - elapsed);
  }
  const { step } = tutorial;
  ui.showTutorial?.({
    step, total: TUTORIAL_STEPS.length, ...TUTORIAL_STEPS[step - 1],
    progress: (step - 1 + elapsed / TUTORIAL_STEP_MS) / TUTORIAL_STEPS.length
  });
}

function updateNetworkPause() {
  const paused = reconnecting || peerReconnecting;
  if (paused) {
    stopReplay();
    clearServeTimer();
    ui.hideEmotePicker?.();
  } else {
    ui.setReconnectBanner?.('');
    if (matchState.phase === 'point_over' && serveTimer === null) scheduleNextServe();
  }
  controls.setVisible(canPlay());
}

function updatePing(ms, tier) {
  if (!Number.isFinite(ms)) return;
  pingMs = ms;
  if (!isNetworkMatch()) return;
  if (ui.setPing) ui.setPing?.(ms, tier);
  else ui.setLatency?.(ms);
}

function updateSpectators(count) {
  spectatorCount = count ?? 0;
  ui.setSpectatorMode?.(mode === 'spectator', spectatorCount);
  const emoteButton = document.getElementById('hud-emote-btn');
  if (emoteButton) emoteButton.disabled = mode === 'spectator';
}

function startSpectating(info) {
  roomId = info.roomId || roomId;
  myRole = 'spectator';
  roomGameSpeed = normalizeGameSpeed(info.gameSpeed);
  spectatorNearName = info.nearName || info.p1Name || spectatorNearName || '近场选手';
  const rival = info.farName || info.p2Name || (mode === 'spectator' ? farName : '远场选手');
  startMatch({ mode: 'spectator', farName: rival, info });
  updateSpectators(info.spectatorCount ?? info.count ?? spectatorCount);
  applyAuthoritativeScore(info, true);
  if (!resultRecorded) ui.announce?.('已进入观战', 'serve');
}

function receiveChat(msg) {
  if (mode === 'idle') return;
  const isSelf = msg.seat ? msg.seat === myRole : msg.sender === nickname;
  ui.appendChat(msg);
  danmaku.push({ text: msg.text, sender: msg.sender, role: msg.role, isSelf });
}

let presenceStatus = 'lobby';
let inviteTarget = null;

function setPresence(status) {
  presenceStatus = status;
  netClient?.updatePresence();
}

function sendInvitation(peer) {
  const sent = netClient.sendLobby('邀请你加入好友房 ' + roomId, peer, roomId);
  ui.setWaitingStatus(sent ? '已发送约战邀请，等待球友加入…' : '邀请发送失败，请重试');
}

function ensureNet() {
  if (netClient) return netClient;
  netClient = createNetClient({
    getIdentity() {
      const { loggedIn, player } = auth.getState();
      return { name: nickname, loggedIn, playerId: player?.id ?? null, status: presenceStatus };
    },
    onPresence: ui.lobby.state,
    onLobbyHistory: ui.lobby.history,
    onLobbyMessage: ui.lobby.message,
    onLobbyError(msg) {
      if (ui.lobby.error(msg)) return true;
      if (presenceStatus !== 'waiting') return false;
      ui.setWaitingStatus(msg.message || '邀请发送失败，请重试');
      return true;
    },
    onChat: receiveChat,
    onChatHistory: messages => ui.setChatHistory(messages),
    onWaitingForHost: () => ui.setWaitingStatus('房主正在返回，马上开局...'),
    onConnected: () => {
      netConnected = true;
    },
    onDisconnected: () => {
      netConnected = false;
      pingMs = null;
      inviteTarget = null;
      if (presenceStatus === 'waiting') setPresence('lobby');
      if (isNetworkMatch() && !resultRecorded) {
        backHome();
        ui.announce?.('连接已中断，请重新加入房间', 'warn', 2200);
      } else {
        ui.setWaitingStatus('连接已中断，请返回重试');
      }
    },
    onReconnecting: ({ attempt, remainingMs }) => {
      netConnected = false;
      pingMs = null;
      reconnecting = true;
      updateNetworkPause();
      const text = `网络中断，正在重连（第 ${attempt} 次，剩余 ${Math.ceil(remainingMs / 1000)} 秒）`;
      ui.setReconnectBanner?.(text);
      if (attempt === 1 || !ui.setReconnectBanner) ui.announce?.(text, 'warn', 2000);
    },
    onReconnected: (msg) => {
      netConnected = true;
      reconnecting = false;
      peerReconnecting = !!msg.peerReconnecting;
      myRole = msg.role || myRole;
      if (msg.gameSpeed != null) roomGameSpeed = normalizeGameSpeed(msg.gameSpeed);
      updateSpectators(msg.spectatorCount ?? spectatorCount);
      applyAuthoritativeScore(msg, true);
      syncGameSpeedUI();
      updateNetworkPause();
      if (!peerReconnecting) ui.announce?.('连接已恢复，继续比赛', 'serve');
      else ui.setReconnectBanner?.('等待对手重新连接…');
    },
    onReconnectFailed: () => {
      netConnected = false;
      backHome();
      ui.announce?.('重连超时，请重新加入房间', 'warn', 2400);
    },
    onPeerReconnecting: () => {
      peerReconnecting = true;
      updateNetworkPause();
      ui.setReconnectBanner?.('对手掉线，等待重新连接…');
      ui.announce?.('对手正在重连，请稍候', 'warn', 2000);
    },
    onPeerReconnected: (msg) => {
      peerReconnecting = false;
      if (msg.score || msg.phase) applyAuthoritativeScore(msg, true);
      updateNetworkPause();
      if (!reconnecting) ui.announce?.('对手已重新连接', 'serve');
    },
    onSpectateJoined: startSpectating,
    onSpectatorCount: updateSpectators,
    onRoomSpeed: (msg) => {
      roomGameSpeed = normalizeGameSpeed(msg?.gameSpeed);
      syncGameSpeedUI();
      if (mode !== 'idle' && myRole !== 'p1') {
        ui.showSpeedToast?.(`对局速率：${roomGameSpeed.toFixed(1)}x（房主已同步）`);
      }
    },
    onRematchRequested: () => {
      if (mode === 'online') ui.setRematchHint?.('对手已准备再来一局，点击即可开赛！');
    },
    onRoomCreated: (data) => {
      const code = typeof data === 'string'
        ? data
        : (data && (data.roomId || data.code || data.id)) || '';
      roomId = String(code).toUpperCase();
      if (data?.gameSpeed != null) roomGameSpeed = normalizeGameSpeed(data.gameSpeed);
      syncGameSpeedUI();
      ui.showWaiting({
        roomId,
        inviteUrl: roomId ? buildRoomInviteUrl(roomId) : '',
        mode: 'room'
      });
      if (inviteTarget && roomId) sendInvitation(inviteTarget);
      inviteTarget = null;
    },
    onMatchStart: (data) => {
      if (mode === 'spectator' || data?.role === 'spectator') return startSpectating(data);
      const info = data && typeof data === 'object' ? data : {};
      if (info.roomId) roomId = String(info.roomId).toUpperCase();
      if (info.role) myRole = info.role;
      if (info.gameSpeed != null) roomGameSpeed = normalizeGameSpeed(info.gameSpeed);
      spectatorCount = info.spectatorCount ?? spectatorCount;
      const rival = info.players?.find(p => p.side === 'far')?.name || info.opponentName || info.rivalName || info.peerName || '线上对手';
      startMatch({ mode: 'online', info, difficulty: 'club', farName: rival, resetScore: true });
      ui.announce?.('比赛开始', 'serve');
      applyAuthoritativeScore(info, true);
    },
    onMatchAI: (data) => {
      const info = data && typeof data === 'object' ? data : {};
      const diff = normalizeDifficulty(info.difficulty || info.level);
      const aiName = info.name || info.nickname || (AI_PRESETS[diff] && AI_PRESETS[diff].name) || 'AI 对手';
      startMatch({ mode: 'single', difficulty: diff, farName: `${aiName} (AI)`, resetScore: true });
      ui.announce('已匹配 AI 对手', 'serve');
    },
    onRosterChange: info => {
      if (!nearPartner || !Array.isArray(info.players)) return;
      roster = info.players;
      applyLoadout();
      checkDuel();
      setupControllers();
      syncTactics();
    },
    onPeerPos: receivePosition,
    onPeerHit: (data) => {
      if (!isNetworkMatch() || resultRecorded) return;
      if (replayCtrl.isActive()) stopReplay();
      const hit = data.hit || data;
      const player = remotePlayer(data);
      if (player) applyRemoteHit(hit, player);
    },
    onEmote: receiveEmote,
    onScoreUpdate: (data) => applyAuthoritativeScore(data),
    onPeerLeft: () => {
      if (!isNetworkMatch()) return;
      backHome();
      ui.announce?.('对局已结束，选手已离开房间', 'warn', 2000);
    },
    onPing: updatePing,
    onError: (message, error) => {
      if (presenceStatus === 'waiting' && !netClient.getStatus().roomId) {
        inviteTarget = null;
        setPresence('lobby');
      }
      const code = error?.code ?? message?.code;
      if (joiningInvite && ['NO_ROOM', 'ROOM_NOT_FOUND', 'ROOM_EXPIRED', 'ROOM_FULL'].includes(code)) {
        backHome();
        ui.setInviteStatus(code === 'ROOM_FULL' ? '房间人数已满' : '房间已过期或已结束');
        return;
      }
      const text = typeof message === 'string' ? message : (message && message.message) || '联机出错';
      ui.announce?.(text, 'warn', 1600);
      ui.setWaitingStatus(text);
    }
  });
  return netClient;
}

function syncAccount() {
  const state = auth.getState();
  ui.updateAuthState?.(state);
  if (state.loggedIn && state.player?.name) {
    nickname = state.player.name;
    ui.setNickname(nickname);
  }
  netClient?.updatePresence();
}

async function withNet(action, waitingInfo) {
  // 只让使用缓存凭据的联机请求等待校验，单机启动不受网络延迟影响。
  if (sessionReady && auth.getState().loggedIn) {
    await sessionReady;
    if (mode !== 'idle') return;
  }
  const { loggedIn, player } = auth.getState();
  if (!loggedIn || !player?.name) {
    ui.openAuthModal?.({
      hint: '登录或注册后继续联机，单机模式可直接游玩。',
      onSuccess: () => withNet(action, waitingInfo)
    });
    return;
  }
  nickname = player.name;
  ui.setNickname(nickname);
  if (!netClient) ensureNet();
  setPresence('waiting');
  if (waitingInfo) ui.showWaiting(waitingInfo);
  action();
}

// 物理和旧版联机包使用数值质量，渲染层使用特效标签。
function effectQuality(shotType, quality) {
  if (shotType === 'burst') return 'burst';
  if (quality >= 1.15) return 'parry';
  if (shotType === 'smash' && quality >= 0.98) return 'perfect';
  return quality;
}

function resetReplayHistory() {
  replayBuffer.reset();
  replayTime = replayAccumulator = netVib = 0;
  lastWinningHit = null;
  for (const slot of Object.keys(replaySwings)) replaySwings[slot] = null;
}

function recordReplayHit(player, slot, shotType, quality, actionType, pos, speedMps) {
  const isBladeBurst = quality === 'burst' || shotType === 'burst';
  const isParry = quality === 'parry';
  const isDiveSave = actionType === 'dive_save' || shotType === 'dive_save';
  const isNetKill = actionType === 'net_kill' || shotType === 'net_kill';
  const shot = isBladeBurst ? 'blade_burst' : isDiveSave ? 'dive_save' : isNetKill ? 'net_kill' : shotType;
  const action = isParry ? 'dive_save' : actionType === 'normal' ? shotType : actionType;
  replaySwings[player.slot] = { action, start: replayTime, duration: SWING_SECONDS[action] ?? 0.38 };
  lastWinningHit = {
    type: 'hit', side: player.side, slot, strokeHand: player.strokeHand, shotType: shot, quality: isBladeBurst ? 'blade_burst' : quality,
    pos: { ...pos }, speedMps, speedKmh: speedMpsToKmh(speedMps, isParry ? 'parry' : shot),
    isParry, isBladeBurst, isDiveSave, isNetKill
  };
  // 直接采样触拍瞬间，保留首个物理步衰减前的速度和位置。
  pushReplayFrame(lastWinningHit);
}

function samplePlayer(out, player) {
  const swing = replaySwings[player.slot];
  const progress = swing ? (replayTime - swing.start) / swing.duration : 1;
  out.x = player.x;
  out.z = player.z;
  out.vx = player.vx;
  out.vz = player.vz;
  out.facing = player.facing;
  out.action = progress < 1 ? swing.action : Math.hypot(player.vx, player.vz) > 0.1 ? 'run' : 'idle';
  out.swingProgress = progress < 1 ? progress : 0;
  out.stamina = player.stamina;
  out.energy = player.energy;
}

function pushReplayFrame(event = null) {
  replayAccumulator = 0;
  replaySnapshot.t = replayTime;
  samplePlayer(replaySnapshot.near, nearPlayer);
  samplePlayer(replaySnapshot.far, farPlayer);
  if (nearPartner) {
    samplePlayer(replaySnapshot.nearPartner ??= {}, nearPartner);
    samplePlayer(replaySnapshot.farPartner ??= {}, farPartner);
  } else replaySnapshot.nearPartner = replaySnapshot.farPartner = null;
  const ball = replaySnapshot.shuttle;
  ball.x = shuttle.pos.x;
  ball.y = shuttle.pos.y;
  ball.z = shuttle.pos.z;
  ball.vx = shuttle.vel.x;
  ball.vy = shuttle.vel.y;
  ball.vz = shuttle.vel.z;
  ball.active = true;
  ball.inPlay = shuttle.inFlight;
  ball.shotType = lastWinningHit?.shotType ?? shuttle.shotType;
  ball.quality = lastWinningHit?.quality ?? shuttle.quality;
  replaySnapshot.netVib = netVib;
  replaySnapshot.event = event;
  replayBuffer.pushFrame(replaySnapshot);
}

function showReplay() {
  const { highlight, slowScale } = replayCtrl.getInfo();
  lastReplayFrameTime = performance.now();
  captureImpact = false;
  holdFrameUntil = 0;
  ui.showReplayOverlay({ ...highlight, slowScale });
}

function triggerReplayDemo() {
  if (replayCtrl.isActive()) return true;
  if (!replayCtrl.startDemo({ near: nearPlayer, far: farPlayer, shuttle })) return false;
  showReplay();
  return true;
}

function stopReplay(resume = true) {
  replayCtrl.stop();
  ui.hideReplayOverlay();
  const next = afterReplay;
  afterReplay = null;
  if (resume) next?.();
}

function renderReplay(now) {
  // 用真实时间控制回放长度，避免低帧率时物理步长上限拖延下一次发球。
  const dt = Math.max(0, (now - lastReplayFrameTime) / 1000);
  lastReplayFrameTime = Math.max(now, lastReplayFrameTime);
  const replay = replayCtrl.step(dt);
  const event = replay?.newlyTriggeredEvent;
  if (event) {
    // 只重放表现，避免 showHit 再次写入统计、教程和回放缓冲区。
    const shot = event.shotType === 'blade_burst' ? 'burst' : event.shotType;
    const quality = event.quality === 'blade_burst' ? 'burst' : event.quality;
    renderer.triggerPlayerSwing?.(event.slot ?? event.side, shot, quality, undefined, event.strokeHand);
    renderer.triggerHitEffect(event.pos ?? event.hitPos ?? replay.highlight.hitPos, shot, quality);
  }
  if (!replay?.active || replay.finished) {
    stopReplay();
    return false;
  }
  const { near, far, shuttle: ball, netVib } = replay.frame;
  renderer.render({
    nearPlayer: { ...near, side: 'near' },
    farPlayer: { ...far, side: 'far' },
    nearPartner: replay.frame.nearPartner ?? nearPartner, farPartner: replay.frame.farPartner ?? farPartner,
    shuttle: {
      pos: { x: ball.x, y: ball.y, z: ball.z }, vel: { x: ball.vx, y: ball.vy, z: ball.vz },
      inFlight: ball.inPlay, shotType: ball.shotType === 'blade_burst' ? 'burst' : ball.shotType,
      quality: ball.quality === 'blade_burst' ? 'burst' : ball.quality,
      speed: Math.hypot(ball.vx, ball.vy, ball.vz)
    },
    netVib, matchState, landing: null, hitWindow: null, replay, dt: dt * replay.slowScale
  });
  return true;
}

// 旧物理模块和旧回放没有 actionType，仅按击球位置推断表现，不改弹道。
function hitAction(player, shotType, quality, pos) {
  if (quality === 'burst' || shotType === 'burst') return 'burst';
  if (shotType === 'net_kill' || shotType === 'dive_save' || shotType === 'jump_smash') return shotType;
  if (shotType === 'smash' && Math.abs(pos.z) <= COURT.SHORT_SERVICE_LINE && pos.y > COURT.NET_HEIGHT_POST) return 'net_kill';
  if (shotType === 'clear' && pos.y < 1.1 && Math.hypot(pos.x - player.x, pos.z - player.z) > 1.05) return 'dive_save';
  return shotType === 'smash' && pos.y >= 2.1 ? 'jump_smash' : 'normal';
}

function recordPosition(player, score) {
  if (player.side !== 'near' || !Number.isFinite(score)) return;
  matchStats.positionTotal += clamp(score, 0, 1);
  matchStats.positionAttempts++;
}

function showMiss(player, result) {
  missedPlayers.add(player);
  recordPosition(player, result.positioningScore);
  const slot = player === nearPartner ? 'nearPartner' : player === farPartner ? 'farPartner' : player.side;
  renderer.triggerSwing(slot, result.shotType, detectStrokeHand(player, shuttle.pos), 'late');
}

function celebrateEgg(ev) {
  ui.showEasterEggBanner(ev);
  danmaku.push({ role: 'system', style: 'easter', text: ev.title });
  if (!isNetworkMatch()) danmaku.pushVirtualCrowd(ev.id === 'lin_lee_duel' ? 'lin_lee' : ev.id, ev.danmaku);
}

function checkDuel() {
  const team = (side, players, name) => [
    ...players.filter(Boolean).map(player => player.characterId),
    ...roster.filter(p => p.side === side).flatMap(p => [p.characterId, p.name]),
    ...name.split(/\s*\/\s*/)
  ];
  const ev = checkLinLeeDuel(easterEggState,
    team('near', [nearPlayer, nearPartner], mode === 'spectator' ? spectatorNearName : nickname),
    team('far', [farPlayer, farPartner], farName));
  if (ev) celebrateEgg(ev);
}

function checkHitEggs(player, shotType, actionType, pos, speedKmh) {
  const { side } = player;
  const isSmash = shotType === 'smash';
  const rally = easterEggState.rally;
  const events = onEasterEggHit(easterEggState, {
    side, shotType, isSmash, isDive: actionType === 'dive_save',
    isDefense: rally.lastShotWasSmash && rally.lastSmashSide !== side,
    rallyCount: matchState.rallyCount, speedKmh
  });
  for (const ev of events) {
    if (ev.energyBonus) addBladeEnergy(player, ev.energyBonus);
    if (ev.id === 'smash_streak_2' || ev.id === 'smash_streak_3') {
      vfx?.setTrailStyle(ev.streak === 2 ? 'flame' : 'lightning');
      vfx?.triggerSmashStreakFx(pos, ev.streak);
      if (ev.cameraShake) renderer.triggerShake?.(ev.cameraShake, 0.18);
    } else if (ev.id === 'defense_streak_2' || ev.id === 'defense_streak_3') {
      vfx?.triggerDefenseStreakFx(player, ev.streak);
    }
    celebrateEgg(ev);
  }
  const now = performance.now();
  if (!isNetworkMatch() && isSmash && speedKmh >= 350 && !events.length &&
      now - lastCrowdMs > 9000 && Math.random() < 0.45) {
    lastCrowdMs = now;
    danmaku.pushVirtualCrowd('smash');
  }
}

function showHit(player, shotType, quality, pos, actionType = hitAction(player, shotType, quality, pos), underhit = false) {
  missedPlayers.clear();
  if (shotType !== 'serve') recordPosition(player, shuttle.positioningScore);
  const q = actionType === 'burst' ? 'burst' : underhit ? 'late' : effectQuality(shotType, quality);
  // 发球、双方回击和联机同步均在首个物理步衰减之前采样。
  const { x, y, z } = shuttle.releaseVelocity ?? shuttle.vel;
  const speed = Math.hypot(x, y, z);
  checkHitEggs(player, shotType, actionType, pos, speed * 3.6);
  lastStriker = player;
  if (shotType === 'serve' && player === nearPlayer) syncServeTactic();
  const slot = player === nearPartner ? 'nearPartner' : player === farPartner ? 'farPartner' : player.side;
  const hand = shuttle.strokeHand ?? detectStrokeHand(player, pos);
  player.strokeHand = hand;
  ui.updateShuttleDurability?.(shuttle.durability, shuttle.frayed);
  if (player === nearPlayer) {
    if (hand === 'backhand') matchStats.backhands++;
    else matchStats.forehands++;
    if (shotType === 'net') matchStats.netShots++;
    if (shuttle.timingGrade === 'sweetspot' && !shuttle.isFrameShot) matchStats.sweetspots++;
  }
  if (player === nearPartner && shotType === 'smash') matchStats.partnerSmashes++;
  if (shuttle.isFrameShot) matchStats.frameHits++;
  recordReplayHit(player, slot, shotType, q, actionType, pos, speed);
  if (Number.isFinite(speed)) {
    matchStats.speedSamples.push(speed * 3.6);
    matchStats.maxSpeedKmh = Math.max(matchStats.maxSpeedKmh, speed * 3.6);
    const radarShot = (q === 'burst' || shotType === 'burst' || actionType === 'burst')
      ? 'blade_burst'
      : q === 'parry'
        ? 'parry'
        : (actionType === 'net_kill' || shotType === 'net_kill')
          ? 'net_kill'
          : (actionType === 'dive_save' || shotType === 'dive_save')
            ? 'dive_save'
            : (shotType || 'clear');
    const radarQuality = typeof q === 'string'
      ? q
      : (q >= 1.15 ? 'parry' : q >= 0.98 ? 'perfect' : q >= 0.72 ? 'good' : 'late');
    const speedKmh = lastWinningHit?.speedKmh ?? speedMpsToKmh(speed, radarShot);
    if (Number.isFinite(speedKmh) && speedKmh > 0) {
      ui.showSpeedRadar?.(speedKmh, radarShot, radarQuality);
    }
    if (shotType === 'smash' || q === 'burst' || (shotType === 'drive' && speed >= 35)) {
      audio.playWhoosh?.(clamp(speed / 80, 0, 1));
    }
  }
  if (player === nearPlayer && tutorial) updateTutorial(true);
  const poseHint = actionType === 'burst' ? 'jump_smash' : actionType === 'normal' ? undefined : actionType;
  if (underhit) audio.playUnderhit();
  if (!underhit || q === 'burst') audio.playHit(q === 'burst' ? 'burst' : shotType, quality, {
    isFrameShot: shuttle.isFrameShot, timingGrade: shuttle.timingGrade,
    power: 0.72 + 0.4 * clamp(speed / 55, 0, 1)
  });
  if (q === 'burst' || (aiController && (q === 'perfect' || q === 'parry'))) {
    slowMoStart = performance.now();
  }
  if (renderer.triggerSwing) renderer.triggerSwing(slot, shuttle.isFeint ? 'feint' : shotType, hand, q, poseHint);
  else renderer.triggerPlayerSwing?.(slot, shotType, q, poseHint, hand);
  if (player !== nearPlayer && (shotType === 'net' || shotType === 'feint')) {
    const who = player.side === 'near' ? '队友' : '对手';
    ui.showHitFeedback?.(`${who}${hand === 'backhand' ? '反手' : '正手'}${shotType === 'net' ? '搓网' : '假动作'}!`, shotType);
  }
  renderer.triggerHitEffect(pos, shotType, q);
  if (actionType === 'net_kill') {
    renderer.triggerNetKillEffect?.(pos);
    ui.showHitFeedback?.('网前扑杀!', 'net_kill');
  } else if (actionType === 'dive_save' || actionType === 'jump_smash') {
    renderer.triggerDiveDust?.({ x: player.x, y: 0, z: player.z });
    if (actionType === 'dive_save') ui.showHitFeedback?.('鱼跃救球!', 'dive_save');
    else {
      lastHitstopMs = 45;
      captureImpact = true;
    }
  } else if (actionType === 'burst') {
    renderer.triggerBurstActivation?.(player.side, pos);
    renderer.triggerShake(1.25, 0.35);
    const character = getCharacterById(player.characterId ?? occupied(player)?.characterId);
    const spec = player.burstSpec ?? getCharacterBurstSpec(character.id);
    ui.showHitFeedback?.(spec.name + '!', 'burst');
    ui.showEasterEggBanner?.({ badge: '⚡', title: `${character.name} · ${spec.name}！` });
    controls.triggerHaptic?.('perfect');
  }
  if (player === nearPlayer && shuttle.positioningGrade === 'poor') {
    ui.showHitFeedback?.(shuttle.isFrameShot ? '走位偏离·打框!' : '勉强够球', 'late');
  } else if (shuttle.isFrameShot) ui.showHitFeedback?.('打框!', 'late');
  return actionType;
}

function toCssColor(color, fallback) {
  if (typeof color === 'string' && color.trim()) return color;
  if (typeof color === 'number' && Number.isFinite(color)) {
    return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
  }
  return fallback;
}

function isMatchPoint() {
  if (mode === 'training' || matchState.phase === 'match_over') return false;
  const { score: { near, far }, winScore, maxScore } = matchState;
  const lead = Math.max(near, far);
  return lead >= maxScore - 1 || (lead >= winScore - 1 && near !== far);
}

function isGamePoint() {
  if (mode === 'training' || matchState.phase === 'match_over') return false;
  const { score: { near, far }, winScore, maxScore } = matchState;
  const lead = Math.max(near, far);
  return lead >= maxScore - 1 || (lead >= winScore - 1 && near !== far);
}

function syncBroadcastHud() {
  const nearColor = toCssColor(getCharacterById(nearPlayer.characterId ?? profile.characterId)?.primaryColor, '#3df0a6');
  const farColor = toCssColor(nearPartner ? getCharacterById(farPlayer.characterId).primaryColor : tournamentRound?.opponentColor ?? 0xe11d48, '#ffb830');
  const activeMatch = mode !== 'idle' && matchState.phase !== 'match_over';
  ui.updateBroadcastState?.({
    serverSide: activeMatch ? matchState.server : null,
    isMatchPoint: activeMatch ? isMatchPoint() : false,
    isGamePoint: activeMatch ? isGamePoint() : false,
    nearColor,
    farColor
  });
}

function recordPoint(scorer, wasMatchPoint) {
  const events = onEasterEggPoint(easterEggState, {
    winner: scorer, nearScore: matchState.score.near, farScore: matchState.score.far,
    targetScore: matchState.targetScore || matchState.winScore || 21,
    netCordTouched: Boolean(shuttle.netCordTouched || shuttle.touchedNet), lastHitter: shuttle.lastHitter
  });
  vfx?.setTrailStyle('normal');
  events.forEach(celebrateEgg);
  if (scorer === 'near' && lastStriker === nearPlayer) {
    if (shuttle.strokeHand === 'backhand') matchStats.backhandPoints++;
    else matchStats.forehandPoints++;
  } else if (scorer === 'near' && nearPartner && lastStriker === nearPartner) {
    matchStats.partnerPoints++;
  }
  matchStats.rallyHistory.push(matchState.rallyCount);
  const perfectWinner = scorer === shuttle.lastHitter && shuttle.shotType === 'smash'
    && effectQuality(shuttle.shotType, shuttle.quality) === 'perfect';
  if (matchState.rallyCount >= 6 || perfectWinner) audio.playCrowdCheer?.(0.9);
  const big = shuttle.shotType === 'smash' || shuttle.quality === 'burst' || shuttle.quality === 'perfect' ||
    wasMatchPoint || isMatchPoint() || matchState.phase === 'match_over';
  renderer.triggerAudienceCheer?.(big ? 1.2 : 0.7);
  if (mode !== 'training' && settings.autoReplay && lastWinningHit) {
    const highlight = shouldTriggerHighlight(lastWinningHit);
    if (highlight) {
      const options = isNetworkMatch()
        ? { durationSec: 1.3, slowScale: 0.45 }
        : { durationSec: 2.2, slowScale: 0.35 };
      // 鱼跃挑球的飞行时间可能超过默认的 1.6 秒，需向前找到实际触拍帧。
      if (replayCtrl.start(highlight, { ...options, lookbackSec: REPLAY_HISTORY_SEC })) showReplay();
    }
  }
}

function applyAuthoritativeScore(data, initial = false) {
  if (!isNetworkMatch() || resultRecorded) return;
  const previousTotal = matchState.score.near + matchState.score.far;
  const wasMatchPoint = isMatchPoint();
  if (data.score) {
    if (typeof data.score.near === 'number') matchState.score.near = data.score.near;
    if (typeof data.score.far === 'number') matchState.score.far = data.score.far;
  }
  if (data.server) matchState.server = data.server;
  if (data.winner !== undefined) matchState.winner = data.winner;
  if (data.matchOver) matchState.phase = 'match_over';
  else if (data.phase) matchState.phase = data.phase;
  if (initial && matchState.phase === 'serve') resetRally();
  if (initial && nearPartner && matchState.phase === 'rally' && data.currentHit) {
    const striker = remotePlayer(data.currentHit);
    if (striker) {
      applyRemoteHit(data.currentHit, striker);
      // A late entrant catches up without submitting an extra point claim.
      if (shuttle.inFlight && Number.isFinite(data.flightAgeMs)) {
        stepShuttle(shuttle, flightSeconds(clamp(data.flightAgeMs / 1000, 0, 8), getActiveGameSpeed()));
      }
    }
  }
  if (matchState.phase === 'point_over' || matchState.phase === 'match_over') {
    shuttle.inFlight = false;
    shuttleCorrection = null;
  }
  if (data.rallyCount !== undefined) matchState.rallyCount = data.rallyCount;
  // 本地已判分时，服务端确认同一分不再欢呼。
  const newPoint = matchState.score.near + matchState.score.far > previousTotal;
  if (!initial && newPoint) {
    if (data.reason === 'out') showOut(data.landingResult?.landPos ?? landing ?? shuttle.pos);
    recordPoint(data.scorer || matchState.server, wasMatchPoint);
  }
  if ((initial || newPoint) && matchState.phase === 'point_over') scheduleNextServe();
  if ((initial || newPoint) && matchState.phase === 'serve' && isMatchPoint()) {
    audio.playMatchPointHeartbeat?.();
  }
  ui.updateHUD({ score: matchState.score, server: matchState.server, rallyCount: matchState.rallyCount });
  syncBroadcastHud();
  if (matchState.phase === 'match_over') {
    audio.playWhistle();
    finishMatch();
  }
}

function applyRemoteHit(hit, player) {
  if (!hit || matchState.phase === 'match_over') return;
  const { side } = player;
  const previous = { ...shuttle.pos };
  if (matchState.phase === 'point_over' && (hit.isServe || hit.shotType === 'serve')) {
    clearServeTimer();
    resetRally();
  }
  const before = matchState.rallyCount;
  let actionType = hit.actionType;
  if (hit.burst || hit.quality === 'burst') actionType = 'burst';
  const shotType = hit.shotType || 'drive';
  if (hit.burst && hit.burstCharacterId) {
    player.characterId = getCharacterById(hit.burstCharacterId).id;
    player.burstSpec = getCharacterBurstSpec(player.characterId);
  }
  const quality = hit.quality ?? (hit.isParry ? 1.2 : hit.isPerfect ? 1 : 0.6);
  const q = hit.isParry ? 'parry' : hit.isPerfect ? 'perfect' : effectQuality(shotType, quality);
  const pos = hit.pos || null;
  const { vx, vy, vz, x, y, z } = hit.vel || {};
  const vel = { x: vx ?? x, y: vy ?? y, z: vz ?? z };
  if (pos && ![pos.x, pos.y, pos.z].every(Number.isFinite)) return;
  if ([vel.x, vel.y, vel.z].every(Number.isFinite)) {
    if (pos) shuttle.pos = { ...pos };
    shuttle.vel = vel;
    shuttle.isFrameShot = hit.isFrameShot === true;
    shuttle.timingGrade = hit.timingGrade ?? null;
    shuttle.positioningScore = hit.positioningScore ?? null;
    shuttle.positioningGrade = hit.positioningGrade ?? null;
    shuttle.missedByPosition = false;
    shuttle.lastHitMeta = {
      shotType, actionType, quality, slot: player.slot, strokeHand: hit.strokeHand,
      positioningScore: shuttle.positioningScore, positioningGrade: shuttle.positioningGrade, missedByPosition: false
    };
    if (Number.isFinite(hit.durability)) {
      shuttle.durability = clamp(hit.durability, 0, 100);
      shuttle.frayed = shuttle.durability <= 35;
      shuttle.needsChange = shuttle.durability === 0;
    }
    shuttle.strokeHand = hit.strokeHand ?? detectStrokeHand(player, shuttle.pos);
    shuttle.isFeint = shotType === 'feint' || (shotType === 'serve' && hit.feintServe === true);
    shuttle.feintSteps = shuttle.isFeint && hit.delayedRelease ? (hit.burst ? 18 : 10) : 0;
    shuttle.receiveDifficulty = Number.isFinite(hit.receiveDifficulty) ? clamp(hit.receiveDifficulty, 0, 1) : 0.5;
    shuttle.opportunityBall = !!hit.opportunityBall;
    shuttle.burst = !!hit.burst;
    shuttle.releaseVelocity = shuttle.feintSteps ? vel : null;
    if (shuttle.feintSteps) shuttle.vel = { x: -Math.sign(vel.x || 1) * 0.6, y: 0, z: 0 };
    shuttle.netSpin = Number.isFinite(hit.netSpin) ? hit.netSpin : 0;
    shuttle.feintDeception = hit.feintDeception ?? 0;
    if (hit.footworkState) Object.assign(player, { footworkState: hit.footworkState, footworkTimer: 0.3 });
    if (Number.isFinite(hit.jumpHeightScale)) player.jumpHeightScale = hit.jumpHeightScale;
    for (const defender of [nearPlayer, nearPartner, farPlayer, farPartner]) {
      if (defender && defender.side !== side) triggerSplitStep(defender);
    }
    if (shuttle.isFeint && side === 'far' && mode === 'online' &&
        nearPlayer.vx * vel.x < 0 && Math.abs(nearPlayer.vx) > 1) {
      nearPlayer.staggerTimer = 0.28;
      feintDeceived(nearPlayer);
    }
    shuttle.inFlight = true;
    shuttle.lastHitter = side;
    shuttle.shotType = shotType;
    shuttle.quality = quality;
    shuttle.hitTime = performance.now();
    shuttle.speed = Math.hypot(vel.x, vel.y, vel.z);
    shuttle.touchedNet = false;
  } else {
    const res = safeCall(() => executeHit(shuttle, player, shotType, hit.aimX, performance.now(), matchState, { ...realism, serveType: hit.serveType ?? 'short', feintServe: hit.feintServe }));
    if (!res || res.ok === false) return;
    actionType ??= res.actionType;
  }
  clearServeTimer();
  matchState.phase = 'rally';
  if (matchState.rallyCount === before) matchState.rallyCount += 1;
  matchStats.longestRally = Math.max(matchStats.longestRally, matchState.rallyCount);
  matchState.stats.longestRally = Math.max(matchState.stats.longestRally || 0, matchState.rallyCount);

  const isParry = actionType !== 'burst' && !hit.underhit && q === 'parry';
  const isPerfect = actionType !== 'burst' && !hit.underhit && q === 'perfect';
  lastHitstopMs = isParry ? 90 : isPerfect ? 75 : 0;
  showHit(player, shotType, q, pos || shuttle.pos, actionType, hit.underhit);
  if (isParry) renderer.triggerShake(0.7, 0.25);
  else if (isPerfect) renderer.triggerShake(0.85, 0.3);
  if (isParry) ui.announce?.('极限弹反!', 'parry');
  else if (isPerfect) ui.announce?.('完美重杀!', 'perfect');

  // 共用正常飞行的固定步长、触网和落地判定。仅在绘制时消除位置修正造成的跳变。
  const halfRtt = Math.min(0.08, Math.max(0, (netClient.getPingMs?.() || 0) / 2000));
  accumulator = 0;
  advanceShuttle(halfRtt, performance.now());
  const origin = hit.isServe || before === 0 ? (pos || previous) : previous;
  shuttleCorrection = shuttle.inFlight ? {
    x: origin.x - shuttle.pos.x, y: origin.y - shuttle.pos.y, z: origin.z - shuttle.pos.z, age: 0
  } : null;
}

function startMatch({ mode: newMode, difficulty: diff = 'club', farName: rival = '对手', resetScore = true, round = null, challenge = null, info = {} } = {}) {
  stopReplay(false);
  resetReplayHistory();
  clearServeTimer();
  clearTimeout(emoteReplyTimer);
  cancelTutorial();
  lastFastMove = null;
  previousFootwork = null;
  lastSqueakMs = -Infinity;
  joiningInvite = false;
  danmaku.clear();
  lastCrowdMs = -Infinity;
  easterEggState = createEasterEggState();
  vfx?.setTrailStyle('normal');
  mode = newMode;
  if (!isNetworkMatch()) ui.setChatHistory([]);
  resetInterpolation();
  reconnecting = peerReconnecting = false;
  ui.setReconnectBanner?.('');
  ui.setRematchHint?.('');
  if (mode !== 'spectator') updateSpectators(mode === 'online' ? spectatorCount : 0);
  tournamentRound = round;
  daily = challenge;
  resultRecorded = false;
  trainingStreak = bestTrainingStreak = 0;
  trainingDeadline = mode === 'training' ? performance.now() + 60000 : 0;
  if (!isNetworkMatch()) roomId = '';
  difficulty = normalizeDifficulty(diff);
  farName = rival;
  const format = isNetworkMatch() ? info.matchFormat : mode === 'single' ? matchFormat : 'singles';
  const base = resetScore ? createMatchState({ matchFormat: format, gameSpeed: getActiveGameSpeed() }) : matchState;
  matchState = base;
  matchState.gameSpeed = getActiveGameSpeed();
  nearPlayer = createPlayerState('near');
  farPlayer = createPlayerState('far');
  shuttle = createShuttleState();
  roster = info.players || [];
  nearPartner = farPartner = null;
  renderer.setMatchFormat?.(matchState.matchFormat);
  if (matchState.matchFormat === 'doubles') {
    const flipped = myRole === 'p2' || myRole === 'p4';
    const back = myRole === 'p3' || myRole === 'p4';
    const seats = flipped ? ['p2', 'p4', 'p1', 'p3'] : ['p1', 'p3', 'p2', 'p4'];
    nearPartner = createPlayerState('near');
    farPartner = createPlayerState('far');
    const players = back ? [nearPartner, nearPlayer, farPlayer, farPartner] : [nearPlayer, nearPartner, farPlayer, farPartner];
    players.forEach((player, i) => {
      player.seat = seats[i];
      player.slot = player.side + (i % 2 ? '_2' : '_1');
    });
    if (!isNetworkMatch()) farName = '李宗伟 / 张力';
  }
  if (mode === 'training') matchState.server = 'far';
  prepareServeState();
  applyLoadout();
  if (!nearPartner) renderer.setPlayerColors('far', { characterId: '', handedness: 'right', primaryColor: round?.opponentColor ?? 0xe11d48, accentColor: 0xf8fafc });
  landing = null;
  hitWindow = evaluateHitWindow(nearPlayer, shuttle, matchState, true);
  matchStats = freshStats();
  slowMoStart = -Infinity;
  holdFrameUntil = 0;
  captureImpact = false;
  singleTimeMs = performance.now();
  lastHitstopMs = 0;
  setupControllers();

  const teams = [[nearPlayer, nearPartner], [farPlayer, farPartner]].map(team =>
    team.filter(p => p?.characterId).map(p => getCharacterById(p.characterId)));
  setPresence('playing');
  ui.showMatch({ spectator: mode === 'spectator', teams, nearName: mode === 'spectator' ? spectatorNearName : nickname,
    farName, isOnline: isNetworkMatch() });
  checkDuel();
  syncTactics();
  syncGameSpeedUI();
  ui.updateShuttleDurability?.(shuttle.durability, shuttle.frayed);
  if (isNetworkMatch()) updatePing(netClient.getPingMs?.());
  if (mode === 'spectator') ui.updateBars?.(nearPlayer.stamina, nearPlayer.energy, '', farPlayer.stamina);
  ui.updateHUD({ score: matchState.score, server: matchState.server, rallyCount: 0 });
  syncBroadcastHud();
  controls.setVisible(canPlay());
  audio.unlock();
  audio.startBgm?.();
  audio.playWhistle();
  if (mode === 'single' && !settings.tutorialSeen) startTutorial();
}

function startSinglePlayer(diffId) {
  startMatch({ mode: 'single', difficulty: diffId || ui.getDifficulty(), farName: 'AI 对手', resetScore: true });
  const label = AI_PRESETS[difficulty] ? AI_PRESETS[difficulty].name : 'AI';
  ui.announce(`${label} 开战`, 'serve');
  return getState();
}

function startTournamentRound(round) {
  startMatch({ mode: 'tournament', difficulty: round.difficulty, farName: round.opponentName, round });
  ui.announce(`锦标赛 · ${round.name}`, 'serve');
  return getState();
}

function startTournament() {
  return startTournamentRound(TOURNAMENT_ROUNDS[0]);
}

function nextTournamentRound() {
  if (mode !== 'tournament' || !resultRecorded || matchState.winner !== 'near') return;
  const next = TOURNAMENT_ROUNDS[tournamentRound.index + 1];
  if (next) return startTournamentRound(next);
}

function startTraining() {
  startMatch({ mode: 'training', difficulty: 'provincial', farName: '接杀教练' });
  ui.announce('接杀特训 · 60 秒', 'serve');
  return getState();
}

function startDailyChallenge() {
  startMatch({ mode: 'daily', difficulty: 'provincial', farName: '每日挑战者', challenge: getDailySeed() });
  ui.announce(`每日挑战 · ${daily.dateKey}`, 'serve');
  return getState();
}

function modeBadge(now) {
  if (mode === 'spectator' && !ui.setSpectatorMode) return `观战 · ${spectatorCount} 人`;
  if (mode === 'tournament') return `锦标赛·${tournamentRound.name}`;
  if (mode === 'daily') return `每日挑战 · ${daily.dateKey}`;
  if (mode === 'training') {
    const seconds = Math.max(0, Math.ceil((trainingDeadline - now) / 1000));
    return `接杀特训 ${seconds}s · ${trainingStreak} 连击`;
  }
  return '';
}

function finishMatch() {
  if (resultRecorded) return;
  resultRecorded = true;
  clearServeTimer();
  clearTimeout(emoteReplyTimer);
  cancelTutorial();
  controls.setVisible(false);
  if (mode === 'spectator') {
    const winner = matchState.winner === 'near' ? spectatorNearName : farName;
    ui.announce?.(`${winner} 获胜`, 'point', 2500);
    return;
  }
  const won = matchState.winner === 'near';
  const tournamentWon = won && tournamentRound?.index === TOURNAMENT_ROUNDS.length - 1;
  const showNextRound = mode === 'tournament' && won && !tournamentWon;
  const summary = getMatchStats();
  if (auth.getState().loggedIn) {
    void auth.reportMatchStats({
      won, isDoubles: matchState.matchFormat === 'doubles', maxSmashKmh: matchStats.maxSpeedKmh
    }).then(() => ui.updateAuthState?.(auth.getState()));
  }
  const eggSummary = getEasterEggSummary(easterEggState);
  profile = recordMatchResult({
    easterEggs: eggSummary,
    mode, won, perfects: summary.nearPerfects, parries: summary.nearParries,
    longestRally: summary.longestRally, tournamentWon,
    trainingStreak: bestTrainingStreak, dailyDateKey: daily?.dateKey
  });
  renderProfile();
  if (won) audio.playCheer();
  let extraText = `${getRankForPoints(profile.rankPoints).name} · ${profile.rankPoints} 分`;
  if (tournamentWon) extraText = `🏆 锦标赛冠军 · ${extraText}`;
  else if (showNextRound) extraText = `${tournamentRound.name} 胜利 · ${extraText}`;
  else if (mode === 'daily') extraText = `${modeBadge()} ${won ? '已通关' : '未通关'} · ${extraText}`;
  else if (mode === 'training') extraText = `接杀特训 · 最高连击 ${bestTrainingStreak} · 生涯最佳 ${profile.bestTrainingStreak}`;
  const { avgSpeedKmh, maxSpeedKmh, rallyHistory } = summary;
  const showResult = () => (ui.showMatchOver ?? ui.showResult)({
    easterEggs: eggSummary, won, score: matchState.score, isDoubles: summary.isDoubles, stats: summary, extraText, showNextRound,
    avgSpeedKmh, maxSpeedKmh, rallyHistory
  });
  if (replayCtrl.isActive()) afterReplay = showResult;
  else showResult();
}

function createOnlineRoom(peer = null) {
  withNet(() => {
    inviteTarget = peer;
    safeCall(() => netClient.createRoom(roomOptions()));
  }, { mode: 'room', status: '正在创建好友房…' });
}

function acceptInvite(pending) {
  ui.setInviteStatus('');
  if (!auth.getState().loggedIn) {
    ui.openAuthModal({
      hint: '登录或注册后自动进入房间 ' + pending.roomId,
      onSuccess: () => acceptInvite(pending)
    });
    return;
  }
  requestGameFullscreen();
  joiningInvite = true;
  if (pending.type === 'spectate') spectateRoom(pending.roomId);
  else joinOnlineRoom(pending.roomId);
}

function joinOnlineRoom(code) {
  const clean = ui.normalizeRoom(code);
  if (!clean) { ui.announce('请输入房间号', 'warn'); return; }
  withNet(() => {
    safeCall(() => netClient.joinRoom(clean, roomOptions()));
  }, { mode: 'room', status: `正在加入房间 ${clean}…` });
}

function spectateRoom(code) {
  const clean = ui.normalizeRoom(code);
  if (!clean) return ui.announce?.('请输入房间号', 'warn');
  withNet(() => netClient.spectateRoom(clean, nickname),
    { mode: 'room', status: `正在进入房间 ${clean} 观战…` });
}

async function copySpectateLink() {
  if (!roomId) return ui.announce?.('请先进入房间', 'warn');
  const url = buildSpectateUrl(roomId);
  try {
    await navigator.clipboard.writeText(url);
    ui.announce?.('观战链接已复制', 'serve');
  } catch {
    window.prompt?.('请复制观战链接', url);
  }
}

function startQuickMatch() {
  withNet(() => {
    safeCall(() => netClient.quickMatch(roomOptions()));
  }, { mode: 'match', status: '寻找在线选手，8 秒未匹配将自动匹配 AI…' });
}

function cancelWaiting() {
  netClient?.cancelMatch();
  backHome();
}

function backHome() {
  inviteTarget = null;
  setPresence('lobby');
  joiningInvite = false;
  danmaku.clear();
  vfx?.setTrailStyle('normal');
  stopReplay(false);
  resetReplayHistory();
  clearServeTimer();
  clearTimeout(emoteReplyTimer);
  cancelTutorial();
  audio.stopBgm?.();
  if (netClient) safeCall(() => netClient.leaveRoom());
  if (reconnecting) netConnected = false;
  reconnecting = peerReconnecting = false;
  roomId = spectatorNearName = '';
  myRole = 'p1';
  resetInterpolation();
  mode = 'idle';
  roomGameSpeed = normalizeGameSpeed(settings.gameSpeed);
  updateSpectators(0);
  ui.setReconnectBanner?.('');
  ui.setRematchHint?.('');
  aiController = tournamentRound = daily = null;
  bots = [];
  roster = [];
  nearPartner = farPartner = null;
  renderer.setMatchFormat?.('singles');
  slowMoStart = -Infinity;
  controls.setVisible(false);
  ui.showHome();
  syncGameSpeedUI();
  syncBroadcastHud();
}

function rematch() {
  if (mode === 'spectator') return;
  if (mode === 'tournament') return startTournament();
  if (mode === 'training') return startTraining();
  if (mode === 'daily') return startDailyChallenge();
  if (mode === 'online') {
    const sent = netConnected && netClient?.requestRematch();
    ui.setRematchHint?.(sent ? '已准备，等待对手再来一局…' : '连接已断开，请重新加入房间');
    return;
  }
  startSinglePlayer(difficulty);
}

function playerHitFeedback(hit) {
  const label = { net: '搓网', feint: '假动作', clear: '高远', drive: '平抽', drop: '劈吊', smash: '重杀' }[hit.shotType];
  const hand = hit.strokeHand === 'backhand' ? '反手' : '正手';
  if (!hit.isFrameShot && hit.positioningGrade !== 'poor') {
    if (hit.timingGrade === 'sweetspot') ui.showHitFeedback?.(hit.positioningGrade === 'good' ? '到位甜区!' : '完美甜区!', 'perfect');
    else {
      const timing = { early: '偏早', late: '偏晚' }[hit.timingGrade] ?? hit.timingLabel;
      ui.showHitFeedback?.(label ? `${hand}${label}! · ${timing}` : timing, hit.quality);
    }
  }
  const quality = effectQuality(hit.shotType, hit.quality);
  controls.triggerHaptic?.(quality === 'perfect' ? 'perfect'
    : quality === 'parry' ? 'parry' : hit.shotType === 'smash' ? 'smash' : 'light');
}

// 玩家击球 / 发球
function doServe(shotType) {
  if (replayCtrl.isActive() || !canPlay() || matchState.phase !== 'serve') return null;
  audio.unlock();
  if (nearPlayer.role === 'back' && matchState.server === 'near') {
    ui.announce('等待队友发球', 'serve', 800);
    return null;
  }
  if (matchState.server !== 'near') {
    ui.announce('等待对手发球', 'warn', 800);
    return null;
  }
  clearServeTimer();
  const beforeRally = matchState.rallyCount;
  const feintServe = shotType === 'feint';
  const type = feintServe ? (Math.random() < 0.5 ? 'short' : 'flick')
    : { clear: 'high', net: 'short', drop: 'short', drive: 'flick', smash: 'flick' }[shotType] ?? serveType;
  const res = executeHit(shuttle, nearPlayer, 'serve', nearPartner ? -Math.sign(nearPlayer.x) * 0.43 : 0, performance.now(), matchState, { ...realism, serveType: type, feintServe });
  if (!res || res.ok === false) return res || null;
  matchState.phase = 'rally';
  if (matchState.rallyCount === beforeRally) matchState.rallyCount = 1;
  showHit(nearPlayer, 'serve', res.quality ?? 0.6, res.pos || shuttle.pos, res.actionType);
  playerHitFeedback(res);
  ui.announce(feintServe ? '假动作发球' : { high: '高远发球', short: '网前短球', flick: '偷后场平高' }[type], 'serve', 780);
  if (mode === 'online' && netClient) safeCall(() => sendShot(nearPlayer, { ...res, serveType: type, feintServe }, res.actionType));
  return res;
}

function attemptPlayerShot(shotType, aimX, options = {}) {
  if (replayCtrl.isActive() || !canPlay() || matchState.phase === 'match_over') return null;
  audio.unlock();
  if (matchState.phase === 'serve') {
    return doServe(shotType);
  }
  if (matchState.phase !== 'rally') return null;

  const spec = nearPlayer.burstSpec;
  const effectiveShot = shotType || 'drive';
  if (!SHOT_TYPES.includes(effectiveShot) || effectiveShot === 'serve') return null;
  const burst = canTriggerBurst(nearPlayer) && spec?.shotType === effectiveShot && options.burst !== false;
  const beforeStats = { ...matchState.stats };
  const beforeRally = matchState.rallyCount;
  if (aimX == null && (effectiveShot === 'feint' || effectiveShot === 'net')) {
    const axis = controls.getMoveVector().x;
    aimX = Math.abs(axis) > 0.15 ? axis : effectiveShot === 'feint' ? -Math.sign(shuttle.pos.x || 1) * 0.8 : 0;
  }
  const res = attemptSwing(shuttle, nearPlayer, effectiveShot, aimX, performance.now(), matchState,
    { ...realism, burst, strictTiming: true });
  if (res.reason === 'cooldown') return res;
  controls.setSwingCooldown(1);
  if (res.swung && res.whiff) {
    const hand = detectStrokeHand(nearPlayer, shuttle.pos);
    renderer.triggerSwing('near', effectiveShot, hand, 0.5, 'whiff');
    audio.playSwingWhoosh(false);
    ui.showHitFeedback?.('挥空!', 'late');
    const score = computePositioningScore(nearPlayer, shuttle, evaluateHitWindow(nearPlayer, shuttle, matchState, true));
    recordPosition(nearPlayer, score);
    matchStats.misses++;
    matchStats.missTotal += score;
    return res;
  }
  if (!res.hit) return res;
  controls.setBurstState(canTriggerBurst(nearPlayer), spec);

  shuttleCorrection = null;
  if (mode === 'training') {
    trainingStreak++;
    bestTrainingStreak = Math.max(bestTrainingStreak, trainingStreak);
  }
  const q = res.quality ?? 0.5;
  const effect = res.burst ? 'burst' : res.underhit ? 'late' : effectQuality(res.shotType || effectiveShot, q);
  const isParry = effect === 'parry';
  const isPerfect = effect === 'perfect';

  if (matchState.rallyCount === beforeRally) matchState.rallyCount += 1;
  matchStats.longestRally = Math.max(matchStats.longestRally, matchState.rallyCount);

  if (effectiveShot === 'smash' && matchState.stats.nearSmashes === beforeStats.nearSmashes) {
    matchState.stats.nearSmashes += 1;
    matchStats.smashes += 1;
  }
  if (isPerfect && matchState.stats.nearPerfects === beforeStats.nearPerfects) {
    matchState.stats.nearPerfects += 1;
    matchStats.perfects += 1;
  }
  if (isParry && matchState.stats.nearParries === beforeStats.nearParries) {
    matchState.stats.nearParries += 1;
    matchStats.parries += 1;
  }
  matchState.stats.longestRally = Math.max(matchState.stats.longestRally || 0, matchState.rallyCount);

  lastHitstopMs = isParry ? 90 : isPerfect ? 75 : 0;
  const actualShot = res.shotType || effectiveShot;
  const actionType = showHit(nearPlayer, actualShot, q, res.pos || shuttle.pos,
    res.burst ? 'burst' : res.actionType, res.underhit);
  if (res.underhit) {
    ui.showHitFeedback?.(`时机偏${res.timingTag === 'early' ? '早' : '晚'} · 没打到位`, 'late');
  } else if (!res.burst && (actionType === 'normal' || actionType === 'jump_smash' || res.timingGrade === 'sweetspot')) {
    playerHitFeedback(res);
  }
  if (isParry) renderer.triggerShake(0.72, 0.24);
  else if (isPerfect) renderer.triggerShake(0.95, 0.3);
  else if (!res.burst && effectiveShot === 'smash') renderer.triggerShake(0.35, 0.15);

  if (isParry) ui.announce('极限弹反!', 'parry');
  else if (isPerfect) ui.announce('完美重杀!', 'perfect');

  if (mode === 'online' && netClient) {
    sendShot(nearPlayer, res, actionType, isPerfect, isParry);
  }
  return res;
}

function sendShot(player, res, actionType, isPerfect, isParry) {
  const actualShot = res.shotType;
  const kind = actionType === 'normal' ? actualShot : actionType;
  const wireShot = res.burst && SHOT_TYPES.includes(actualShot) ? actualShot : kind === 'dive_save' ? 'clear'
    : ['burst', 'net_kill', 'jump_smash'].includes(kind) ? 'smash'
    : SHOT_TYPES.includes(actualShot) ? actualShot : 'drive';
  const release = shuttle.releaseVelocity;
  netClient.sendHit({ ...res, durability: shuttle.durability, actionType, shotType: wireShot, isPerfect, isParry,
    burstCharacterId: res.burst ? player.characterId : undefined,
    aiPartner: player === nearPartner, footworkState: player.footworkState,
    jumpHeightScale: player.jumpHeightScale, netSpin: shuttle.netSpin, feintDeception: shuttle.feintDeception,
    delayedRelease: !!release, vel: release ? { vx: release.x, vy: release.y, vz: release.z } : res.vel });
}

const controls = createControls({
  canvas,
  settings,
  onSkipReplay: stopReplay,
  isReplaying: () => replayCtrl.isActive(),
  onCameraCycle: cycleCameraMode,
  onCameraSelect: setCameraMode,
  onShot: (shotType, options) => attemptPlayerShot(shotType, undefined, options),
  onServe: doServe
});

function setCameraMode(mode) {
  const nextMode = CAMERA_MODES.includes(mode) ? mode : 'behind';
  renderer.setCameraMode?.(nextMode);
  settings = saveSettings({ cameraMode: nextMode });
  ui.updateCameraMode?.(nextMode);
  return nextMode;
}

function cycleCameraMode() {
  const index = CAMERA_MODES.indexOf(settings.cameraMode);
  return setCameraMode(CAMERA_MODES[(index + 1) % CAMERA_MODES.length]);
}

function setTheme(themeId) {
  const nextTheme = COURT_THEMES.includes(themeId) ? themeId : 'open';
  const applied = renderer.setTheme?.(nextTheme) || nextTheme;
  settings = saveSettings({ courtTheme: applied });
  ui.applySettingsUI?.(settings);
  if (!replayCtrl.isActive()) {
    renderer.render({
      nearPlayer,
      farPlayer, nearPartner, farPartner,
      shuttle: renderedShuttle(0),
      landing,
      hitWindow: mode === 'spectator' ? null : hitWindow,
      matchState,
      dt: 0
    });
  }
  return applied;
}

function showSpeedRadarDemo(speedKmh = 342, shotType = 'smash') {
  const speed = Number.isFinite(Number(speedKmh)) ? Math.max(0, Math.round(Number(speedKmh))) : 342;
  const shot = typeof shotType === 'string' && shotType.trim() ? shotType.trim() : 'smash';
  const quality = (shot === 'blade_burst' || shot === 'burst')
    ? 'burst'
    : shot === 'parry'
      ? 'parry'
      : (shot === 'smash' || shot === 'net_kill')
        ? 'perfect'
        : 'good';
  ui.showSpeedRadar?.(speed, shot, quality);
  return { speedKmh: speed, shotType: shot, quality };
}

function applySettings(previous) {
  if (previous?.danmakuEnabled !== settings.danmakuEnabled) {
    danmaku.setEnabled(settings.danmakuEnabled);
    ui.setDanmakuEnabled(settings.danmakuEnabled);
  }
  controls.applySettings?.(settings);
  ui.applySettingsUI?.(settings);
  if (!previous || previous.cameraMode !== settings.cameraMode) {
    renderer.setCameraMode?.(settings.cameraMode);
    ui.updateCameraMode?.(settings.cameraMode);
  }
  if (!previous || previous.courtTheme !== settings.courtTheme) {
    renderer.setTheme?.(settings.courtTheme || 'open');
  }
  if (!previous || previous.bgmEnabled !== settings.bgmEnabled) {
    audio.setBgmEnabled?.(settings.bgmEnabled !== false);
    ui.setBgmEnabled?.(settings.bgmEnabled !== false);
  }
  syncGameSpeedUI();
}

function updateSettings(patch) {
  const previous = settings;
  settings = saveSettings(patch);
  applySettings(previous);
  return { ...settings };
}

applySettings();
renderProfile();
applyLoadout();

function scheduleNextServe() {
  clearServeTimer();
  if (reconnecting || peerReconnecting) return;
  const prepareServe = () => {
    serveTimer = null;
    if (mode === 'idle' || matchState.phase === 'match_over') return;
    const changed = resetRally();
    if (changed) {
      if (isMatchPoint()) audio.playMatchPointHeartbeat?.();
      return;
    }
    audio.playWhistle();
    if (isMatchPoint()) {
      audio.playMatchPointHeartbeat?.();
      ui.announce('赛点', 'warn', 1000);
    } else if (mode === 'spectator') {
      ui.announce?.(`${matchState.server === 'near' ? spectatorNearName : farName} 发球`, 'serve', 900);
    } else if (matchState.server === 'near') ui.announce('点场地发球或按打法键', 'serve', 900);
    else ui.announce('对手准备发球', 'serve', 900);
  };
  // 单机用回放替代局间等待。联机照常换发，即使对手已提前跳过。
  if (!isNetworkMatch() && replayCtrl.isActive()) afterReplay = prepareServe;
  else serveTimer = setTimeout(prepareServe, 1250);
}

function showOut(pos) {
  matchStats.outs++;
  renderer.showOutMarker?.(pos);
  audio.playOutCall?.();
  ui.announce('OUT!', 'warn', 950);
}

function handleLanded(result) {
  const q = effectQuality(shuttle.shotType, shuttle.quality);
  if (result.landed && (shuttle.shotType === 'smash' || q === 'perfect' || q === 'parry' || q === 'burst')) {
    renderer.triggerSmashImpact?.(result.landPos, q);
  }
  if (mode === 'spectator' || matchState.phase === 'point_over' || matchState.phase === 'match_over') return;
  if (mode === 'training') {
    matchStats.rallyHistory.push(matchState.rallyCount);
    if (shuttle.lastHitter === 'far') trainingStreak = 0;
    matchState.server = 'far';
    resetRally();
    return;
  }
  const wasMatchPoint = isMatchPoint();
  const point = resolvePoint(matchState, result, shuttle);
  if (!point) return;
  recordPoint(point.scorer, wasMatchPoint);
  matchState.stats.longestRally = Math.max(matchState.stats.longestRally || 0, matchState.rallyCount);
  matchStats.longestRally = Math.max(matchStats.longestRally, matchState.rallyCount);
  matchState.phase = point.matchOver ? 'match_over' : 'point_over';
  syncBroadcastHud();

  const mine = point.scorer === 'near';
  if (point.reason === 'out') {
    showOut(result.landPos ?? shuttle.pos);
  } else {
    audio.playWhistle();
  }
  audio.playScore(mine);
  if (point.reason !== 'out') ui.announce(mine ? '得分!' : '失分', mine ? 'point' : 'warn', 950);

  if (mode === 'online' && netClient) {
    safeCall(() => netClient.sendPointClaim({
      scorer: point.scorer,
      reason: point.reason,
      landingResult: {
        hitNet: !!result.hitNet,
        landPos: result.landPos ? { ...result.landPos } : null
      }
    }));
    scheduleNextServe();
  } else if (point.matchOver) {
    finishMatch();
  } else {
    scheduleNextServe();
  }
}

function checkDirectionChange(now) {
  const { vx, vz, footworkState } = nearPlayer;
  const started = previousFootwork !== footworkState && (footworkState === 'lunge' || footworkState === 'split');
  previousFootwork = footworkState;
  const speed = Math.hypot(vx, vz);
  // 允许摇杆短暂经过中心，只在速度方向反转超过 120° 时触发。
  const reversed = lastFastMove && now - lastFastMove.time <= 150 && speed > 1
    && vx * lastFastMove.vx + vz * lastFastMove.vz < -0.5 * speed * lastFastMove.speed;
  if (now - lastSqueakMs >= 280 && (started || reversed)) {
    audio.playShoeSqueak?.(0.75);
    lastSqueakMs = now;
  }
  if (speed >= 3) lastFastMove = { vx, vz, speed, time: now };
}

function stepSimulation(dt, now) {
  if (isNetworkMatch()) {
    const alpha = 1 - Math.exp(-16 * dt);
    for (const player of [farPlayer, farPartner, nearPartner, mode === 'spectator' && nearPlayer]) {
      if (!player || bots.some(bot => bot.player === player)) continue;
      const { vx, vz } = player;
      updatePlayerMovement(player, 0, 0, dt);
      Object.assign(player, { vx, vz });
      smoothPlayer(player, alpha);
    }
    if (mode === 'spectator') {
      advanceShuttle(dt, now);
      return;
    }
  }
  const move = controls.getMoveVector();
  let { x: moveX, z: moveZ } = move;
  if (settings.softAssist && matchState.phase === 'rally') {
    ({ moveX, moveZ } = applySoftMoveAssist(nearPlayer, move.x, move.z, shuttle, landing, { gameSpeed: getActiveGameSpeed() }));
  }
  if (nearPlayer.staggerTimer > 0) {
    moveX *= 0.25;
    moveZ *= 0.25;
  }
  updatePlayerStamina(nearPlayer, moveX, moveZ, dt);
  updatePlayerMovement(nearPlayer, moveX, moveZ, dt, 1.05);
  checkDirectionChange(performance.now());
  if (tutorial) updateTutorial();

  for (const { player, teammate, controller } of bots) {
    const opponent = lastStriker?.side !== player.side && lastStriker
      ? lastStriker : player.side === 'near' ? farPlayer : nearPlayer;
    const cmd = controller.update(dt, player, opponent, shuttle, matchState, now, teammate);
    const { moveX = 0, moveZ = 0 } = cmd || {};
    updatePlayerStamina(player, moveX, moveZ, dt);
    updatePlayerMovement(player, moveX, moveZ, dt);
    if (!cmd?.wantHit || missedPlayers.has(player)) continue;
    const hw = evaluateHitWindow(player, shuttle, matchState);
    if (!hw.canHit) continue;
    const res = executeHit(shuttle, player, cmd.shotType || hw.recommendedShot || 'drive', cmd.aimX, now, matchState,
      { ...realism, aiPressure: cmd.aiPressure, aiOpponent: player.side === 'far', serveType: player.side === 'near' ? serveType : 'short' });
    if (res?.missedByPosition) showMiss(player, res);
    if (!res?.ok) continue;
    matchStats.longestRally = Math.max(matchStats.longestRally, matchState.rallyCount);
    matchState.stats.longestRally = Math.max(matchState.stats.longestRally || 0, matchState.rallyCount);
    showHit(player, res.shotType, res.quality, res.pos, res.burst ? 'burst' : res.actionType);
    if (res.isServe) ui.announce(player === nearPartner ? '队友发球' : '对手发球', 'serve', 800);
    if (mode === 'online') sendShot(player, res, res.actionType);
  }

  // 由网络层统一按 50ms 节流，避免帧时钟与发送时钟叠加丢帧。
  if (mode === 'online') {
    const { x, z, vx, vz } = nearPlayer;
    const partner = nearPartner && !occupied(nearPartner) ? {
      partnerX: nearPartner.x, partnerZ: nearPartner.z, partnerVx: nearPartner.vx,
      partnerVz: nearPartner.vz, partnerStamina: nearPartner.stamina, partnerStagger: nearPartner.staggerTimer
    } : null;
    const misses = nearPartner && matchStats.misses ? { misses: matchStats.misses, missTotal: matchStats.missTotal } : {};
    netClient.sendPos({ x, z, vx, vz, ...misses, stamina: nearPlayer.stamina, staggerTimer: nearPlayer.staggerTimer, ...partner });
  }

  advanceShuttle(dt, now);
}

function advanceShuttle(dt, now) {
  if (shuttle.inFlight) {
    const rate = getFlightRate(getActiveGameSpeed());
    accumulator += dt * rate;
    let substeps = 0;
    while (accumulator >= PHYSICS.DT && substeps < 16) {
      accumulator -= PHYSICS.DT;
      substeps++;
      // 在子步开始时采样，避免和同一时刻的击球帧重复。
      if (replayAccumulator >= 1 / REPLAY_FPS) pushReplayFrame();
      const step = stepShuttle(shuttle, PHYSICS.DT);
      if (!step) break;
      const realDt = PHYSICS.DT / rate;
      replayTime += realDt;
      replayAccumulator += realDt;
      netVib *= Math.exp(-3.85 * realDt);
      if ((step.hitNet || step.netClip) && now - lastNetSound > 180) {
        lastNetSound = now;
        netVib = 0.7;
        if (step.netClip) {
          renderer.spawnNetCordVFX?.(shuttle.pos);
          audio.playNetCord?.();
        } else {
          renderer.triggerNetShake(0.7);
          audio.playNet();
        }
      }
      if (step.landed) {
        pushReplayFrame();
        handleLanded(step);
        accumulator = 0;
        break;
      }
    }
  } else {
    accumulator = 0;
  }
}

function renderedShuttle(dt) {
  const quality = effectQuality(shuttle.shotType, shuttle.quality);
  if (!shuttle.inFlight) shuttleCorrection = null;
  if (!shuttleCorrection) return quality === shuttle.quality ? shuttle : { ...shuttle, quality };
  const correction = shuttleCorrection;
  correction.age += dt;
  const weight = Math.max(0, 1 - correction.age / 0.08) ** 2;
  if (!weight) shuttleCorrection = null;
  return { ...shuttle, quality, pos: {
    x: shuttle.pos.x + weight * correction.x,
    y: shuttle.pos.y + weight * correction.y,
    z: shuttle.pos.z + weight * correction.z
  } };
}

function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = (now - lastFrameTime) / 1000;
  lastFrameTime = now;
  const dt = clamp(rawDt || 0, 0, 0.05);

  // 真实时间保持 240ms，再用 120ms 平滑恢复；联机始终走原时钟。
  const recovery = clamp((now - slowMoStart - 240) / 120, 0, 1);
  const timeScale = 0.35 + 0.65 * recovery * recovery * (3 - 2 * recovery);
  const simDt = aiController ? dt * timeScale : dt;
  renderer.setSlowMoFactor?.(timeScale);
  if (mode === 'training' && !resultRecorded && now >= trainingDeadline) {
    matchState.phase = 'match_over';
    matchState.winner = bestTrainingStreak > 0 ? 'near' : 'far';
    matchState.score.near = bestTrainingStreak;
    shuttle.inFlight = false;
    syncBroadcastHud();
    audio.playWhistle();
    finishMatch();
  }
  if (mode !== 'idle' && !resultRecorded && !reconnecting && !peerReconnecting
      && (!replayCtrl.isActive() || isNetworkMatch())) {
    if (aiController) singleTimeMs += simDt * 1000;
    stepSimulation(simDt, aiController ? singleTimeMs : now);
  }

  if (mode !== 'idle') {
    hitWindow = evaluateHitWindow(nearPlayer, shuttle, matchState, true);
    landing = shuttle.inFlight ? predictLandingPoint(shuttle) : null;
    if (landing?.z > 0 && shuttle.lastHitter === 'far' && shuttle.vel.z > 0) {
      const target = hitWindow.canHit ? shuttle : { pos: landing };
      hitWindow.positioningGrade = positioningGrade(computePositioningScore(nearPlayer, target, hitWindow));
    }
    const { energy, stamina } = nearPlayer;
    controls.setBurstState(canTriggerBurst(nearPlayer), nearPlayer.burstSpec);
    controls.setSwingCooldown(clamp(nearPlayer.swingCooldown / 0.38, 0, 1));
    controls.setFeintCooldown?.(nearPlayer.feintCooldown / 3.2);
    if (lowStamina !== (stamina < 0.25)) {
      lowStamina = stamina < 0.25;
      ui.setLowStamina?.(lowStamina);
      if (lowStamina && canPlay()) ui.announce?.('体力不足，放慢脚步恢复', 'warn', 1200);
    }
    const badge = [modeBadge(now), nearPartner && '双打', lowStamina && '体力不足'].filter(Boolean).join(' · ');
    ui.updateBars?.(stamina, energy, badge, farPlayer.stamina);
    if (canPlay()) controls.updateHitWindowUI(hitWindow, matchState.phase, matchState.server === 'near' && nearPlayer.role !== 'back', { energy, stamina });
    if (now - hudThrottle >= 100) {
      hudThrottle = now;
      ui.updateHUD({
        score: matchState.score,
        server: matchState.server,
        rallyCount: matchState.rallyCount
      });
    }
  }

  if (replayCtrl.isActive() && renderReplay(now)) return;

  // 先绘制击球帧，再定格画面，不阻塞输入、联机物理和 HUD 刷新。
  if (captureImpact) {
    captureImpact = false;
    holdFrameUntil = now + lastHitstopMs;
  } else if (now < holdFrameUntil) return;
  renderer.render({
    nearPlayer,
    farPlayer, nearPartner, farPartner,
    shuttle: renderedShuttle(dt),
    landing,
    hitWindow: mode === 'spectator' ? null : hitWindow,
    matchState,
    dt
  });
}

function resize() {
  updateViewportState();
  safeCall(() => renderer.resize(canvas?.clientWidth || window.innerWidth, canvas?.clientHeight || window.innerHeight));
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
window.visualViewport?.addEventListener('resize', resize);
window.matchMedia?.('(pointer: coarse)')?.addEventListener?.('change', updateViewportState);
window.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' && !touchDetected) {
    touchDetected = true;
    updateViewportState();
  }
}, { passive: true });
window.addEventListener('touchstart', () => {
  if (!touchDetected) {
    touchDetected = true;
    updateViewportState();
  }
}, { passive: true, once: true });
for (const ev of ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange']) {
  document.addEventListener(ev, syncFullscreenState);
}
resize();
syncFullscreenState();

function getState() {
  return {
    mode,
    isFullscreen: isGameFullscreen(),
    isTouch: Boolean(document.body?.classList?.contains('is-touch')),
    cameraMode: renderer.getCameraMode?.() || settings.cameraMode || 'behind',
    courtTheme: renderer.getTheme?.() || settings.courtTheme || 'open',
    gameSpeed: getActiveGameSpeed(),
    localGameSpeed: normalizeGameSpeed(settings.gameSpeed),
    tournamentRound: tournamentRound?.index ?? null,
    trainingStreak,
    bestTrainingStreak,
    dailyDateKey: daily?.dateKey ?? null,
    difficulty,
    nickname,
    farName,
    roomId,
    role: myRole,
    connected: netConnected,
    pingMs,
    reconnecting,
    peerReconnecting,
    spectatorCount,
    phase: matchState.phase,
    server: matchState.server,
    winner: matchState.winner,
    winScore: matchState.winScore,
    maxScore: matchState.maxScore,
    score: { near: matchState.score.near, far: matchState.score.far },
    rallyCount: matchState.rallyCount,
    serveType, doublesTactic,
    matchStats: {
      ...matchStats,
      ...matchState.stats,
      rallyHistory: [...matchStats.rallyHistory],
      speedSamples: [...matchStats.speedSamples]
    },
    stats: getMatchStats(),
    lastShotSpeedKmh: lastWinningHit?.speedKmh ?? 0,
    hitstopMs: lastHitstopMs,
    matchFormat: mode === 'idle' ? matchFormat : matchState.matchFormat,
    nearPartner: nearPartner && { ...nearPartner },
    farPartner: farPartner && { ...farPartner },
    nearPlayer: { ...nearPlayer },
    farPlayer: { ...farPlayer },
    shuttle: {
      pos: { ...shuttle.pos },
      vel: { ...shuttle.vel },
      inFlight: shuttle.inFlight,
      lastHitter: shuttle.lastHitter,
      strokeHand: shuttle.strokeHand, isFeint: shuttle.isFeint,
      shotType: shuttle.shotType,
      quality: shuttle.quality,
      speed: shuttle.speed,
      durability: shuttle.durability, frayed: shuttle.frayed, needsChange: shuttle.needsChange,
      isFrameShot: shuttle.isFrameShot, timingGrade: shuttle.timingGrade,
      touchedNet: shuttle.touchedNet
    },
    landing: landing ? { ...landing } : null,
    hitWindow: hitWindow ? { ...hitWindow } : null
  };
}

function getMatchStats() {
  const { speedSamples, rallyHistory } = matchStats;
  const totalSpeed = speedSamples.reduce((sum, speed) => sum + speed, 0);
  return {
    isDoubles: matchState.matchFormat === 'doubles',
    partnerMaster: nearPartner && getCharacterById(nearPartner.characterId).master,
    partnerName: nearPartner ? occupied(nearPartner)?.name || getCharacterById(nearPartner.characterId).name : '',
    avgSpeedKmh: speedSamples.length ? totalSpeed / speedSamples.length : 0,
    ...matchStats,
    rallyHistory: [...rallyHistory],
    speedSamples: [...speedSamples],
    nearSmashes: matchState.stats.nearSmashes || 0,
    nearPerfects: matchState.stats.nearPerfects || 0,
    nearParries: matchState.stats.nearParries || 0,
    longestRally: Math.max(matchState.stats.longestRally || 0, matchStats.longestRally),
    smashes: matchStats.smashes || matchState.stats.nearSmashes || 0,
    perfects: matchStats.perfects || matchState.stats.nearPerfects || 0,
    parries: matchStats.parries || matchState.stats.nearParries || 0,
    rallyCount: matchState.rallyCount,
    score: { near: matchState.score.near, far: matchState.score.far }
  };
}

window.__game = {
  getState,
  requestGameFullscreen,
  exitGameFullscreen,
  toggleGameFullscreen,
  isGameFullscreen,
  triggerReplayDemo,
  isReplaying: () => replayCtrl.isActive(),
  skipReplay: stopReplay,
  getProfile: () => ({ ...profile }),
  selectLoadout, onSelectMatchFormat, onSelectTeammate, onSelectCharacter,
  startTournament,
  startTraining,
  startDailyChallenge,
  getSettings: () => ({ ...settings }),
  setGameSpeed,
  cycleGameSpeed,
  setCameraMode: (mode) => setCameraMode(mode),
  cycleCameraMode: () => cycleCameraMode(),
  setTheme: (themeId) => setTheme(themeId),
  showSpeedRadarDemo,
  updateSettings,
  startSinglePlayer,
  createOnlineRoom,
  joinOnlineRoom,
  spectateRoom,
  copySpectateLink,
  startQuickMatch,
  triggerShot: (shotType, aimX) => attemptPlayerShot(shotType, aimX),
  forceServe: () => doServe(),
  setPlayerPos: (x, z) => {
    if (mode === 'spectator') return getState();
    nearPlayer.x = clamp(Number(x) || 0, -2.55, 2.55);
    nearPlayer.z = clamp(Number(z) || 0, 0.4, 6.6);
    nearPlayer.vx = 0;
    nearPlayer.vz = 0;
    return getState();
  },
  getMatchStats
};

function maybeShowWelcomeAuth() {
  if (mode !== 'idle' || joiningInvite || getSpectateFromUrl()) return;
  if (auth.getState().loggedIn || hasSeenWelcomeAuth() || ui.isAuthModalOpen?.()) return;
  ui.openAuthModal?.({ welcome: true, mode: 'register' });
}

ui.showHome();
syncGameSpeedUI();
ensureNet().startPresence();
let sessionReady = auth.restoreSession().then(() => {
  sessionReady = null;
  syncAccount();
  maybeShowWelcomeAuth();
});
const urlRoom = getRoomFromUrl();
if (urlRoom) {
  ui.setRoomFromUrl(urlRoom);
  if (getSpectateFromUrl()) acceptInvite({ type: 'spectate', roomId: urlRoom });
}
requestAnimationFrame(frame);
