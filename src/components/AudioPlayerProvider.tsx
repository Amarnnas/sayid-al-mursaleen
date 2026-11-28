'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, SkipBack, X } from 'lucide-react';

export interface AudioTrack {
  id: string;
  title: string;
  sheikh?: string;
  primaryUrl: string;
  backupUrl?: string;
}

interface PlayerContextValue {
  activeId: string | null;
  isPlaying: boolean;
  toggle: (track: AudioTrack) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);
export const useAudioPlayer = () => {
  const value = useContext(PlayerContext);
  if (!value) throw new Error('useAudioPlayer must be used within AudioPlayerProvider');
  return value;
};

function formatTime(value: number) {
  if (!Number.isFinite(value)) return '0:00';
  return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;
}

/** One persistent HTMLAudioElement for the whole site; adapted from DSACMS AudioPlayer (MIT). */
export function AudioPlayerProvider({ children }: { children: React.ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<AudioTrack | null>(null);
  const sourceIndex = useRef(0);
  const sources = useRef<string[]>([]);
  const [track, setTrack] = useState<AudioTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(0.85);
  const [error, setError] = useState('');
  const positionRef = useRef(0);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audioRef.current = audio;
    const onPlay = () => { setPlaying(true); setBusy(false); };
    const onPause = () => setPlaying(false);
    const onWait = () => setBusy(true);
    const onReady = () => { setBusy(false); setDuration(audio.duration || 0); };
    const onTime = () => { positionRef.current = audio.currentTime; setPosition(audio.currentTime); };
    const onError = () => {
      const nextIndex = sourceIndex.current + 1;
      if (nextIndex < sources.current.length) {
        const saved = audio.currentTime || positionRef.current;
        sourceIndex.current = nextIndex;
        setBusy(true);
        audio.src = sources.current[nextIndex];
        audio.load();
        audio.addEventListener('loadedmetadata', () => { audio.currentTime = saved; }, { once: true });
        void audio.play().catch(() => setError('تعذر تشغيل الملف الصوتي من المصدرين.'));
      } else {
        setBusy(false);
        setPlaying(false);
        setError('تعذر تشغيل الملف الصوتي من المصادر المتاحة.');
      }
    };
    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onReady);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWait);
    audio.addEventListener('canplay', onReady);
    audio.addEventListener('loadedmetadata', onReady);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('error', onError);
    return () => {
      audio.pause();
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('playing', onReady);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWait);
      audio.removeEventListener('canplay', onReady);
      audio.removeEventListener('loadedmetadata', onReady);
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('error', onError);
      audioRef.current = null;
    };
  }, []);

  const playTrack = useCallback((next: AudioTrack) => {
    const audio = audioRef.current;
    if (!audio) return;
    setError('');
    if (trackRef.current?.id === next.id && audio.src) {
      if (audio.paused) void audio.play().catch(() => setError('تعذر بدء التشغيل.'));
      else audio.pause();
      return;
    }
    trackRef.current = next;
    setTrack(next);
    sources.current = [...new Set([next.primaryUrl, next.backupUrl].filter((url): url is string => Boolean(url)))];
    sourceIndex.current = 0;
    setPosition(0);
    positionRef.current = 0;
    setDuration(0);
    setBusy(true);
    audio.src = sources.current[0];
    audio.playbackRate = rate;
    audio.volume = volume;
    audio.load();
    void audio.play().catch(() => setError('تعذر بدء تشغيل الملف الصوتي.'));
  }, [rate, volume]);

  const close = () => { audioRef.current?.pause(); setTrack(null); trackRef.current = null; };
  const context = useMemo(() => ({ activeId: track?.id || null, isPlaying: playing, toggle: playTrack }), [track?.id, playing, playTrack]);

  return <PlayerContext.Provider value={context}>
    {children}
    {track && <aside className="fixed bottom-4 left-4 right-4 z-[70] mx-auto max-w-3xl rounded-2xl border border-emerald-200 bg-white/95 p-3 shadow-2xl backdrop-blur dark:border-zinc-700 dark:bg-zinc-900/95" aria-label="مشغل المحاضرات الصوتي">
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => playTrack(track)} aria-label={playing ? 'إيقاف مؤقت' : 'تشغيل'} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700">{playing ? <Pause size={20} /> : <Play size={20} />}</button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-zinc-900 dark:text-white">{track.title}</p>
          <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">{error || (busy ? 'جارٍ التحميل…' : track.sheikh || 'مسجد سيد المرسلين')}</p>
        </div>
        <button type="button" onClick={() => { if (audioRef.current) audioRef.current.currentTime = Math.max(0, position - 15); }} aria-label="رجوع 15 ثانية" className="hidden rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 sm:block"><SkipBack size={19} /></button>
        <select aria-label="سرعة التشغيل" value={rate} onChange={(event) => { const value = Number(event.target.value); setRate(value); if (audioRef.current) audioRef.current.playbackRate = value; }} className="hidden rounded-lg bg-zinc-100 px-2 py-1 text-xs dark:bg-zinc-800 sm:block"><option value="0.75">0.75×</option><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>
        <input aria-label="مستوى الصوت" type="range" min="0" max="1" step="0.05" value={volume} onChange={(event) => { const value = Number(event.target.value); setVolume(value); if (audioRef.current) audioRef.current.volume = value; }} className="hidden w-20 accent-emerald-600 md:block" />
        <button type="button" onClick={close} aria-label="إغلاق المشغل" className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X size={18} /></button>
      </div>
      <div className="mt-2 flex items-center gap-2 text-[10px] tabular-nums text-zinc-500"><span>{formatTime(position)}</span><input aria-label="موضع التشغيل" type="range" min="0" max={duration || 0} step="1" value={Math.min(position, duration || 0)} onChange={(event) => { const value = Number(event.target.value); setPosition(value); positionRef.current = value; if (audioRef.current) audioRef.current.currentTime = value; }} className="h-1 flex-1 accent-emerald-600" /><span>{formatTime(duration)}</span></div>
    </aside>}
  </PlayerContext.Provider>;
}
