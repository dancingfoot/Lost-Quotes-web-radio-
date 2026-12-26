import React, { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Film,
  Globe,
  Mic,
  Monitor,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  Square,
  Star,
  Trash2,
  Volume2,
  Waves,
} from 'lucide-react';
import { ASIAN_LANGUAGES, TALK_STATIONS, type TalkStation } from '../data/talkStations';
import {
  CURATED_QUOTES,
  type ArchiveSource,
  type QuoteCategory,
  type QuoteItem,
} from '../data/curatedQuotes';
import { TalkGlobe } from './TalkGlobe';
import type { LiveRecStatus } from './WebSampleEditor';

export type SourceTab = 'quotes' | 'talk' | 'input' | 'capture';
type ProviderTab = 'curated' | 'favorites' | ArchiveSource;

interface SourceStudioTabsProps {
  activeTab: SourceTab;
  onTabChange: (tab: SourceTab) => void;
  themeLight: boolean;
  fm1Active: boolean;
  onTuneFm1Stream: (streamUrl: string, label: string) => void;
  onCaptureStreamToEditor: (streamUrl: string, label: string, durationSec?: number) => void;
  onSendVideoCuesToDeck?: (mediaUrl: string, title: string, cues: (number | null)[]) => void;
  onSendYoutubeCuesToDeck?: (videoId: string, title: string, cues: (number | null)[]) => void;
  onCaptureAudioBufferToEditor: (buffer: AudioBuffer, label: string) => void;
  audioContext: AudioContext | null;
  ensureAudioContext: () => Promise<AudioContext>;
  outputDeviceId: string;
  onOutputDeviceChange: (deviceId: string) => void;
  outputDeviceError?: string;
  supportsOutputRouting?: boolean;
  inputDevices?: MediaDeviceInfo[];
  outputDevices?: MediaDeviceInfo[];
  selectedInputId?: string;
  onSelectedInputChange?: (deviceId: string) => void;
  onRefreshDevices?: () => void;
  onUnlockDevices?: () => void;
  onLiveMediaElementChange?: (
    kind: 'video' | 'radio',
    el: HTMLMediaElement | null,
    label: string,
    autoAttach?: boolean
  ) => void;
  liveRecStatus?: LiveRecStatus;
  onStartMixRecord?: () => void;
  onStartTabRecord?: () => void;
  onStopLiveRecord?: () => void;
  onToggleMicPassthrough?: (deviceId?: string) => void;
}

const PROVIDER_TABS: Array<{ id: ProviderTab; label: string; defaultQuery: string }> = [
  { id: 'curated', label: 'Curated Quotes', defaultQuery: '' },
  { id: 'favorites', label: '★ Favorites', defaultQuery: '' },
  { id: 'youtube', label: 'YouTube', defaultQuery: 'historic speech' },
  { id: 'archive', label: 'Internet Archive', defaultQuery: 'kennedy speech' },
  { id: 'nasa', label: 'NASA Media', defaultQuery: 'apollo 11' },
  { id: 'wikimedia', label: 'Wikimedia', defaultQuery: 'speech' },
  { id: 'librivox', label: 'LibriVox', defaultQuery: 'meditations' },
];

