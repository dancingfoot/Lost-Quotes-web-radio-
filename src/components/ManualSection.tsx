import React from 'react';

const CHAPTERS = [
  {
    num: '01',
    title: 'Tape Deck & Vector Ring Knobs',
    summary:
      'The main deck mirrors the two-wheel cassette workflow: drag the tape loop or scrub the bottom timeline, switch between SAMPLE, FILTER, DELAY, GRAIN, and CUES notches, and drag any of the 4 ring knobs vertically to sculpt playback.',
    tips: [
      'Tap the half-circle icon in the center column to flip instantly between Warm Paper and Pitch Black.',
      'Click the Sliders icon to expand into the 3-pane Edit view for full cut sliders and WAV export.',
    ],
  },
  {
    num: '02',
    title: 'Archive Quotes & 8 Cue Points',
    summary:
      'Switch between Curated Quotes, Internet Archive, NASA Media, Wikimedia, and LibriVox tabs to audition Political, Movie, and Cosmos recordings. Cue 1 (C1) auto-cues directly to each spoken timestamp.',
    tips: [
      'Click Pick Random to jump immediately to another recording in the active provider tab.',
      'Use Auto-Cue 8 to map all 8 cue pads across the quote timeline, or Shift+Click any pad to mark now.',
    ],
  },
  {
    num: '03',
    title: 'Talk Radio Globe & USB Audio I/O',
    summary:
      'Open the Talk Radio Globe tab to browse 33 spoken-word radio stations worldwide. Selecting any station smoothly spins the globe to that broadcaster’s city coordinates for auditioning or grabbing clips straight to the Tape Deck.',
    tips: [
      'Switch to USB Audio In to select external audio interfaces, monitor input, and record up to 20s.',
      'Route processed output to your chosen USB or system interface.',
    ],
  },
  {
    num: '04',
    title: 'FM-1 Punch-In FX & Key Aftertouch',
    summary:
      'Switch on the FM-1 Hardware Companion below to layer 4-track radio drones behind spoken clips. Hold FX (or arm FX Keys) and press white keys 1–16 for Stutter, Tape Stop, Reverse, Bitcrush, and Filters.',
    tips: [
      'Press any key with Aftertouch → Delay armed to feed the dub delay loop; press harder or drag down/up to sweep feedback (14%–92%).',
      'Use Zoom Display in the FM-1 header whenever you want an oversized 2× rounded screen mirror.',
    ],
  },
];

const STUDIO_CONTROLS = [
  { label: 'TAPE DECK', desc: 'Animated two-wheel loop cassette, scrubbable timeline, and 4 ring knobs' },
  { label: 'PROVIDER TABS', desc: 'Curated, Internet Archive, NASA Media, Wikimedia, and LibriVox quotes' },
  { label: '8 CUE PADS', desc: 'Auto-cued timestamps, Auto-Cue 8 slicing, and Shift+Click live stamping' },
  { label: 'FX + KEYS 1–16', desc: 'Hold FX (or arm FX Keys) to trigger 16 momentary punch-in DSP effects' },
  { label: 'KEY AFTERTOUCH', desc: 'Press keys to send to dub delay; press harder/drag to sweep delay feedback' },
  { label: 'TALK GLOBE', desc: '33 Talk-only radio stations with smooth fly-to city rotation' },
];

export const ManualSection: React.FC = () => {
  return (
    <section id="manual" className="border-t border-[var(--outline)] pt-10 pb-6 flex flex-col gap-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono-num font-bold text-[var(--accent)] uppercase tracking-wider mb-1">
            Workflow Guide
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text)]">
            Sampler Deck &amp; FM-1 Manual
          </h2>
        </div>
        <p className="text-sm text-[var(--dim)] max-w-xl">
          Built around the tactile cassette-deck layout: one primary tape loop, ring knobs, archive quote cues, Talk radio capture, and the companion FM-1 unit.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {STUDIO_CONTROLS.map((ctrl) => (
          <div
            key={ctrl.label}
            className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] px-4 py-3 flex flex-col gap-1"
          >
            <span className="font-mono-num text-xs font-bold text-[var(--accent)]">{ctrl.label}</span>
            <span className="text-sm text-[var(--text)]">{ctrl.desc}</span>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {CHAPTERS.map((ch) => (
          <article
            key={ch.num}
            className="bg-[var(--surface)] border border-[var(--outline)] rounded-[2px] p-5 flex flex-col gap-3"
          >
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono-num text-xs font-bold text-[var(--accent)]">{ch.num}.</span>
              <h3 className="font-display text-lg font-bold text-[var(--text)]">{ch.title}</h3>
            </div>
            <p className="text-sm text-[var(--text)] leading-relaxed">{ch.summary}</p>
            <ul className="space-y-1.5 text-xs text-[var(--dim)] list-disc pl-4">
              {ch.tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
};
