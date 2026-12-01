import { remotePlayback, type RemotePlayback } from './remote-state';
import {playbackBufferLimits} from './playback-buffer-limits';
import { api, tesPlayFetch } from './api';
import SutroIcon from "./SutroIcon";
import LiveIndicator from "./LiveIndicator";
import { Modal } from "./components";
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LoaderCircle, Radio, ChevronRight, ChevronLeft, Captions, Gauge, Languages, SkipBack, SkipForward, ArrowLeft, RotateCcw, RotateCw, ListVideo, Maximize2, Minimize2, X, FastForward } from 'lucide-react';
import { createTesPlayerEngine, probeMediaCapabilities, parseSubtitles, activeCuesAt, loadSubtitleResource } from '@canvas-stream-player/player';
import { DEFAULT_PLAYER_POLICY } from '@canvas-stream-player/contracts';
import type { PlayerEngine, PlayerSnapshot, PlayerCommand, PlayerSubtitleCue } from '@canvas-stream-player/contracts';
import type { MediaItem, Playback, PlayerPreferences } from './types';
import { nextEpisodeLeadSeconds, withPlayerDefaults } from './player-preferences';
import { subtitleStyleVariables } from './subtitle-style';
import './nuvio-player.css';
import './player-settings.css';
import { createTesPlayAdapter, TesPlaySourceError } from './tesplayer-adapter';
import { clampSubtitleDelay, subtitleLookupPosition } from './subtitle-delay';
import SubtitleMenu from './SubtitleMenu';
import { createEmbeddedSubtitleReader, type EmbeddedCueStore, type MatroskaHeader } from './matroska-subtitles';
import { automaticSubtitle, languageGroups, languageKey, subtitleChoices, type AddonDetails, type SubtitleChoice } from './subtitle-choices';

