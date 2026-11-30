'use client';

import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';

declare global {
  interface Window {
    YT?: {
      Player: new (element: HTMLElement, options: {
        videoId: string;
        playerVars?: Record<string, number | string>;
        events?: { onError?: (event: { data: number }) => void };
      }) => { destroy: () => void };
      PlayerState?: Record<string, number>;
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const PLAYER_ERRORS: Record<number, string> = {
  2: 'رابط الفيديو غير صالح.', 5: 'تعذر تشغيل هذا الفيديو في المشغّل المضمّن.',
  100: 'الفيديو محذوف أو غير متاح.', 101: 'مالك الفيديو لا يسمح بتضمينه في مواقع أخرى.',
  150: 'مالك الفيديو لا يسمح بتضمينه في مواقع أخرى.',
};

export default function YouTubePlayer({ videoId, title }: { videoId: string; title: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [playerError, setPlayerError] = useState('');

  useEffect(() => {
    let player: { destroy: () => void } | undefined;
    let cancelled = false;
    const init = () => {
      if (cancelled || !frameRef.current || !window.YT?.Player) return;
      player = new window.YT.Player(frameRef.current, {
        videoId,
        playerVars: { enablejsapi: 1, rel: 0, playsinline: 1 },
        events: { onError: (event) => setPlayerError(PLAYER_ERRORS[event.data] || 'تعذر تشغيل الفيديو. جرّب فتحه على YouTube.') },
      });
    };
    if (window.YT?.Player) init();
    else {
      const existing = document.querySelector<HTMLScriptElement>('script[data-youtube-iframe-api]');
      const script = existing || document.createElement('script');
      if (!existing) {
        script.src = 'https://www.youtube.com/iframe_api';
        script.async = true;
        script.dataset.youtubeIframeApi = 'true';
        document.head.appendChild(script);
      }
      const prior = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prior?.(); init(); };
      const timeout = window.setTimeout(() => {
        if (!window.YT?.Player) setPlayerError('تعذر تحميل مشغّل YouTube. تحقق من اتصال الإنترنت.');
      }, 12000);
      return () => {
        cancelled = true;
        clearTimeout(timeout);
        if (player) player.destroy();
      };
    }
    return () => { cancelled = true; player?.destroy(); };
  }, [videoId]);

  return (
    <div className="absolute inset-0 flex flex-col">
      <iframe
        ref={frameRef}
        src={`https://www.youtube.com/embed/${encodeURIComponent(videoId)}?enablejsapi=1&rel=0`}
        title={title}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
        className="h-full w-full flex-1 border-0"
      />
      {playerError && (
        <div className="flex items-center justify-between gap-3 bg-zinc-950 px-4 py-3 text-sm text-white" role="status">
          <span>{playerError}</span>
          <a className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-red-600 px-3 py-2 font-bold" href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`} target="_blank" rel="noreferrer">
            فتح على YouTube <ExternalLink className="h-4 w-4" />
          </a>
        </div>
      )}
    </div>
  );
}