const QUOTE_CATEGORIES: Array<{ id: 'all' | QuoteCategory; label: string }> = [
  { id: 'all', label: 'All Topics' },
  { id: 'political', label: 'Political' },
  { id: 'movies', label: 'Movies' },
  { id: 'cosmos', label: 'Cosmos & NASA' },
];

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export const SourceStudioTabs: React.FC<SourceStudioTabsProps> = ({
  activeTab,
  onTabChange,
  themeLight,
  fm1Active,
  onTuneFm1Stream,
  onCaptureStreamToEditor,
  onSendVideoCuesToDeck,
  onSendYoutubeCuesToDeck,
  onCaptureAudioBufferToEditor,
  audioContext,
  ensureAudioContext,
  outputDeviceId,
  onOutputDeviceChange,
  outputDeviceError = '',
  supportsOutputRouting = false,
  inputDevices = [],
  outputDevices = [],
  selectedInputId = '',
  onSelectedInputChange,
  onRefreshDevices,
  onUnlockDevices,
  onLiveMediaElementChange,
  liveRecStatus,
  onStartMixRecord,
  onStartTabRecord,
  onStopLiveRecord,
  onToggleMicPassthrough,
}) => {
  const captureMeterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveRecStatusRef = useRef(liveRecStatus);
  liveRecStatusRef.current = liveRecStatus;

  useEffect(() => {
    if (activeTab !== 'capture') return;
    let raf = 0;
    const draw = () => {
      const canvas = captureMeterCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const styles = getComputedStyle(document.documentElement);
          const colBg = styles.getPropertyValue('--bg').trim() || '#000';
          const colTrack = styles.getPropertyValue('--track').trim() || '#333';
          const colAccent = styles.getPropertyValue('--accent').trim() || '#f26522';
          const colDim = styles.getPropertyValue('--dim').trim() || '#888';

          ctx.fillStyle = colBg;
          ctx.fillRect(0, 0, w, h);

          const status = liveRecStatusRef.current;
          const analyser = status?.mode ? status.getAnalyser() : null;
          if (analyser) {
            const buf = new Uint8Array(analyser.frequencyBinCount);
            analyser.getByteTimeDomainData(buf);
            let peak = 0;
            ctx.strokeStyle = colAccent;
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let i = 0; i < buf.length; i++) {
              const v = (buf[i] - 128) / 128;
              const av = Math.abs(v);
              if (av > peak) peak = av;
              const x = (i / (buf.length - 1)) * w;
              const y = h / 2 + v * (h * 0.42);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();

            const barW = Math.min(1, peak * 1.8) * w;
            ctx.fillStyle = colAccent;
            ctx.globalAlpha = 0.28;
            ctx.fillRect(0, h - 8, barW, 8);
            ctx.globalAlpha = 1;
          } else {
            ctx.strokeStyle = colTrack;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(0, h / 2);
            ctx.lineTo(w, h / 2);
            ctx.stroke();
            ctx.fillStyle = colDim;
            ctx.font = '600 11px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('PRESS REC TAB OR REC MIX TO MONITOR & CAPTURE', w / 2, h / 2 - 10);
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [activeTab]);

  // --- Tab 1: Archive & Video Quotes ---
  const [providerTab, setProviderTab] = useState<ProviderTab>('curated');
  const [quoteCategory, setQuoteCategory] = useState<'all' | QuoteCategory>('all');
  const [archiveQuery, setArchiveQuery] = useState('');
  const [providerResults, setProviderResults] = useState<Partial<Record<ArchiveSource, QuoteItem[]>>>({});
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  const [favoriteQuotes, setFavoriteQuotes] = useState<QuoteItem[]>(() => {
    try {
      const savedQuotes = localStorage.getItem('rtd-favorite-quotes-v1');
      if (savedQuotes) {
        const parsed = JSON.parse(savedQuotes);
        if (Array.isArray(parsed)) return parsed;
      }
      const savedIds = localStorage.getItem('rtd-favorite-quote-ids');
      if (savedIds) {
        const ids = JSON.parse(savedIds) as string[];
        if (Array.isArray(ids)) {
          return CURATED_QUOTES.filter((q) => ids.includes(q.id));
        }
      }
    } catch {}
    return [];
  });

  const favoriteIds = favoriteQuotes.map((q) => q.id);

  useEffect(() => {
    try {
      localStorage.setItem('rtd-favorite-quotes-v1', JSON.stringify(favoriteQuotes));
      localStorage.setItem('rtd-favorite-quote-ids', JSON.stringify(favoriteQuotes.map((q) => q.id)));
    } catch {}
  }, [favoriteQuotes]);

  const toggleFavorite = (item: QuoteItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setFavoriteQuotes((prev) =>
      prev.some((q) => q.id === item.id) ? prev.filter((q) => q.id !== item.id) : [...prev, item]
    );
  };

  const getCueStorageKey = (item: QuoteItem) =>
    `rtd-cues-${item.id || item.externalId || item.videoUrl || item.audioUrl || item.title}`;

  const [selectedQuote, setSelectedQuote] = useState<QuoteItem>(CURATED_QUOTES[0]);
  const [resolvingMedia, setResolvingMedia] = useState(false);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [currentMediaTime, setCurrentMediaTime] = useState(0);
  const [ytEmbedStart, setYtEmbedStart] = useState(0);
  const [ytEmbedAutoplay, setYtEmbedAutoplay] = useState(false);
  const [ytEmbedSeq, setYtEmbedSeq] = useState(0);

  const [cuePoints, setCuePoints] = useState<(number | null)[]>(() => {
    try {
      const saved = localStorage.getItem(getCueStorageKey(CURATED_QUOTES[0]));
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length === 8) return parsed;
      }
    } catch {}
    return [
      CURATED_QUOTES[0].startSec > 0 ? CURATED_QUOTES[0].startSec : 0,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ];
  });
  const [activeCueIdx, setActiveCueIdx] = useState<number>(0);
  const [cueTimeDraft, setCueTimeDraft] = useState<string>(() =>
    String(Number((cuePoints[0] ?? 0).toFixed(1)))
  );

  useEffect(() => {
    setCueTimeDraft(String(Number((cuePoints[activeCueIdx] ?? 0).toFixed(1))));
  }, [activeCueIdx, cuePoints]);

  useEffect(() => {
    if (!selectedQuote) return;
    try {
      localStorage.setItem(getCueStorageKey(selectedQuote), JSON.stringify(cuePoints));
    } catch {}
  }, [cuePoints, selectedQuote]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const quoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(CURATED_QUOTES[0].startSec || 0);

  const applyInitialCuesForQuote = (item: QuoteItem, dur = 0) => {
    const key = getCueStorageKey(item);
    try {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length === 8) {
          setCuePoints(parsed);
          setActiveCueIdx(0);
          return;
        }
      }
    } catch {}

    const quoteTs = item.startSec > 0 ? item.startSec : 0;
    const next: (number | null)[] = [quoteTs, null, null, null, null, null, null, null];
    if (dur > 8) {
      const base = quoteTs > 0 && quoteTs < dur - 5 ? quoteTs : 0;
      const step = Math.max(2, (dur - base) / 8);
      for (let i = 1; i < 8; i++) {
        next[i] = Math.round(base + step * i);
      }
    }
    setCuePoints(next);
    setActiveCueIdx(0);
  };

  const rawVisibleQuotes: QuoteItem[] =
    providerTab === 'favorites'
      ? favoriteQuotes
      : providerTab === 'curated'
      ? quoteCategory === 'all'
        ? CURATED_QUOTES
        : CURATED_QUOTES.filter((q) => q.category === quoteCategory)
      : providerResults[providerTab] || [];

  const visibleQuotes: QuoteItem[] = Array.from(
    new Map(rawVisibleQuotes.map((q) => [q.id, q])).values()
  );

  const getActiveMediaEl = (): HTMLMediaElement | null => {
    return selectedQuote.videoUrl ? videoRef.current : quoteAudioRef.current;
  };

  const jumpToTimestamp = (sec: number, autoPlay = true) => {
    if (selectedQuote.source === 'youtube') {
      setYtEmbedStart(Math.max(0, Math.floor(sec)));
      setYtEmbedAutoplay(autoPlay);
      setYtEmbedSeq((n) => n + 1);
      setCurrentMediaTime(Math.max(0, sec));
      return;
    }
    const el = getActiveMediaEl();
    if (!el) return;
    if (el.readyState >= 1) {
      el.currentTime = sec;
      if (autoPlay) void el.play().catch(() => {});
    } else {
      pendingSeekRef.current = sec;
      if (autoPlay) void el.play().catch(() => {});
    }
    setCurrentMediaTime(sec);
  };

  const resolveAndLoadQuote = async (item: QuoteItem, autoPlay = false) => {
    setSelectedQuote(item);
    setMediaDuration(0);
    setCurrentMediaTime(item.startSec || 0);
    pendingSeekRef.current = item.startSec > 0 ? item.startSec : 0;
    applyInitialCuesForQuote(item, 0);

    if (item.source === 'youtube') {
      setYtEmbedStart(Math.max(0, Math.floor(item.startSec || 0)));
      setYtEmbedAutoplay(autoPlay);
      setYtEmbedSeq((n) => n + 1);
      return;
    }

    let resolvedVideo = item.videoUrl;
    let resolvedAudio = item.audioUrl;

    if (!resolvedVideo && !resolvedAudio) {
      setResolvingMedia(true);
      try {
        const res = await fetch(
          `/api/quotes/resolve?source=${encodeURIComponent(item.source)}&id=${encodeURIComponent(item.externalId)}`
        );
        if (res.ok) {
          const data = (await res.json()) as { videoUrl?: string; audioUrl?: string };
          resolvedVideo = data.videoUrl;
          resolvedAudio = data.audioUrl;
          const updated: QuoteItem = { ...item, videoUrl: resolvedVideo, audioUrl: resolvedAudio };
          setSelectedQuote(updated);
          if (item.source in providerResults) {
            setProviderResults((prev) => ({
              ...prev,
              [item.source]: (prev[item.source] || []).map((x) => (x.id === item.id ? updated : x)),
            }));
          }
        }
      } finally {
        setResolvingMedia(false);
      }
    }

    if (autoPlay) {
      setTimeout(() => {
        const el = resolvedVideo ? videoRef.current : quoteAudioRef.current;
        if (el) void el.play().catch(() => {});
      }, 120);
    }
  };

  const runProviderSearch = async (source: ArchiveSource, queryText: string) => {
    const q = queryText.trim();
    if (!q) return;
    setSearching(true);
    setSearchError('');
    try {
      const res = await fetch(
        `/api/quotes/search?source=${encodeURIComponent(source)}&q=${encodeURIComponent(q)}`
      );
      const data = (await res.json()) as { items?: QuoteItem[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Archive search failed');
      const items = Array.from(
        new Map(
          (data.items || []).map((it) => [
            it.id,
            {
              ...it,
              category: 'political' as QuoteCategory,
            },
          ])
        ).values()
      );
      setProviderResults((prev) => ({ ...prev, [source]: items }));
      if (items[0]) {
        void resolveAndLoadQuote(items[0], false);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleSelectProviderTab = (tab: ProviderTab) => {
    setProviderTab(tab);
    setSearchError('');
    if (tab !== 'curated' && tab !== 'favorites' && !providerResults[tab]?.length) {
      const cfg = PROVIDER_TABS.find((t) => t.id === tab);
      const q = archiveQuery.trim() || cfg?.defaultQuery || 'speech';
      if (!archiveQuery.trim()) setArchiveQuery(q);
      void runProviderSearch(tab as ArchiveSource, q);
    }
  };

  const handlePickRandomQuote = () => {
    if (!visibleQuotes.length) return;
    const pool =
      visibleQuotes.length > 1
        ? visibleQuotes.filter((q) => q.id !== selectedQuote.id)
        : visibleQuotes;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick) void resolveAndLoadQuote(pick, true);
  };

  const handleAutoCueEight = () => {
    const el = getActiveMediaEl();
    const dur = (el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : mediaDuration) || 120;
    const start = selectedQuote.startSec > 0 && selectedQuote.startSec < dur - 8 ? selectedQuote.startSec : 0;
    const span = Math.max(8, dur - start);
    const step = span / 8;
    const next = Array.from({ length: 8 }, (_, idx) => Math.round(start + idx * step));
    setCuePoints(next);
    setActiveCueIdx(0);
    jumpToTimestamp(next[0], true);
  };

  const handleCuePadClick = (idx: number, e: React.MouseEvent) => {
    const el = getActiveMediaEl();
    const nowTime = el && Number.isFinite(el.currentTime) ? Math.floor(el.currentTime) : Math.floor(currentMediaTime);
    const existing = cuePoints[idx];

    if (e.shiftKey || existing === null) {
      setCuePoints((prev) => {
        const copy = [...prev];
        copy[idx] = nowTime;
        return copy;
      });
      setActiveCueIdx(idx);
      return;
    }

    setActiveCueIdx(idx);
    jumpToTimestamp(existing, true);
  };

  const handleMarkNextCue = () => {
    const el = getActiveMediaEl();
    const nowTime = el && Number.isFinite(el.currentTime) ? Math.floor(el.currentTime) : Math.floor(currentMediaTime);
    const emptyIdx = cuePoints.findIndex((c) => c === null);
    const targetIdx = emptyIdx >= 0 ? emptyIdx : activeCueIdx;
    setCuePoints((prev) => {
      const copy = [...prev];
      copy[targetIdx] = nowTime;
      return copy;
    });
    setActiveCueIdx(targetIdx);
  };

  const handleClearCues = () => {
    const base = selectedQuote.startSec > 0 ? selectedQuote.startSec : 0;
    setCuePoints([base, null, null, null, null, null, null, null]);
    setActiveCueIdx(0);
  };

  // --- Tab 2: Talk Radio + Globe ---
  const [talkQuery, setTalkQuery] = useState('');
  const [talkLanguage, setTalkLanguage] = useState('All');
  const [liveStations, setLiveStations] = useState<TalkStation[]>([]);
  const [searchingLiveRadio, setSearchingLiveRadio] = useState(false);
  const [liveRadioError, setLiveRadioError] = useState('');
  const [selectedStation, setSelectedStation] = useState<TalkStation>(TALK_STATIONS[3]);
  const [selectionSeq, setSelectionSeq] = useState(0);
  const [autoOrbit, setAutoOrbit] = useState(false);
  const [previewStationId, setPreviewStationId] = useState<string | null>(null);
  const radioPreviewRef = useRef<HTMLAudioElement | null>(null);

  const allTalkStations = React.useMemo(() => {
    const seen = new Set<string>();
    const combined: TalkStation[] = [];
    for (const st of [...TALK_STATIONS, ...liveStations]) {
      if (seen.has(st.url)) continue;
      seen.add(st.url);
      combined.push(st);
    }
    return combined;
  }, [liveStations]);

  const availableLanguages = React.useMemo(() => {
    const set = new Set<string>();
    for (const st of allTalkStations) {
      if (st.language) set.add(st.language);
    }
    return Array.from(set).sort();
  }, [allTalkStations]);

  const filteredTalk = allTalkStations.filter((st) => {
    if (talkLanguage === 'Asian') {
      if (!st.language || !ASIAN_LANGUAGES.has(st.language)) return false;
    } else if (talkLanguage !== 'All') {
      if ((st.language || '').toLowerCase() !== talkLanguage.toLowerCase()) return false;
    }
    const q = talkQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      st.title.toLowerCase().includes(q) ||
      st.city.toLowerCase().includes(q) ||
      st.country.toLowerCase().includes(q) ||
      st.countryCode.toLowerCase().includes(q) ||
      (st.language || '').toLowerCase().includes(q)
    );
  });

  const handleSearchLiveRadio = async () => {
    setSearchingLiveRadio(true);
    setLiveRadioError('');
    try {
      const langParam =
        talkLanguage === 'All' || talkLanguage === 'Asian' ? '' : talkLanguage.toLowerCase();
      const params = new URLSearchParams({
        tag: 'talk',
        limit: '24',
      });
      if (langParam) params.set('language', langParam);
      if (talkQuery.trim()) params.set('q', talkQuery.trim());
      const res = await fetch(`/api/radio-search?${params.toString()}`);
      const data = (await res.json()) as { stations?: TalkStation[]; error?: string };
      if (!res.ok) {
        setLiveRadioError(data.error || 'Could not search live directory.');
        return;
      }
      const incoming = data.stations || [];
      if (incoming.length === 0) {
        setLiveRadioError('No live streams found for that filter. Try another language or term.');
        return;
      }
      setLiveStations((prev) => {
        const seen = new Set(prev.map((p) => p.url));
        const next = [...prev];
        for (const s of incoming) {
          if (!seen.has(s.url)) {
            seen.add(s.url);
            next.unshift(s);
          }
        }
        return next.slice(0, 80);
      });
      setSelectedStation(incoming[0]);
      setSelectionSeq((n) => n + 1);
    } catch {
      setLiveRadioError('Network error searching live radio directory.');
    } finally {
      setSearchingLiveRadio(false);
    }
  };

  const handleSelectTalk = (st: TalkStation, sendToFm1 = true) => {
    setSelectedStation(st);
    setSelectionSeq((n) => n + 1);
    const relayed = `/api/radio-stream?url=${encodeURIComponent(st.url)}`;
    if (sendToFm1 && fm1Active) {
      onTuneFm1Stream(relayed, `${st.title} (${st.city})`);
    }
  };

  const handleRandomTalk = () => {
    const sourcePool = filteredTalk.length > 1 ? filteredTalk : allTalkStations;
    const pool = sourcePool.filter((s) => s.id !== selectedStation.id);
    const pick = pool[Math.floor(Math.random() * pool.length)] || allTalkStations[0];
    handleSelectTalk(pick, true);
  };

  const toggleStationPreview = (st: TalkStation) => {
    const audio = radioPreviewRef.current;
    if (!audio) return;
    if (previewStationId === st.id) {
      audio.pause();
      setPreviewStationId(null);
      return;
    }
    setSelectedStation(st);
    setSelectionSeq((n) => n + 1);
    audio.src = `/api/radio-stream?url=${encodeURIComponent(st.url)}`;
    onLiveMediaElementChange?.('radio', audio, `${st.title} (${st.city})`, true);
    audio.play().then(() => setPreviewStationId(st.id)).catch(() => setPreviewStationId(null));
  };

  useEffect(() => {
    if (activeTab !== 'quotes' || selectedQuote.source === 'youtube') {
      onLiveMediaElementChange?.('video', null, '', false);
      return;
    }
    const el = selectedQuote.videoUrl
      ? videoRef.current
      : selectedQuote.audioUrl
      ? quoteAudioRef.current
      : null;
    onLiveMediaElementChange?.('video', el, el ? selectedQuote.title : '', false);
  }, [activeTab, selectedQuote.id, selectedQuote.source, selectedQuote.videoUrl, selectedQuote.audioUrl, selectedQuote.title]);

  useEffect(() => {
    if (activeTab !== 'talk') {
      onLiveMediaElementChange?.('radio', null, '', false);
      return;
    }
    const el = radioPreviewRef.current;
    onLiveMediaElementChange?.('radio', el, `${selectedStation.title} (${selectedStation.city})`, false);
  }, [activeTab, selectedStation.id, selectedStation.title, selectedStation.city]);

  // --- Tab 3: USB & Audio Input (device lists lifted to App for live devicechange sync) ---
  const [inputActive, setInputActive] = useState(false);
  const [monitorInput, setMonitorInput] = useState(false);
  const [recordingInput, setRecordingInput] = useState(false);
  const [inputError, setInputError] = useState('');
  const [recordElapsed, setRecordElapsed] = useState(0);

  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const inputMeterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recordedChunksRef = useRef<Float32Array[]>([]);
  const recordProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const isRecordingRef = useRef(false);

  const refreshDevices = async () => {
    onRefreshDevices?.();
  };

  const stopAudioInput = () => {
    isRecordingRef.current = false;
    setRecordingInput(false);
    recordProcessorRef.current?.disconnect();
    recordProcessorRef.current = null;
    micSourceRef.current?.disconnect();
    micSourceRef.current = null;
    monitorGainRef.current?.disconnect();
    monitorGainRef.current = null;
    analyserRef.current?.disconnect();
    analyserRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    setInputActive(false);
  };

  const startAudioInput = async () => {
    setInputError('');
    try {
      const ac = await ensureAudioContext();
      await ac.resume();
      const constraints: MediaStreamConstraints = {
        audio: selectedInputId
          ? {
              deviceId: { exact: selectedInputId },
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            }
          : {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      micStreamRef.current = stream;

      const source = ac.createMediaStreamSource(stream);
      const analyser = ac.createAnalyser();
      analyser.fftSize = 1024;
      const monGain = ac.createGain();
      monGain.gain.value = monitorInput ? 1 : 0;

      const processor = ac.createScriptProcessor(2048, 1, 1);
      const silentGain = ac.createGain();
      silentGain.gain.value = 0;

      processor.onaudioprocess = (ev) => {
        if (!isRecordingRef.current) return;
        const ch = ev.inputBuffer.getChannelData(0);
        recordedChunksRef.current.push(new Float32Array(ch));
      };

      source.connect(analyser);
      source.connect(monGain).connect(ac.destination);
      source.connect(processor).connect(silentGain).connect(ac.destination);

      micSourceRef.current = source;
      analyserRef.current = analyser;
      monitorGainRef.current = monGain;
      recordProcessorRef.current = processor;
      setInputActive(true);
      await refreshDevices();
    } catch (err) {
      setInputError(err instanceof Error ? err.message : 'Microphone or USB audio input unavailable');
    }
  };

  useEffect(() => {
    if (monitorGainRef.current && audioContext) {
      monitorGainRef.current.gain.setTargetAtTime(monitorInput ? 1 : 0, audioContext.currentTime, 0.02);
    }
  }, [monitorInput, audioContext]);

  useEffect(() => {
    if (!inputActive) return;
    let raf = 0;
    const draw = () => {
      const canvas = inputMeterCanvasRef.current;
      const analyser = analyserRef.current;
      if (canvas && analyser) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const cs = getComputedStyle(document.documentElement);
          const bg = cs.getPropertyValue('--bg').trim() || '#f1efe9';
          const text = cs.getPropertyValue('--text').trim() || '#111111';
          const accent = cs.getPropertyValue('--accent').trim() || '#ff5a0a';

          const data = new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(data);
          ctx.fillStyle = bg;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.strokeStyle = isRecordingRef.current ? accent : text;
          ctx.lineWidth = 2;
          ctx.beginPath();
          const step = Math.max(1, Math.floor(data.length / canvas.width));
          for (let x = 0; x < canvas.width; x++) {
            const v = data[x * step] || 0;
            const y = canvas.height / 2 + v * (canvas.height * 0.42);
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [inputActive, themeLight]);

  const finishInputRecording = () => {
    isRecordingRef.current = false;
    setRecordingInput(false);
    const chunks = recordedChunksRef.current;
    if (!chunks.length || !audioContext) return;
    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const buf = audioContext.createBuffer(1, totalLen, audioContext.sampleRate);
    const out = buf.getChannelData(0);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    const devLabel = inputDevices.find((d) => d.deviceId === selectedInputId)?.label || 'USB Audio In';
    onCaptureAudioBufferToEditor(buf, devLabel);
  };

  useEffect(() => {
    if (!recordingInput) return;
    const started = performance.now();
    const id = setInterval(() => {
      const secs = (performance.now() - started) / 1000;
      setRecordElapsed(secs);
      if (secs >= 20) finishInputRecording();
    }, 100);
    return () => clearInterval(id);
  }, [recordingInput]);

  const startInputRecording = () => {
    if (!inputActive) return;
    recordedChunksRef.current = [];
    setRecordElapsed(0);
    isRecordingRef.current = true;
    setRecordingInput(true);
  };

  useEffect(() => {
    return () => {
      stopAudioInput();
    };
  }, []);

  const activeMediaUrl = selectedQuote.audioUrl || selectedQuote.videoUrl;
  const activeCueStartSec = cuePoints[activeCueIdx] ?? selectedQuote.startSec ?? 0;

  return (
    <section
      id="sources"
      className="bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] overflow-hidden flex flex-col"
    >
      {/* Top Library Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[var(--outline)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center gap-1 p-0.5 bg-[var(--bg)] border border-[var(--outline)] rounded-[2px]">
          <button
            type="button"
            onClick={() => onTabChange('quotes')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'quotes'
                ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                : 'text-[var(--dim)] hover:text-[var(--text)]'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            Archive &amp; Quotes
          </button>
          <button
            type="button"
            onClick={() => onTabChange('talk')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'talk'
                ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                : 'text-[var(--dim)] hover:text-[var(--text)]'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            Talk Radio Globe
          </button>
          <button
            type="button"
            onClick={() => onTabChange('input')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'input'
                ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                : 'text-[var(--dim)] hover:text-[var(--text)]'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            USB Audio In
          </button>
          <button
            type="button"
            onClick={() => onTabChange('capture')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'capture'
                ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                : 'text-[var(--dim)] hover:text-[var(--text)]'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            Browser / Tab Rec
            {liveRecStatus?.mode && (
              <span className="w-2 h-2 rounded-full bg-current animate-pulse" aria-hidden="true" />
            )}
          </button>
        </div>

        <span className="text-xs text-[var(--dim)] font-mono-num whitespace-nowrap">
          {activeTab === 'quotes' && `${visibleQuotes.length} items · 8-cue quote browser`}
          {activeTab === 'talk' && `${TALK_STATIONS.length} Talk-tagged stations`}
          {activeTab === 'input' && (inputActive ? 'Live input active' : 'Hardware audio bridge')}
          {activeTab === 'capture' &&
            (liveRecStatus?.mode
              ? `Recording ${liveRecStatus.mode === 'tab' ? 'tab' : 'mix'} · ${formatTime(liveRecStatus.elapsedSec)}`
              : 'Real-time stereo PCM capture')}
        </span>
      </div>

      {/* TAB 1: ARCHIVE & VIDEO QUOTES */}
      {activeTab === 'quotes' && (
        <div className="p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-0.5 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px]">
              {PROVIDER_TABS.map((pt) => (
                <button
                  key={pt.id}
                  type="button"
                  onClick={() => handleSelectProviderTab(pt.id)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    providerTab === pt.id
                      ? 'bg-[var(--text)] text-[var(--bg)]'
                      : 'text-[var(--dim)] hover:text-[var(--text)]'
                  }`}
                >
                  {pt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={!visibleQuotes.length}
              onClick={handlePickRandomQuote}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Shuffle className="w-3.5 h-3.5 text-[var(--accent)]" />
              Pick Random
            </button>
          </div>

          {providerTab === 'curated' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {QUOTE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setQuoteCategory(cat.id);
                    const pool =
                      cat.id === 'all'
                        ? CURATED_QUOTES
                        : CURATED_QUOTES.filter((q) => q.category === cat.id);
                    if (pool[0]) void resolveAndLoadQuote(pool[0], false);
                  }}
                  className={`px-3 py-1 text-xs font-bold rounded-[2px] border transition-colors whitespace-nowrap cursor-pointer ${
                    quoteCategory === cat.id
                      ? 'bg-[var(--raised)] border-[var(--accent)] text-[var(--accent)]'
                      : 'bg-[var(--surface)] border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          ) : providerTab === 'favorites' ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-xs text-[var(--dim)]">
              <span>
                Showing <strong className="text-[var(--text)]">{favoriteQuotes.length}</strong> starred favorite
                {favoriteQuotes.length === 1 ? '' : 's'} (saved across sessions). Click ★ on any quote or video to add or remove.
              </span>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runProviderSearch(providerTab as ArchiveSource, archiveQuery);
              }}
              className="flex flex-wrap sm:flex-nowrap items-center gap-2"
            >
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-[var(--dim)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={archiveQuery}
                  onChange={(e) => setArchiveQuery(e.target.value)}
                  placeholder={`Search ${PROVIDER_TABS.find((p) => p.id === providerTab)?.label}...`}
                  className="w-full pl-8 pr-3 py-2 text-xs bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-[var(--text)] placeholder:text-[var(--dim)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="px-4 py-2 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                {searching ? 'Searching...' : 'Search'}
              </button>
            </form>
          )}

          {searchError && (
            <div className="text-xs text-[var(--bad)] bg-[var(--surface)] border border-[var(--bad)] rounded-[2px] px-3 py-2">
              {searchError}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Quote List */}
            <div className="lg:col-span-5 max-h-[430px] overflow-y-auto border border-[var(--outline)] rounded-[2px] divide-y divide-[var(--track)] bg-[var(--surface)]">
              {visibleQuotes.map((item) => {
                const active = selectedQuote.id === item.id;
                const isFav = favoriteIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    onClick={() => void resolveAndLoadQuote(item, false)}
                    className={`w-full text-left px-3.5 py-3 transition-colors cursor-pointer flex items-start justify-between gap-2 ${
                      active ? 'bg-[var(--raised)]' : 'hover:bg-[var(--bg)]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                      {item.source === 'youtube' && item.thumbnailUrl && (
                        <img
                          src={item.thumbnailUrl}
                          alt=""
                          loading="lazy"
                          className="w-16 h-10 object-cover rounded-[2px] border border-[var(--outline)] shrink-0 mt-0.5 bg-black"
                        />
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <span
                            className={`text-sm font-bold truncate ${
                              active ? 'text-[var(--accent)]' : 'text-[var(--text)]'
                            }`}
                          >
                            {item.title}
                          </span>
                          <span className="text-[11px] font-mono-num text-[var(--dim)] shrink-0">
                            {item.source.toUpperCase()}
                            {item.startSec > 0 ? ` · @${formatTime(item.startSec)}` : ''}
                          </span>
                        </div>
                        <div className="text-xs text-[var(--dim)] mt-0.5 truncate">
                          {item.speaker}
                          {item.year ? ` · ${item.year}` : ''}
                        </div>
                        <p className="text-xs text-[var(--text)] mt-1 line-clamp-2 italic">&quot;{item.quoteText}&quot;</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => toggleFavorite(item, e)}
                      title={isFav ? 'Remove from favorites' : 'Mark as favorite'}
                      className="p-1.5 text-[var(--dim)] hover:text-[var(--accent)] shrink-0 cursor-pointer"
                    >
                      <Star className={`w-4 h-4 ${isFav ? 'fill-[var(--accent)] text-[var(--accent)]' : ''}`} />
                    </button>
                  </div>
                );
              })}
              {visibleQuotes.length === 0 && !searching && (
                <div className="p-6 text-center text-sm text-[var(--dim)]">
                  No recordings found for this query. Try another keyword or Pick Random.
                </div>
              )}
              {searching && (
                <div className="p-6 text-center text-sm text-[var(--dim)]">
                  Querying {PROVIDER_TABS.find((p) => p.id === providerTab)?.label}...
                </div>
              )}
            </div>

            {/* Active Video / Audio Player + 8 Cue Points */}
            <div className="lg:col-span-7 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-3.5 flex flex-col gap-3">
              <div className="aspect-video w-full bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] overflow-hidden flex items-center justify-center relative">
                {selectedQuote.source === 'youtube' ? (
                  <iframe
                    key={`${selectedQuote.externalId}-${ytEmbedSeq}`}
                    src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(selectedQuote.externalId)}?start=${ytEmbedStart}&autoplay=${ytEmbedAutoplay ? 1 : 0}&rel=0`}
                    title={selectedQuote.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    className="w-full h-full border-0 bg-black"
                  />
                ) : resolvingMedia ? (
                  <div className="text-xs text-[var(--dim)]">Resolving archive media stream...</div>
                ) : selectedQuote.videoUrl ? (
                  <video
                    ref={videoRef}
                    key={selectedQuote.videoUrl}
                    src={`/api/media-proxy?url=${encodeURIComponent(selectedQuote.videoUrl)}`}
                    controls
                    playsInline
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      const dur = Number.isFinite(v.duration) ? v.duration : 0;
                      setMediaDuration(dur);
                      applyInitialCuesForQuote(selectedQuote, dur);
                      if (pendingSeekRef.current !== null && dur > 0) {
                        v.currentTime = Math.min(pendingSeekRef.current, Math.max(0, dur - 1));
                        pendingSeekRef.current = null;
                      }
                    }}
                    onPlay={(e) =>
                      onLiveMediaElementChange?.('video', e.currentTarget, selectedQuote.title, true)
                    }
                    onTimeUpdate={(e) => setCurrentMediaTime(e.currentTarget.currentTime)}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : selectedQuote.audioUrl ? (
                  <div className="w-full h-full flex flex-col items-center justify-center p-4 gap-3 text-center">
                    <Waves className="w-8 h-8 text-[var(--accent)]" />
                    <div className="text-xs font-bold text-[var(--text)] max-w-xs">{selectedQuote.title}</div>
                    <audio
                      ref={quoteAudioRef}
                      key={selectedQuote.audioUrl}
                      src={`/api/media-proxy?url=${encodeURIComponent(selectedQuote.audioUrl)}`}
                      controls
                      onLoadedMetadata={(e) => {
                        const a = e.currentTarget;
                        const dur = Number.isFinite(a.duration) ? a.duration : 0;
                        setMediaDuration(dur);
                        applyInitialCuesForQuote(selectedQuote, dur);
                        if (pendingSeekRef.current !== null && dur > 0) {
                          a.currentTime = Math.min(pendingSeekRef.current, Math.max(0, dur - 1));
                          pendingSeekRef.current = null;
                        }
                      }}
                      onPlay={(e) =>
                        onLiveMediaElementChange?.('video', e.currentTarget, selectedQuote.title, true)
                      }
                      onTimeUpdate={(e) => setCurrentMediaTime(e.currentTarget.currentTime)}
                      className="w-full max-w-sm"
                    />
                  </div>
                ) : (
                  <div className="text-xs text-[var(--dim)] px-4 text-center">
                    Select an item to preview video or spoken-word audio.
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => toggleFavorite(selectedQuote, e)}
                    title={favoriteIds.includes(selectedQuote.id) ? 'Remove from favorites' : 'Mark as favorite'}
                    className="p-1 text-[var(--dim)] hover:text-[var(--accent)] shrink-0 cursor-pointer"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        favoriteIds.includes(selectedQuote.id) ? 'fill-[var(--accent)] text-[var(--accent)]' : ''
                      }`}
                    />
                  </button>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-[var(--text)] truncate">{selectedQuote.title}</h3>
                    <p className="text-xs text-[var(--dim)]">
                      {selectedQuote.speaker} ·{' '}
                      <a
                        href={selectedQuote.pageUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2 hover:text-[var(--text)]"
                      >
                        Source page
                      </a>
                    </p>
                  </div>
                </div>
                <span className="text-xs font-mono-num font-bold text-[var(--accent)] shrink-0">
                  {formatTime(currentMediaTime)}
                  {mediaDuration > 0 ? ` / ${formatTime(mediaDuration)}` : ''}
                </span>
              </div>

              {/* 8 Cue Points Bar + Auto-Cue */}
              <div className="border-t border-[var(--outline)] pt-3 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text)]">
                    8 Cue Points <span className="text-[var(--dim)] font-normal">(Click to jump · Shift+Click to set)</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleMarkNextCue}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
                    >
                      <BookmarkPlus className="w-3 h-3 text-[var(--accent)]" />
                      Mark Now
                    </button>
                    <button
                      type="button"
                      onClick={handleAutoCueEight}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
                    >
                      Auto-Cue 8
                    </button>
                    <button
                      type="button"
                      onClick={handleClearCues}
                      title="Reset cue points"
                      className="p-1 rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={
                        (selectedQuote.source === 'youtube' ? !selectedQuote.externalId : !activeMediaUrl) ||
                        resolvingMedia ||
                        cuePoints.every((c) => c === null)
                      }
                      onClick={() => {
                        if (selectedQuote.source === 'youtube') {
                          onSendYoutubeCuesToDeck?.(
                            selectedQuote.externalId,
                            selectedQuote.title,
                            cuePoints
                          );
                          return;
                        }
                        if (!activeMediaUrl) return;
                        onSendVideoCuesToDeck?.(activeMediaUrl, selectedQuote.title, cuePoints);
                      }}
                      title="Send all marked cue points onto the Tape Deck pads 1–8"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                    >
                      Send{' '}
                      {(() => {
                        const count = cuePoints.filter((c) => c !== null).length;
                        return count > 0 ? `${count} Cues` : 'Cues';
                      })()}{' '}
                      to Deck
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                  {cuePoints.map((ts, idx) => {
                    const isActive = activeCueIdx === idx;
                    const isQuoteAuto = idx === 0 && selectedQuote.startSec > 0 && ts === selectedQuote.startSec;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={(e) => handleCuePadClick(idx, e)}
                        className={`px-2 py-1.5 rounded-[2px] border text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[var(--raised)] border-[var(--accent)] text-[var(--text)]'
                            : ts !== null
                            ? 'bg-[var(--bg)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
                            : 'bg-[var(--surface)] border-[var(--track)] text-[var(--dim)] hover:border-[var(--outline)]'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono-num font-bold">
                          <span className={isActive ? 'text-[var(--accent)]' : 'text-[var(--dim)]'}>{idx + 1}</span>
                          {isQuoteAuto && <span className="text-[var(--accent)]">AUTO</span>}
                        </div>
                        <div className="text-xs font-mono-num font-bold mt-0.5 truncate">
                          {ts !== null ? formatTime(ts) : '--:--'}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Active Cue Time Editor */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] p-2 text-xs mt-1">
                  <span className="font-bold text-[var(--text)]">
                    Edit Cue {activeCueIdx + 1} Time:
                  </span>
                  <div className="flex items-center gap-1.5 font-mono-num">
                    <button
                      type="button"
                      onClick={() => {
                        const cur = cuePoints[activeCueIdx] ?? 0;
                        const next = Math.max(0, cur - 5);
                        setCuePoints((p) => {
                          const c = [...p];
                          c[activeCueIdx] = Number(next.toFixed(2));
                          return c;
                        });
                        jumpToTimestamp(next, false);
                      }}
                      className="px-3.5 py-2 text-sm font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] hover:border-[var(--accent)] cursor-pointer"
                    >
                      -5s
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cur = cuePoints[activeCueIdx] ?? 0;
                        const next = Math.max(0, cur - 1);
                        setCuePoints((p) => {
                          const c = [...p];
                          c[activeCueIdx] = Number(next.toFixed(2));
                          return c;
                        });
                        jumpToTimestamp(next, false);
                      }}
                      className="px-3.5 py-2 text-sm font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] hover:border-[var(--accent)] cursor-pointer"
                    >
                      -1s
                    </button>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max={mediaDuration || 3600}
                      value={cueTimeDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setCueTimeDraft(raw);
                        const val = parseFloat(raw);
                        if (!isNaN(val) && val >= 0) {
                          setCuePoints((p) => {
                            const c = [...p];
                            c[activeCueIdx] = Number(val.toFixed(2));
                            return c;
                          });
                        }
                      }}
                      onBlur={() => {
                        setCueTimeDraft(String(Number((cuePoints[activeCueIdx] ?? 0).toFixed(1))));
                      }}
                      className="w-24 px-3 py-2 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-center text-sm font-bold text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const cur = cuePoints[activeCueIdx] ?? 0;
                        const next = cur + 1;
                        setCuePoints((p) => {
                          const c = [...p];
                          c[activeCueIdx] = Number(next.toFixed(2));
                          return c;
                        });
                        jumpToTimestamp(next, false);
                      }}
                      className="px-3.5 py-2 text-sm font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] hover:border-[var(--accent)] cursor-pointer"
                    >
                      +1s
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cur = cuePoints[activeCueIdx] ?? 0;
                        const next = cur + 5;
                        setCuePoints((p) => {
                          const c = [...p];
                          c[activeCueIdx] = Number(next.toFixed(2));
                          return c;
                        });
                        jumpToTimestamp(next, false);
                      }}
                      className="px-3.5 py-2 text-sm font-bold rounded-[2px] bg-[var(--surface)] border border-[var(--outline)] hover:border-[var(--accent)] cursor-pointer"
                    >
                      +5s
                    </button>
                  </div>
                </div>
              </div>

              {/* Capture & Accompaniment Actions */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {selectedQuote.source === 'youtube' ? (
                  <div className="text-xs text-[var(--dim)] bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] px-3 py-2 w-full">
                    YouTube preview &amp; cue bookmarking active — click any cue pad or adjust seconds above to jump inside the video. To sample audio directly onto the Tape Deck, use <strong className="text-[var(--text)]">Internet Archive, NASA, Wikimedia, or LibriVox</strong>.
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={!activeMediaUrl || resolvingMedia}
                      onClick={() => {
                        if (!activeMediaUrl) return;
                        const mp3 = `/api/media-mp3?url=${encodeURIComponent(activeMediaUrl)}&start=${Math.floor(
                          activeCueStartSec
                        )}&dur=12`;
                        onCaptureStreamToEditor(
                          mp3,
                          `${selectedQuote.title} @ ${formatTime(activeCueStartSec)}`,
                          12
                        );
                      }}
                      className="px-3.5 py-2 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Load Cue {activeCueIdx + 1} ({formatTime(activeCueStartSec)}) to Tape Deck
                    </button>
                    <button
                      type="button"
                      disabled={!fm1Active || !activeMediaUrl || resolvingMedia}
                      onClick={() => {
                        if (!activeMediaUrl) return;
                        const mp3 = `/api/media-mp3?url=${encodeURIComponent(activeMediaUrl)}&start=${Math.floor(
                          activeCueStartSec
                        )}`;
                        onTuneFm1Stream(mp3, `${selectedQuote.title} @ ${formatTime(activeCueStartSec)}`);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                      {fm1Active ? 'Send Cue to FM-1 Drone' : 'Switch on FM-1 to Send'}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TALK RADIO & GLOBE */}
      {activeTab === 'talk' && (
        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 flex flex-col items-center bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-4">
            <div className="w-full flex items-center justify-between mb-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--text)]">
                <Globe className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Talk Radio Globe</span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleRandomTalk}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[var(--text)] hover:text-[var(--accent)] cursor-pointer whitespace-nowrap"
                >
                  <Shuffle className="w-3 h-3 text-[var(--accent)]" />
                  Random
                </button>
                <button
                  type="button"
                  onClick={() => setAutoOrbit((v) => !v)}
                  className="text-xs text-[var(--dim)] hover:text-[var(--text)] underline underline-offset-4 cursor-pointer whitespace-nowrap"
                >
                  {autoOrbit ? 'Pause orbit' : 'Auto orbit'}
                </button>
              </div>
            </div>

            <TalkGlobe
              stations={filteredTalk.length > 0 ? filteredTalk : allTalkStations}
              activeStation={selectedStation}
              selectionSeq={selectionSeq}
              onSelectStation={(st) => handleSelectTalk(st, true)}
              autoOrbit={autoOrbit}
              themeLight={themeLight}
            />

            <div className="w-full mt-3 pt-3 border-t border-[var(--outline)] flex flex-col gap-2">
              <div>
                <div className="text-sm font-bold text-[var(--text)] truncate">{selectedStation.title}</div>
                <div className="text-xs text-[var(--dim)] font-mono-num">
                  {selectedStation.city}, {selectedStation.country}
                  {selectedStation.language ? ` · ${selectedStation.language}` : ''} · {selectedStation.kbps} kbps
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onCaptureStreamToEditor(
                      `/api/radio-stream?url=${encodeURIComponent(selectedStation.url)}`,
                      `${selectedStation.title} (${selectedStation.city})`,
                      8
                    )
                  }
                  className="px-3 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Grab 8s to Tape Deck
                </button>
                <button
                  type="button"
                  onClick={() => toggleStationPreview(selectedStation)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap shrink-0"
                >
                  {previewStationId === selectedStation.id ? (
                    <>
                      <Pause className="w-3.5 h-3.5 text-[var(--accent)]" /> Stop Audio
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" /> Listen Live
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectTalk(selectedStation, true)}
                  disabled={!fm1Active}
                  className="px-3 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0"
                >
                  {fm1Active ? 'Send to FM-1' : 'FM-1 Off'}
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-4 h-4 text-[var(--dim)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={talkQuery}
                  onChange={(e) => setTalkQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSearchLiveRadio();
                  }}
                  placeholder={`Filter ${allTalkStations.length} stations by name, city, or language...`}
                  className="w-full pl-9 pr-3 py-2 text-sm bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-[var(--text)] placeholder:text-[var(--dim)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <select
                value={talkLanguage}
                onChange={(e) => setTalkLanguage(e.target.value)}
                aria-label="Filter talk radio by language"
                className="px-2.5 py-2 text-xs font-bold bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
              >
                <option value="All">All Languages ({allTalkStations.length})</option>
                <option value="Asian">All Asian Languages</option>
                {availableLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={searchingLiveRadio}
                onClick={() => void handleSearchLiveRadio()}
                title="Search live Radio Browser directory for more talk stations"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${searchingLiveRadio ? 'animate-spin' : ''}`} />
                {searchingLiveRadio ? 'Finding...' : 'Find More Live'}
              </button>
            </div>

            {liveRadioError && (
              <div className="text-xs text-[var(--bad)] bg-[var(--surface)] border border-[var(--bad)]/60 rounded-[2px] px-3 py-1.5">
                {liveRadioError}
              </div>
            )}

            <audio
              ref={radioPreviewRef}
              onPlay={(e) =>
                onLiveMediaElementChange?.(
                  'radio',
                  e.currentTarget,
                  `${selectedStation.title} (${selectedStation.city})`,
                  true
                )
              }
              className="hidden"
            />

            <div className="max-h-[360px] overflow-y-auto border border-[var(--outline)] rounded-[2px] divide-y divide-[var(--track)] bg-[var(--surface)]">
              {filteredTalk.map((st) => {
                const isSelected = selectedStation.id === st.id;
                const isAuditioning = previewStationId === st.id;
                return (
                  <div
                    key={st.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 transition-colors ${
                      isSelected ? 'bg-[var(--raised)]' : 'hover:bg-[var(--bg)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectTalk(st, true)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-sm font-bold truncate ${
                            isSelected ? 'text-[var(--accent)]' : 'text-[var(--text)]'
                          }`}
                        >
                          {st.title}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--dim)] font-mono-num">
                        {st.city}, {st.country}
                        {st.language ? ` · ${st.language}` : ''} · {st.kbps} kbps
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleStationPreview(st)}
                        title={isAuditioning ? 'Stop audition' : 'Listen & rotate globe'}
                        className={`p-2 rounded-[2px] border text-xs cursor-pointer transition-colors ${
                          isAuditioning
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                            : 'bg-[var(--bg)] border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)]'
                        }`}
                      >
                        {isAuditioning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectTalk(st, false);
                          onCaptureStreamToEditor(
                            `/api/radio-stream?url=${encodeURIComponent(st.url)}`,
                            `${st.title} (${st.city})`,
                            6
                          );
                        }}
                        className="px-2.5 py-1.5 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
                      >
                        Sample
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredTalk.length === 0 && (
                <div className="p-6 text-center text-sm text-[var(--dim)]">
                  No Talk stations match &quot;{talkQuery}&quot;.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: USB & AUDIO INPUT / OUTPUT */}
      {activeTab === 'input' && (
        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[var(--text)]">USB / Microphone Audio Input</h3>
                <p className="text-xs text-[var(--dim)]">
                  Capture live speech, external gear, or FM-1 USB audio directly onto the Tape Deck.
                </p>
              </div>
              {!inputActive ? (
                <button
                  type="button"
                  onClick={() => void startAudioInput()}
                  className="px-3.5 py-2 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Enable Audio Input
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopAudioInput}
                  className="px-3.5 py-2 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Disconnect Input
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs text-[var(--dim)]">
                <span>Input Interface</span>
                <select
                  value={selectedInputId}
                  onChange={(e) => onSelectedInputChange?.(e.target.value)}
                  className="px-2.5 py-2 text-xs bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] text-[var(--text)]"
                >
                  <option value="">Default System / USB Input</option>
                  {inputDevices.map((dev, i) => (
                    <option key={`${dev.deviceId || 'in'}-${i}`} value={dev.deviceId}>
                      {dev.label || `Audio Input ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs text-[var(--dim)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1">
                    <Volume2 className="w-3.5 h-3.5" /> Audio Output Routing
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onUnlockDevices?.()}
                      title="Unlock real USB/FM-1 and headphone device names"
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      Detect USB
                    </button>
                    <button
                      type="button"
                      onClick={() => void refreshDevices()}
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" /> Refresh
                    </button>
                  </div>
                </div>
                <select
                  value={outputDeviceId}
                  onChange={(e) => onOutputDeviceChange(e.target.value)}
                  disabled={!supportsOutputRouting && outputDevices.length === 0}
                  className="px-2.5 py-2 text-xs bg-[var(--bg)] border border-[var(--outline)] rounded-[2px] text-[var(--text)] disabled:opacity-55"
                >
                  <option value="">Default System / USB Output</option>
                  {outputDevices.map((dev, i) => (
                    <option key={`${dev.deviceId || 'out'}-${i}`} value={dev.deviceId}>
                      {dev.label || `Audio Output ${i + 1}`}
                    </option>
                  ))}
                </select>
                {outputDeviceError && (
                  <span className="text-[11px] text-[var(--bad)] leading-snug">
                    {outputDeviceError}
                  </span>
                )}
                {!supportsOutputRouting && (
                  <span className="text-[11px] text-[var(--dim)] leading-snug">
                    This browser routes speaker / headphones / USB-C audio at the OS level — switch outputs from your phone&apos;s media output menu.
                  </span>
                )}
              </label>
            </div>

            <canvas
              ref={inputMeterCanvasRef}
              width={600}
              height={96}
              className="w-full h-24 rounded-[2px] border border-[var(--outline)] bg-[var(--bg)]"
            />

            {inputError && (
              <div className="text-xs text-[var(--bad)] bg-[var(--bg)] border border-[var(--bad)] rounded-[2px] px-3 py-2">
                {inputError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {!recordingInput ? (
                <button
                  type="button"
                  disabled={!inputActive}
                  onClick={startInputRecording}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Mic className="w-3.5 h-3.5" />
                  Record Sample (up to 20s)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={finishInputRecording}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-[2px] bg-[var(--text)] text-[var(--bg)] cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop &amp; Load ({recordElapsed.toFixed(1)}s)
                </button>
              )}

              <button
                type="button"
                onClick={() => onToggleMicPassthrough?.(selectedInputId || undefined)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--on-accent)] cursor-pointer whitespace-nowrap transition-colors"
                title="Route selected microphone or USB audio device directly into the Tape Deck FX chain"
              >
                <Waves className="w-3.5 h-3.5" />
                Live Passthrough → Deck FX
              </button>

              <label className="inline-flex items-center gap-2 text-xs text-[var(--text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={monitorInput}
                  onChange={(e) => setMonitorInput(e.target.checked)}
                />
                Direct monitor input (use headphones)
              </label>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-4 flex flex-col gap-2.5 text-xs text-[var(--dim)]">
            <h4 className="text-sm font-bold text-[var(--text)]">Hardware FM-1 USB Audio</h4>
            <p>
              Connect a physical M-VAVE FM-1 over USB to capture its audio output directly onto the Tape Deck or route your processed quote loops back to the device.
            </p>
          </div>
        </div>
      )}

      {/* TAB 4: BROWSER / TAB & MIX LIVE RECORDING */}
      {activeTab === 'capture' && (
        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-4 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[var(--text)]">
                  Real-Time Browser &amp; Mixer Recorder
                </h3>
                <p className="text-xs text-[var(--dim)] mt-0.5">
                  Captures lossless stereo PCM directly onto the Tape Deck and saves it locally on your device.
                </p>
              </div>
              {liveRecStatus?.mode && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] text-xs font-mono-num font-bold animate-pulse">
                  <span className="w-2 h-2 rounded-full bg-current" />
                  {liveRecStatus.mode === 'tab' ? 'TAB' : 'MIX'} {formatTime(liveRecStatus.elapsedSec)}
                </span>
              )}
            </div>

            <canvas
              ref={captureMeterCanvasRef}
              width={600}
              height={110}
              className="w-full h-28 rounded-[2px] border border-[var(--outline)] bg-[var(--bg)]"
            />

            {liveRecStatus?.error && (
              <div className="text-xs text-[var(--bad)] bg-[var(--bg)] border border-[var(--bad)] rounded-[2px] px-3 py-2">
                {liveRecStatus.error}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {liveRecStatus?.mode ? (
                <button
                  type="button"
                  onClick={() => {
                    onStopLiveRecord?.();
                    document.getElementById('web-editor')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-[2px] bg-[var(--text)] text-[var(--bg)] hover:opacity-90 cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop &amp; Load to Tape Deck ({liveRecStatus.elapsedSec.toFixed(1)}s)
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onStartTabRecord?.()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-[2px] bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90 cursor-pointer whitespace-nowrap"
                  >
                    <Monitor className="w-4 h-4" />
                    REC TAB (Any Tab / YouTube)
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartMixRecord?.()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-[2px] bg-[var(--bg)] border border-[var(--outline)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer whitespace-nowrap"
                  >
                    <Radio className="w-4 h-4" />
                    REC MIX (App Mixer Out)
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-4 flex flex-col gap-3 text-xs text-[var(--dim)] leading-relaxed">
            <h4 className="text-sm font-bold text-[var(--text)]">How to Capture Clean Audio</h4>
            <div>
              <span className="font-bold text-[var(--text)]">REC TAB (Desktop Chrome / Edge):</span>{' '}
              Pick the browser tab playing YouTube or any other audio and make sure{' '}
              <span className="font-bold text-[var(--text)]">&ldquo;Share tab audio&rdquo;</span> is checked.
              If an embedded preview blocks display capture, open this app in its own standalone browser tab.
            </div>
            <div>
              <span className="font-bold text-[var(--text)]">REC MIX (Desktop &amp; Mobile):</span>{' '}
              Records everything routed through the 4-channel mixer — Tape Deck, FX, Archive Quotes, and Talk Radio — with zero permission popups.
            </div>
            <div>
              When you stop (or click &ldquo;Stop sharing&rdquo; in Chrome), the audio loads straight onto the Tape Deck (up to 3 minutes) and persists locally for full grain, reverse, FX, and 8 cue pads.
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