const time = (seconds: number) => {
  const whole = Math.floor(Math.max(0, seconds));
  return whole >= 3600 ? `${Math.floor(whole / 3600)}:${String(Math.floor(whole / 60) % 60).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}` : `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};
const INITIAL_MESSAGE = 'Press play to begin';
/** Addon name, release name and match for each subtitle the server returned. */
function addonDetailsFor(playback: Playback) {
  return new Map<string, AddonDetails>((playback.subtitles || []).flatMap(track => track.id ? [[track.id, { source: track.source, name: track.name, match: track.match }] as const] : []));
}
export type UpNext = { item: MediaItem; countdown: number | null; onPlay: () => void; onStay: () => void };
type Panel = 'subtitles' | 'audio' | 'speed' | 'settings' | 'episodes';
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export default function TesPlayer({ playback, item, resume, onRetry, getAudioContext, autoStart, onProgress, onEnded, onPlaying, onError, onRemoteState, previous, next, onNavigate, onClose, upNext, episodes, remoteOnly = false }: {
  playback: Playback; item: MediaItem; resume: number; onRetry:()=>void;
  onClose?: () => void; upNext?: UpNext; episodes?: ReactNode;
  getAudioContext: () => AudioContext | undefined; autoStart: boolean;
  onRemoteState?: (state:RemotePlayback)=>void;
  remoteOnly?: boolean;
  previous?:MediaItem; next?:MediaItem; onNavigate?:(item:MediaItem)=>void;
  onProgress: (seconds: number, duration: number, state?:"playing"|"paused"|"stopped") => void; onEnded: () => void; onPlaying: () => void; onError: (message: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<PlayerEngine | null>(null);
  const [snapshot, setSnapshot] = useState<PlayerSnapshot | null>(null);
  const [message, setMessage] = useState(INITIAL_MESSAGE);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const retries=useRef(0), retryPending=useRef(false), retryTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined), lastPosition=useRef(resume),lastDuration=useRef(0);
  const freshRetry=useRef(onRetry);freshRetry.current=onRetry;
  const [panel,setPanel]=useState<Panel|null>(null);
  const [prefs,setPrefs]=useState(()=>withPlayerDefaults(playback.defaults));
  const subtitlePreferences=useRef<PlayerPreferences>(prefs);
  const [holdActive,setHoldActive]=useState(false),[nextHidden,setNextHidden]=useState(false);
  const holdTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),heldRate=useRef<number|null>(null),lastHold=useRef(0);
  useEffect(()=>()=>clearTimeout(retryTimer.current),[]);
  const [scrub, setScrub] = useState<number | null>(null);
  const [localCues, setLocalCues] = useState<PlayerSubtitleCue[]>([]);
  const [localCaptions, setLocalCaptions] = useState(false);
  const [subtitleDelay, setSubtitleDelay] = useState(0);
  // Full cue list for the selected track, loaded only while a delay is applied. null cues: timing cannot be shifted.
  const [shiftedCues, setShiftedCues] = useState<{ trackId: string; cues: PlayerSubtitleCue[] | null } | null>(null);
  // Subtitles built into the playing file, collected from the bytes the engine reads.
  const [embedded, setEmbedded] = useState<{ header: MatroskaHeader; store: EmbeddedCueStore } | null>(null);
  const [embeddedTrack, setEmbeddedTrack] = useState<number | null>(null);
  const [, setCueVersion] = useState(0);
  const surface=useRef<HTMLDivElement>(null);
  const controls=useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = controls.current, player = surface.current;
    if (!bar || !player) return;
    // Reserve the actual toolbar height, including wrapped controls.
    const measure = () => player.style.setProperty('--player-controls-height', `${bar.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [remoteOnly]);
  const [fullscreen,setFullscreen]=useState(false),[immersive,setImmersive]=useState(false),[pasteCaptions,setPasteCaptions]=useState(false),[captionText,setCaptionText]=useState('');
  const [controlsVisible,setControlsVisible]=useState(true),[seekFeedback,setSeekFeedback]=useState<{side:'left'|'right';seconds:number;key:number}|null>(null);
  const hideTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),feedbackTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),lastTap=useRef<{time:number;side:string}>({time:0,side:''}),lastTouchSeek=useRef(0);
  const reveal=()=>{setControlsVisible(true);clearTimeout(hideTimer.current);hideTimer.current=setTimeout(()=>setControlsVisible(false),2500);};
  useEffect(()=>{const changed=()=>setFullscreen(document.fullscreenElement===surface.current);document.addEventListener('fullscreenchange',changed);return()=>{document.removeEventListener('fullscreenchange',changed);clearTimeout(hideTimer.current);clearTimeout(feedbackTimer.current);clearTimeout(holdTimer.current);};},[]);
  useEffect(()=>{if(snapshot?.phase==='playing')reveal();},[snapshot?.phase]);
  const toggleFullscreen=()=>{
    if(remoteOnly)return;
    if(immersive){setImmersive(false);return;}
    if(document.fullscreenElement){void document.exitFullscreen().catch(()=>setImmersive(false));return;}
    if(surface.current?.requestFullscreen)void surface.current.requestFullscreen().catch(()=>setImmersive(true));
    else setImmersive(true);
    reveal();
  };
  useEffect(()=>{const remote=(e:Event)=>{if((e as CustomEvent).detail.command==='fullscreen')toggleFullscreen();};window.addEventListener('aperture:remote',remote);return()=>window.removeEventListener('aperture:remote',remote);},[immersive,remoteOnly]);
  const remoteReporter = useRef(onRemoteState); remoteReporter.current = onRemoteState;
  useEffect(()=>{const state=remotePlayback(snapshot, remoteOnly || fullscreen || immersive, localCaptions || embeddedTrack !== null, localCues.length > 0 || !!embedded?.header.tracks.length, remoteOnly, subtitleDelay);remoteReporter.current?.(failed?{...state,phase:"error"}:state);},[snapshot,fullscreen,immersive,remoteOnly,localCaptions,localCues.length,failed,subtitleDelay,embedded,embeddedTrack]);
  useEffect(()=>{const remote=(event:Event)=>{const {command,value}=(event as CustomEvent<{command:string;value?:number}>).detail;if(command==='subtitle-delay')setSubtitleDelay(clampSubtitleDelay(value??0));};window.addEventListener('aperture:remote',remote);return()=>window.removeEventListener('aperture:remote',remote);},[]);
  // The remote's captions button turns subtitles off, or back on with the automatic choice.
  const toggleCaptions=useRef<()=>void>(()=>{});
  useEffect(()=>{
    const remote=(event:Event)=>{ if ((event as CustomEvent).detail.command === 'captions') toggleCaptions.current(); };
    window.addEventListener('aperture:remote',remote);
    return ()=>window.removeEventListener('aperture:remote',remote);
  },[]);
  const playing = useRef(onPlaying); playing.current = onPlaying;
  const progress = useRef(onProgress), ended = useRef(onEnded), reportError = useRef(onError);
  progress.current = onProgress; ended.current = onEnded; reportError.current = onError;
  const setupQueue = useRef<Promise<void>>(Promise.resolve());
  const options = useRef({ resume, item });
  options.current = { resume, item };
  const error = (reason: unknown) => {
    const typed = reason as { code?: string };
    const unavailable = reason instanceof Error && reason.message === 'Canvas playback is unavailable.';
    if (typed?.code === 'STALE_OPERATION' || (reason instanceof DOMException && reason.name === 'AbortError')) return;
    // Engine errors are already sanitized. Avoid showing raw fetch URLs or credentials.
    const text = reason instanceof TesPlaySourceError ? reason.message : unavailable ? 'This browser does not support TesPlayer canvas playback. Use an updated browser with WebCodecs enabled.' : typed?.code ? `Playback could not continue (${typed.code}). Reopen this title or try another stream.` : 'This source could not play. Check its connection and browser codec support, then try again.';
    setMessage(text); setFailed(true); setBusy(false); reportError.current(text);
  };
  useEffect(() => {
    const controller = new AbortController();
    let active: PlayerEngine | null = null;
    let unsubscribe = () => {};
    let didPlay = false;
    let didComplete = false;
    let lastSavedPhase = '';
    retryPending.current=false;
    setSnapshot(null); setBusy(true); setFailed(false); setMessage('Getting your stream ready');
    setLocalCues([]); setLocalCaptions(false); setSubtitleDelay(0); setShiftedCues(null); setEmbedded(null); setEmbeddedTrack(null);
    let stopCues = () => {};
    // Built-in subtitles are only readable from plain files; HLS and live streams carry their own tracks.
    const readerTask = playback.type === 'video' && (playback.streamKind ?? 'direct-file') === 'direct-file' && !item.playbackUrl?.startsWith('blob:')
      ? createEmbeddedSubtitleReader(playback.url, tesPlayFetch, controller.signal).catch(() => null) : Promise.resolve(null); setNextHidden(false); heldRate.current=null; setHoldActive(false);
    const save = (completed = false, stopped = false) => {
      if (!active || !didPlay || didComplete) return;
      const state = active.getSnapshot();
      if (!completed && !stopped && !['playing','paused','stalled'].includes(state.phase)) return;
      const duration = state.durationSeconds || 0;
      progress.current(completed && duration ? duration : state.positionSeconds, duration, completed||stopped?'stopped':state.phase==='ended'||state.phase==='error'?'stopped':state.phase==='paused'?'paused':'playing');
      if (completed) didComplete = true;
    };
    const task = setupQueue.current.then(async () => {
      if (controller.signal.aborted) return;
      try {
        const [capabilities,preferences] = await Promise.all([probeMediaCapabilities(),playback.defaults || api<PlayerPreferences>('/player/preferences',undefined,undefined,controller.signal).catch(()=>subtitlePreferences.current)]);
        subtitlePreferences.current=preferences;setPrefs(withPlayerDefaults(preferences));
        if (controller.signal.aborted) return;
        if (!capabilities.canvas2d || (playback.type !== 'audio' && !capabilities.webCodecs.videoDecoder)) throw new Error('Canvas playback is unavailable.');
        const adapter = await createTesPlayAdapter(playback, options.current.item, controller.signal);
        // The reader must wrap the engine's fetch from the first byte, so wait briefly for the file header.
        const reader = await Promise.race([readerTask, new Promise<null>(resolve => setTimeout(() => resolve(null), 3000))]);
        if (controller.signal.aborted || !canvas.current) return;
        if (reader) {
          setEmbedded({ header: reader.header, store: reader.store });
          stopCues = reader.store.subscribe(() => setCueVersion(value => value + 1));
        }
        const audioContext = getAudioContext();
        active = createTesPlayerEngine({ canvas: canvas.current, capabilities, services: adapter.services, audioContext, dependencies: { fetch: reader?.fetch ?? tesPlayFetch },
          policy: { ...DEFAULT_PLAYER_POLICY, ...playbackBufferLimits(navigator.userAgent), directProbeTimeoutMs: 10000, progressTimeoutMs: 30000, softStallMs: 30000, hardStallMs: 90000, startupTimeoutMs: { direct: 30000, provider: 60000, compatibility: 120000 } },
        });
        engine.current = active;
        unsubscribe = active.subscribe((event) => {
          if (controller.signal.aborted) return;
          if (event.type === 'state') {
            const state = event.snapshot;
            setSnapshot(state);
            if(state.phase==='playing'||state.phase==='paused'){lastPosition.current=state.positionSeconds;lastDuration.current=state.durationSeconds||lastDuration.current;}
            if(state.phase==='error')return;
            setBusy(['loading', 'seeking', 'stalled'].includes(state.phase));
            if (state.phase === 'playing') { didPlay = true; setFailed(false); if (lastSavedPhase !== 'playing') {didComplete=false;playing.current();save();} reportError.current(''); }
            if (state.phase === 'paused' && lastSavedPhase !== 'paused') save();
            lastSavedPhase = state.phase;
            setMessage(state.phase === 'stalled' ? 'Reconnecting to your stream' : state.phase === 'seeking' ? 'Finding your place' : state.phase === 'loading' ? 'Getting your stream ready' : state.phase === 'ended' ? 'Finished' : state.phase === 'paused' ? 'Paused' : INITIAL_MESSAGE);
          }
          if (event.type === 'error') error(event.error);
          if (event.type === 'ended') { save(true); ended.current(); }
          if (event.type === 'audio-unlock-required') { setMessage('Press play to enable sound'); setBusy(false); }
        });
        const requested = playback.settings?.subtitleTrackId;
        let initialSubtitle: string | null = null;
        if (requested && requested !== 'default') initialSubtitle = requested === 'off' ? null : adapter.session.subtitles.find(t => t.id === requested)?.id || null;
        else {
          const choices = subtitleChoices({ engineTracks: adapter.session.subtitles, addonDetails: addonDetailsFor(playback), embedded: reader?.header.tracks || [], pasted: false });
          const automatic = automaticSubtitle(choices, preferences);
          if (automatic?.origin === 'built-in') setEmbeddedTrack(automatic.embeddedNumber ?? null);
          initialSubtitle = automatic?.engineId ?? null;
        }
        await active.load({ session: adapter.session, resumePositionSeconds: options.current.resume || null, autoplay: autoStart, startAtLiveEdge: adapter.session.isLive, preferredQualityId: adapter.session.selectedQualityId ?? null, preferredAudioTrackId: adapter.session.selectedAudioTrackId ?? null, preferredSubtitleTrackId: initialSubtitle, signedAvOffsetMs: 0 }, controller.signal);
        if (!controller.signal.aborted) { setBusy(false); if(active.getSnapshot().phase!=='playing')setMessage(INITIAL_MESSAGE); }
        if (!controller.signal.aborted && withPlayerDefaults(preferences).resizeMode==='fill') void active.dispatch({type:'set-aspect-mode',mode:'fill'}).catch(()=>{});
      } catch (reason) { if (!controller.signal.aborted) error(reason); }
    });
    setupQueue.current = task.catch(() => {});
    const interval = window.setInterval(()=>save(), 10000);
    const beforeLeaving = () => save(false,true);
    const hidden = () => { if (document.visibilityState === 'hidden') save(); };
    const remote = (event: Event) => {
      const { command, value } = (event as CustomEvent<{ command: string; value?: number }>).detail;
      if (!active) return;
      const state = active.getSnapshot();
      if (state.isLive && (command === 'seek' || command === 'seek-to')) return;
      // A remote device cannot grant this browser a user gesture for Web Audio.
      if (command === 'play' && state.audioTracks.length > 0 && !state.audioUnlocked) { setMessage('Enable playback on this screen'); return; }
      if (command === 'play' && state.phase === 'ended') void active.dispatch({type:'seek',positionSeconds:state.seekableStartSeconds || 0}).then(()=>active?.dispatch({type:'play'})).catch(error);
      else if (command === 'play' || command === 'pause') void active.dispatch({ type: command }).catch(error);
      if (command === 'seek') void active.dispatch({ type: 'seek', positionSeconds: Math.max(state.seekableStartSeconds || 0, Math.min(state.seekableEndSeconds ?? Infinity, state.positionSeconds + (value || 0))) }).catch(error);
      if (command === 'seek-to') void active.dispatch({type:'seek',positionSeconds:Math.max(state.seekableStartSeconds || 0,Math.min(state.seekableEndSeconds ?? state.durationSeconds ?? Infinity,value || 0))}).catch(error);
      if (command === 'mute') void active.dispatch({type:'set-muted',muted:value === 1}).catch(error);
      if (command === 'rate' && !state.isLive) void active.dispatch({type:'set-rate',rate:value || 1}).catch(error);
      if (command === 'volume') void active.dispatch({ type: 'set-volume', volume: Math.min(1, Math.max(0, value ?? 1)) }).catch(error);
    };
    window.addEventListener('pagehide', beforeLeaving);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('aperture:remote', remote);
    return () => {
      save(false,true); controller.abort(); unsubscribe(); stopCues();
      window.clearInterval(interval);
      window.removeEventListener('pagehide', beforeLeaving);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('aperture:remote', remote);
      if (engine.current === active) engine.current = null;
      // Serialize resource destruction before a new item can create another engine.
      setupQueue.current = task.catch(() => {}).then(async () => { await active?.destroy(); }).catch(() => {});
    };
  }, [playback]);
  const shiftTrackId = subtitleDelay !== 0 && !localCaptions && embeddedTrack === null ? snapshot?.selectedSubtitleTrackId ?? null : null;
  useEffect(() => {
    const track = engine.current?.getSnapshot().subtitleTracks.find(candidate => candidate.id === shiftTrackId);
    if (!track || shiftedCues?.trackId === track.id) return;
    const controller = new AbortController();
    const format = track.format === 'srt' ? 'srt' : 'webvtt';
    // Load the whole file so cues can be looked up at a shifted position. Live, windowed
    // subtitle playlists cannot be shifted and keep the engine's own timing.
    void loadSubtitleResource(new URL(track.url, location.href).href, format, controller.signal, { credentials: 'same-origin', fetchFn: tesPlayFetch })
      .then(result => {
        if (controller.signal.aborted) return;
        setShiftedCues({ trackId: track.id, cues: result.live ? null : result.cues });
        if (result.live) setSubtitleDelay(0);
      })
      .catch(() => { if (!controller.signal.aborted) { setShiftedCues({ trackId: track.id, cues: null }); setSubtitleDelay(0); } });
    return () => controller.abort();
  }, [shiftTrackId, shiftedCues?.trackId]);
  const dispatch = async (command: PlayerCommand) => { try { await engine.current?.dispatch(command); } catch (reason) { error(reason); } };
  const toggle = async () => {
    const player = engine.current;
    if (!player || busy || failed) return;
    try {
      const state = player.getSnapshot();
      if (state.phase === 'playing' && (state.audioUnlocked || state.audioTracks.length === 0)) await player.dispatch({ type: 'pause' });
      else {
        // Call directly from the click/keyboard handler, before other asynchronous work.
        if (state.audioTracks.length > 0) await player.unlockAudio();
        if (player.getSnapshot().phase === 'ended') await player.dispatch({ type: 'seek', positionSeconds: 0 });
        await player.dispatch({ type: 'play' });
      }
    } catch (reason) { error(reason); }
  };
  const start = snapshot?.seekableStartSeconds ?? 0;
  const end = snapshot?.seekableEndSeconds ?? snapshot?.durationSeconds ?? 0;
  const position = snapshot?.positionSeconds ?? 0;
  const isLive = snapshot?.isLive ?? item.type === 'live';
  const seek = (value: number) => { setScrub(null); if (!isLive) void dispatch({ type: 'seek', positionSeconds: Math.max(start, Math.min(end, value)) }); };
  const skip=(side:'left'|'right')=>{
    if(isLive || end<=start || failed)return;
    const step=prefs.doubleTapSeek,amount=side==='left'?-step:step;seek(position+amount);
    setSeekFeedback(previous=>({side,seconds:previous?.side===side?previous.seconds+step:step,key:Date.now()}));
    clearTimeout(feedbackTimer.current);feedbackTimer.current=setTimeout(()=>setSeekFeedback(null),850);reveal();
  };
  // Press and hold the picture to play faster until release.
  const releaseHold=()=>{
    clearTimeout(holdTimer.current);
    if(heldRate.current===null)return false;
    const rate=heldRate.current;heldRate.current=null;setHoldActive(false);lastHold.current=performance.now();
    void dispatch({type:'set-rate',rate});
    return true;
  };
  const pressPicture=()=>{
    clearTimeout(holdTimer.current);
    const state=engine.current?.getSnapshot();
    if(!prefs.holdToSpeed||!state||state.isLive||state.phase!=='playing')return;
    holdTimer.current=setTimeout(()=>{
      const current=engine.current?.getSnapshot();if(!current||current.phase!=='playing')return;
      heldRate.current=current.playbackRate||1;setHoldActive(true);setControlsVisible(false);
      void dispatch({type:'set-rate',rate:prefs.holdToSpeedRate});
    },450);
  };
  const tap=(side:'left'|'right',pointerType:string)=>{
    if(releaseHold())return;
    reveal();if(pointerType==='mouse')return;
    const now=performance.now();if(lastTap.current.side===side && now-lastTap.current.time<350){lastTouchSeek.current=now;skip(side);lastTap.current={time:0,side:''};}else lastTap.current={time:now,side};
  };
  const chooseSubtitle=async(choice:SubtitleChoice|null)=>{
    setSubtitleDelay(0);setLocalCaptions(choice?.origin==='pasted');setEmbeddedTrack(choice?.origin==='built-in'?choice.embeddedNumber??null:null);
    try{
      await engine.current?.dispatch({type:'select-subtitle-track',trackId:choice?.engineId??null});
      if(choice?.origin==='pasted')return;
      const value={subtitleLanguage:languageKey(choice?.language)||subtitlePreferences.current.subtitleLanguage,subtitlesEnabled:!!choice};
      subtitlePreferences.current=await api<PlayerPreferences>('/player/preferences',value,'PATCH');
    }catch(reason){error(reason);}
  };
  const togglePanel=(next:Panel)=>{setPanel(open=>open===next?null:next);reveal();};
  const qualities=[...(snapshot?.qualities||[])].filter(q=>q.id!=='auto').sort((a,b)=>(b.height||0)-(a.height||0)||(b.bandwidth||0)-(a.bandwidth||0));
  const cycleQuality=()=>{const sequence=['auto',...qualities.map(q=>q.id)];void dispatch({type:'select-quality',qualityId:sequence[(sequence.indexOf(snapshot?.selectedQualityId||'auto')+1)%sequence.length]});};
  const audioUnlockRequired = !!snapshot && snapshot.audioTracks.length > 0 && !snapshot.audioUnlocked;
  const showControls=!holdActive && (controlsVisible || snapshot?.phase!=='playing' || audioUnlockRequired || busy || !!panel);
  const selectedSubtitle = snapshot?.subtitleTracks.find(track => track.id === snapshot.selectedSubtitleTrackId);
  const shifted = selectedSubtitle && shiftedCues?.trackId === selectedSubtitle.id ? shiftedCues : null;
  const lookupPosition = subtitleLookupPosition(position, subtitleDelay);
  const embeddedCues = embedded && embeddedTrack !== null ? embedded.store.cuesFor(embeddedTrack) : null;
  const captions = localCaptions ? activeCuesAt(localCues, lookupPosition)
    : embeddedCues ? activeCuesAt(embeddedCues, lookupPosition)
    : subtitleDelay === 0 || shifted?.cues === null ? snapshot?.activeSubtitleCues || []
    : shifted?.cues ? activeCuesAt(shifted.cues, lookupPosition) : [];
  const delayAvailable = localCaptions ? localCues.length > 0 : embeddedCues ? true : !!selectedSubtitle && shifted?.cues !== null;
  const choices = subtitleChoices({ engineTracks: snapshot?.subtitleTracks || [], addonDetails: addonDetailsFor(playback), embedded: embedded?.header.tracks || [], pasted: localCues.length > 0 });
  const selectedChoiceKey = localCaptions ? 'pasted' : embeddedTrack !== null ? `embedded-${embeddedTrack}` : snapshot?.selectedSubtitleTrackId ? `engine:${snapshot.selectedSubtitleTrackId}` : null;
  const subtitlesOn = selectedChoiceKey !== null;
  toggleCaptions.current = () => { void chooseSubtitle(subtitlesOn ? null : automaticSubtitle(choices, { ...subtitlePreferences.current, subtitlesEnabled: true }) || choices[0] || null); };
  const duration = snapshot?.durationSeconds || 0;
  const lead = nextEpisodeLeadSeconds(duration, prefs);
  const nearEnd = !isLive && duration > 0 && position > 0 && duration - position <= lead;
  const showUpNext = !!upNext && !remoteOnly && !failed && (snapshot?.phase === 'ended' || (nearEnd && !nextHidden));
  const artwork = item.backdrop || item.poster;
  const loadingScreen = prefs.showLoadingOverlay && !!artwork && (!snapshot || snapshot.diagnostics.renderedFrames === 0) && !failed;
  const episodeLine = item.type === 'episode' && item.seasonNumber !== undefined && item.episodeNumber !== undefined ? `S${item.seasonNumber} E${item.episodeNumber}` : '';
  const rate = snapshot?.playbackRate || 1;
  const aspect = snapshot?.aspectMode === 'fill' ? 'fill' : 'fit';
  const panelTitle: Record<Panel, string> = { subtitles: 'Subtitles', audio: 'Audio', speed: 'Playback speed', settings: 'Settings', episodes: 'Episodes' };
  const pictureHandlers = (side: 'left' | 'right') => ({
    onPointerDown: () => pressPicture(),
    onPointerUp: (e: React.PointerEvent) => tap(side, e.pointerType),
    onPointerCancel: () => { releaseHold(); },
    onPointerLeave: () => { releaseHold(); },
    onContextMenu: (e: React.MouseEvent) => { if (prefs.holdToSpeed) e.preventDefault(); },
    onDoubleClick: () => { const now = performance.now(); if (now - lastTouchSeek.current > 500 && now - lastHold.current > 500) skip(side); },
  });
  return <div ref={surface} className={`tesplayer sutro-player nuvio-player ${immersive?'immersive':''} ${!remoteOnly&&showControls?'controls-visible':''}`} aria-label="TesPlayer" onPointerMove={remoteOnly?undefined:reveal} onKeyDownCapture={event=>{if(remoteOnly)return;reveal();if(event.key==='Escape' && (immersive||panel)){event.preventDefault();event.stopPropagation();if(panel)setPanel(null);else setImmersive(false);}}} onKeyDown={(event) => {
    if(remoteOnly)return;
    if (!(event.target instanceof HTMLElement) || event.target.closest('input, select, button')) return;
    if(event.key.toLowerCase()==='f'){event.preventDefault();toggleFullscreen();}
    if (event.code === 'Space' || event.key.toLowerCase() === 'k') { event.preventDefault(); void toggle(); }
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && end > start) { event.preventDefault(); seek(position + (event.key === 'ArrowLeft' ? -prefs.doubleTapSeek : prefs.doubleTapSeek)); }
    if (event.key.toLowerCase() === 'm') void dispatch({ type: 'set-muted', muted: !snapshot?.muted });
    if (event.key.toLowerCase() === 'c') togglePanel('subtitles');
  }} tabIndex={remoteOnly?-1:0}>
    <div className="tesplayer-picture">
      <canvas ref={canvas} aria-label={`${item.title} video`} />
      {loadingScreen ? <div className="nuvio-loading-screen" aria-hidden="true"><img src={artwork} alt="" /><div className="nuvio-loading-title"><strong>{item.title}</strong>{episodeLine && <span>{episodeLine}</span>}</div></div>
        : (!snapshot || snapshot.diagnostics.renderedFrames === 0) && item.poster && <img className="tesplayer-poster" src={artwork} alt="" />}
      {item.type === 'audio' && <div className="tesplayer-audio"><Radio size={48} /><span>{item.title}</span></div>}
      {!remoteOnly&&<div className="tesplayer-touch-zones"><div aria-hidden="true" {...pictureHandlers('left')}/><div aria-hidden="true" {...pictureHandlers('right')}/></div>}
      {seekFeedback&&<div key={seekFeedback.key} className={`seek-feedback ${seekFeedback.side}`} role="status">{seekFeedback.side==='right'?<><ChevronRight/><ChevronRight/><ChevronRight/></>:<><ChevronLeft/><ChevronLeft/><ChevronLeft/></>}<span>{seekFeedback.seconds} seconds</span></div>}
      {holdActive&&<div className="nuvio-hold-speed" role="status"><FastForward size={16}/>{prefs.holdToSpeedRate}× speed</div>}
      {remoteOnly ? ((busy || audioUnlockRequired || failed || snapshot?.phase==='paused')&&<div className="tesplayer-overlay">
        {busy?<LoaderCircle className="spin" size={32}/>:audioUnlockRequired?<button className="button primary" onClick={()=>void toggle()}>Enable sound</button>:null}
        <span role="status">{busy?message:audioUnlockRequired?'Tap once to enable picture and sound. Then use your phone.':failed?'Choose another title on your phone.':'Paused · Use your phone to resume.'}</span>
      </div>) : (busy || failed || audioUnlockRequired || showControls) && <div className="tesplayer-overlay nuvio-center">
        {busy ? <LoaderCircle className="spin" size={40} /> : failed ? <button className="button primary" onClick={() => { reportError.current('');retries.current=0;freshRetry.current(); }}>Try again</button> : audioUnlockRequired ? <button className="button primary" onClick={() => {reveal();void toggle();}}>Enable playback on this screen</button> : <div className="nuvio-center-row">
          <button className="nuvio-skip" aria-label={`Back ${prefs.doubleTapSeek} seconds`} disabled={isLive||end<=start} onClick={()=>skip('left')}><RotateCcw size={30}/><span>{prefs.doubleTapSeek}</span></button>
          <button className="tesplayer-big-play" onClick={() => {reveal();void toggle();}} aria-label={snapshot?.phase === 'playing' ? 'Pause video' : snapshot?.phase === 'ended' ? 'Play again' : 'Play video'}><SutroIcon key={snapshot?.phase==='playing'?'pause':'play'} name={snapshot?.phase==='playing'?'pause':'play'}/></button>
          <button className="nuvio-skip" aria-label={`Forward ${prefs.doubleTapSeek} seconds`} disabled={isLive||end<=start} onClick={()=>skip('right')}><RotateCw size={30}/><span>{prefs.doubleTapSeek}</span></button>
        </div>}
        {(busy || failed || audioUnlockRequired || (snapshot?.phase!=='playing' && snapshot?.phase!=='paused')) && <span role="status">{audioUnlockRequired ? 'Your phone is ready. Tap once here to start picture and sound.' : message}</span>}
      </div>}
      {captions.length > 0 && <div className="tesplayer-captions styled-captions" style={subtitleStyleVariables(prefs.subtitleStyle)} aria-live="off">{captions.map((cue, index) => <span key={`${cue.id}-${index}`}>{cue.text}</span>)}</div>}
      {!remoteOnly&&<header className="nuvio-topbar">
        {onClose&&<button className="icon-button" aria-label="Close player" onClick={onClose}><ArrowLeft size={24}/></button>}
        <div className="nuvio-title"><strong>{item.title}</strong><small>{[episodeLine,item.source].filter(Boolean).join(' · ')}</small></div>
        {isLive&&<LiveIndicator playing={snapshot?.phase === 'playing'} />}
      </header>}
      {!remoteOnly&&<div ref={controls} className="tesplayer-controls" onFocusCapture={reveal}>
        <div className="tesplayer-timeline">
          {isLive ? <LiveIndicator playing={snapshot?.phase === 'playing'} /> : <>
            <span>{time(scrub ?? position)}</span>
            <input aria-label="Seek playback" type="range" min={start} max={Math.max(start, end)} step="0.1" value={scrub ?? Math.min(end, position)} disabled={!snapshot || end <= start || busy} onChange={(e) => setScrub(Number(e.target.value))} onPointerUp={(e) => seek(Number(e.currentTarget.value))} onKeyUp={(e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) seek(Number(e.currentTarget.value)); }} style={{ '--progress': `${end > start ? ((scrub ?? position) - start) / (end - start) * 100 : 0}%` } as React.CSSProperties} />
            <span>{time(duration)}</span>
          </>}
        </div>
        <div className="tesplayer-toolbar">
          <div className="tesplayer-primary-controls">
            <button className="icon-button" aria-label="Previous episode or video" title={previous?`Previous: ${previous.title}`:'No previous item'} disabled={!previous||!onNavigate} onClick={()=>{if(previous)onNavigate?.(previous);}}><SkipBack size={20}/></button>
            <button className="icon-button tesplayer-play" aria-label={snapshot?.phase === 'playing' ? 'Pause' : 'Play'} disabled={!snapshot || busy || failed} onClick={() => void toggle()}><SutroIcon key={snapshot?.phase==='playing'?'pause':'play'} name={snapshot?.phase==='playing'?'pause':'play'}/></button>
            <button className="icon-button" aria-label="Next episode or video" title={next?`Next: ${next.title}`:'No next item'} disabled={!next||!onNavigate} onClick={()=>{if(next)onNavigate?.(next);}}><SkipForward size={20}/></button>
            <button className="icon-button" aria-label={snapshot?.muted ? 'Unmute' : 'Mute'} disabled={!snapshot} onClick={() => void dispatch({ type: 'set-muted', muted: !snapshot?.muted })}><SutroIcon name={snapshot?.muted?'muted':'sound'}/></button>
            <input className="tesplayer-volume" aria-label="Volume" type="range" min="0" max="1" step="0.05" value={snapshot?.volume ?? 1} disabled={!snapshot} onChange={(e) => void dispatch({ type: 'set-volume', volume: Number(e.target.value) })} />
          </div>
          <div className="tesplayer-secondary-controls nuvio-actions">
            <button className="nuvio-chip" aria-label="Playback speed" aria-expanded={panel==='speed'} disabled={!snapshot||isLive} onClick={()=>togglePanel('speed')}><Gauge size={18}/><span>{rate}×</span></button>
            <button className={`nuvio-chip ${subtitlesOn?'active':''}`} aria-label="Choose subtitles" aria-expanded={panel==='subtitles'} disabled={!snapshot} onClick={()=>togglePanel('subtitles')}><Captions size={18}/><span>Subtitles</span></button>
            <button className="nuvio-chip" aria-label="Choose audio track" aria-expanded={panel==='audio'} disabled={!snapshot} onClick={()=>togglePanel('audio')}><Languages size={18}/><span>Audio</span></button>
            <button className="nuvio-chip" aria-label={aspect==='fill'?'Fit picture':'Fill picture'} disabled={!snapshot} onClick={()=>void dispatch({type:'set-aspect-mode',mode:aspect==='fill'?'fit':'fill'})}>{aspect==='fill'?<Minimize2 size={18}/>:<Maximize2 size={18}/>}<span>{aspect==='fill'?'Fill':'Fit'}</span></button>
            {episodes&&<button className="nuvio-chip" aria-label="Episodes" aria-expanded={panel==='episodes'} onClick={()=>togglePanel('episodes')}><ListVideo size={18}/><span>Episodes</span></button>}
            <button className="icon-button" aria-label="Player settings" aria-expanded={panel==='settings'} onClick={()=>togglePanel('settings')}><SutroIcon name="settings"/></button>
            <button className="icon-button" aria-label={fullscreen||immersive?'Exit fullscreen':'Fullscreen video'} aria-pressed={fullscreen||immersive} onClick={toggleFullscreen}><SutroIcon name={fullscreen||immersive?'exitFullscreen':'fullscreen'}/></button>
          </div>
        </div>
      </div>}
      {showUpNext&&upNext&&<aside className="nuvio-up-next" aria-label="Up next">
        {(upNext.item.backdrop||upNext.item.poster)&&<img src={upNext.item.backdrop||upNext.item.poster} alt=""/>}
        <div><small>{upNext.item.type==='episode'?'Next episode':'Up next'}</small><strong>{upNext.item.title}</strong>
          {upNext.countdown!==null&&<span role="status">Playing in {upNext.countdown}s</span>}
          <div className="nuvio-up-next-actions"><button className="button primary small" onClick={upNext.onPlay}><SkipForward size={16}/>Play now</button>
            {upNext.countdown!==null?<button className="button ghost small" onClick={upNext.onStay}>Stay here</button>:snapshot?.phase!=='ended'&&<button className="icon-button" aria-label="Hide up next" onClick={()=>setNextHidden(true)}><X size={18}/></button>}</div>
        </div>
      </aside>}
      {!remoteOnly&&panel==='subtitles'&&<SubtitleMenu groups={languageGroups(choices, subtitlePreferences.current)} selectedKey={selectedChoiceKey} onChoose={choice=>void chooseSubtitle(choice)}
        delay={subtitleDelay} onDelay={value=>setSubtitleDelay(clampSubtitleDelay(value))} delayAvailable={delayAvailable}
        style={prefs.subtitleStyle} onStyle={value=>setPrefs(current=>({...current,subtitleStyle:{...current.subtitleStyle,...value}}))}
        onPaste={()=>{setPasteCaptions(true);setPanel(null);}} onClose={()=>setPanel(null)}/>}
      {!remoteOnly&&panel&&panel!=='subtitles'&&<div className="nuvio-panel" role="dialog" aria-label={panelTitle[panel]}>
        <div className="player-settings-heading"><strong>{panelTitle[panel]}</strong><button className="icon-button" aria-label={`Close ${panelTitle[panel].toLowerCase()}`} onClick={()=>setPanel(null)}><X size={18}/></button></div>
        {panel==='speed'&&<div className="nuvio-panel-list">{speeds.map(value=><button className="player-choice" key={value} aria-pressed={rate===value} disabled={busy} onClick={()=>{void dispatch({type:'set-rate',rate:value});setPanel(null);}}>{value===1?'Normal':`${value}×`}</button>)}</div>}
        {panel==='audio'&&<div className="nuvio-panel-list">{snapshot?.audioTracks.length?snapshot.audioTracks.map(track=><button className="player-choice" key={track.id} disabled={busy} aria-pressed={snapshot.selectedAudioTrackId===track.id} onClick={()=>{setPanel(null);void dispatch({type:'select-audio-track',trackId:track.id});}}>{track.label||track.language||'Audio'}</button>):<p>This source supplies its default audio track only.</p>}</div>}
        {panel==='settings'&&<>
          <div className="player-setting-row"><span>Quality</span><button className="player-choice" aria-label="Cycle video quality" disabled={!qualities.length||busy} onClick={cycleQuality}><Gauge size={18}/>{snapshot?.qualities.find(q=>q.id===snapshot.selectedQualityId)?.label||'Auto'}</button></div>
          <button className="text-button" onClick={()=>{setPasteCaptions(true);setPanel(null);}}>Paste subtitles</button>
          <button className="text-button" disabled={!snapshot} onClick={()=>void dispatch({type:'set-rotation',degrees:(((snapshot?.rotationDegrees||0)+90)%360) as 0|90|180|270})}>Rotate picture</button>
          <p className="nuvio-panel-help">Change defaults, gestures and subtitle style in Settings, Player.</p>
        </>}
        {panel==='episodes'&&<div className="nuvio-panel-episodes">{episodes}</div>}
      </div>}
    </div>
    {pasteCaptions&&<Modal title="Add subtitles" onClose={()=>setPasteCaptions(false)}><p>Paste VTT or SRT subtitle text here.</p><textarea aria-label="Subtitle text" rows={8} maxLength={2*1024*1024} value={captionText} onChange={e=>setCaptionText(e.target.value)}/><button className="button primary" onClick={()=>{const cues=parseSubtitles(captionText,captionText.trimStart().startsWith('WEBVTT')?'webvtt':'srt');setLocalCues(cues);setLocalCaptions(true);setEmbeddedTrack(null);setSubtitleDelay(0);setPasteCaptions(false);void dispatch({type:'select-subtitle-track',trackId:null});}}>Use subtitles</button></Modal>}
  </div>;
}
