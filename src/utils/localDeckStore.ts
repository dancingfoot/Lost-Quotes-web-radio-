import type { CueProfile } from './cueProfiles';

const DB_NAME = 'rtd-local-deck';
const DB_VERSION = 1;
const STORE_NAME = 'active';
const ACTIVE_KEY = 'current';
const YT_STORAGE_KEY = 'rtd-youtube-deck-v1';

export interface LocalDeckEntry {
  label: string;
  sampleRate: number;
  channels: ArrayBuffer[];
  cueProfiles: CueProfile[];
  trimStart: number;
  trimEnd: number;
  savedAt: number;
}

export interface LocalYoutubeDeckEntry {
  videoId: string;
  title: string;
  cues: number[];
  startSec: number;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalDeckSample(
  buffer: AudioBuffer,
  label: string,
  cueProfiles: CueProfile[],
  trimStart: number,
  trimEnd: number
): Promise<void> {
  // Skip persisting extremely long files (> 3 min) to avoid blowing browser quota
  if (buffer.duration <= 0 || buffer.duration > 180) return;
  const db = await openDb();
  if (!db) return;
  try {
    const channels: ArrayBuffer[] = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      channels.push(data.slice().buffer);
    }
    const entry: LocalDeckEntry = {
      label,
      sampleRate: buffer.sampleRate,
      channels,
      cueProfiles,
      trimStart,
      trimEnd,
      savedAt: Date.now(),
    };
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry, ACTIVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore storage quota errors gracefully
  } finally {
    db.close();
  }
}

export async function loadLocalDeckSample(): Promise<{
  buffer: AudioBuffer;
  entry: LocalDeckEntry;
} | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const entry = await new Promise<LocalDeckEntry | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(ACTIVE_KEY);
      req.onsuccess = () => resolve((req.result as LocalDeckEntry | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    if (!entry || !Array.isArray(entry.channels) || entry.channels.length === 0) {
      return null;
    }
    const first = new Float32Array(entry.channels[0]);
    if (first.length === 0 || !entry.sampleRate) return null;
    const buffer = new AudioBuffer({
      numberOfChannels: entry.channels.length,
      length: first.length,
      sampleRate: entry.sampleRate,
    });
    for (let ch = 0; ch < entry.channels.length; ch++) {
      buffer.copyToChannel(new Float32Array(entry.channels[ch]), ch);
    }
    return { buffer, entry };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function clearLocalDeckSample(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(ACTIVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore errors
  } finally {
    db.close();
  }
}

export function saveLocalYoutubeDeck(entry: LocalYoutubeDeckEntry | null): void {
  try {
    if (!entry) {
      localStorage.removeItem(YT_STORAGE_KEY);
    } else {
      localStorage.setItem(YT_STORAGE_KEY, JSON.stringify(entry));
    }
  } catch {}
}

export function loadLocalYoutubeDeck(): LocalYoutubeDeckEntry | null {
  try {
    const raw = localStorage.getItem(YT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalYoutubeDeckEntry;
    if (
      !parsed ||
      typeof parsed.videoId !== 'string' ||
      !/^[a-zA-Z0-9_-]{11}$/.test(parsed.videoId) ||
      !Array.isArray(parsed.cues) ||
      parsed.cues.length === 0
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
