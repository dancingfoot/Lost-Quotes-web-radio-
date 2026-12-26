export type QuoteCategory = 'political' | 'movies' | 'cosmos';
export type ArchiveSource = 'archive' | 'nasa' | 'wikimedia' | 'librivox' | 'youtube';

export interface QuoteItem {
  id: string;
  category: QuoteCategory;
  source: ArchiveSource;
  externalId: string;
  title: string;
  speaker: string;
  year: string;
  quoteText: string;
  startSec: number;
  mediaType: 'video' | 'audio';
  videoUrl?: string;
  audioUrl?: string;
  thumbnailUrl?: string;
  pageUrl: string;
}

export const CURATED_QUOTES: QuoteItem[] = [
  // Political Quotes
  {
    id: 'pol-kennedy-nixon-1960',
    category: 'political',
    source: 'archive',
    externalId: '1960_kennedy-nixon_1',
    title: '1960 Kennedy-Nixon Debate (Part I)',
    speaker: 'John F. Kennedy & Richard Nixon',
    year: '1960',
    quoteText: 'I think it is time America started moving again.',
    startSec: 115,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/1960_kennedy-nixon_1/1960_kennedy-nixon_1.mp4',
    audioUrl: 'https://archive.org/download/1960_kennedy-nixon_1/1960_kennedy-nixon_1.mp3',
    pageUrl: 'https://archive.org/details/1960_kennedy-nixon_1',
  },
  {
    id: 'pol-jfk-inaugural-1961',
    category: 'political',
    source: 'wikimedia',
    externalId: 'John_F._Kennedy_Inauguration_Speech.ogv',
    title: 'John F. Kennedy Inaugural Address',
    speaker: 'John F. Kennedy',
    year: '1961',
    quoteText: 'Ask not what your country can do for you — ask what you can do for your country.',
    startSec: 810,
    mediaType: 'video',
    videoUrl: 'https://upload.wikimedia.org/wikipedia/commons/7/74/John_F._Kennedy_Inauguration_Speech.ogv',
    pageUrl: 'https://commons.wikimedia.org/wiki/File:John_F._Kennedy_Inauguration_Speech.ogv',
  },
  {
    id: 'pol-eisenhower-1952',
    category: 'political',
    source: 'archive',
    externalId: 'Eisenhow1952',
    title: 'Eisenhower Campaign Broadcasts',
    speaker: 'Dwight D. Eisenhower',
    year: '1952',
    quoteText: 'The people of the United States are asking for honest leadership and clear purpose.',
    startSec: 12,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/Eisenhow1952/Eisenhow1952.mp4',
    audioUrl: 'https://archive.org/download/Eisenhow1952/Eisenhow1952.mp3',
    pageUrl: 'https://archive.org/details/Eisenhow1952',
  },
  {
    id: 'pol-jfk-drums-1964',
    category: 'political',
    source: 'archive',
    externalId: 'gov.ntis.ava11312vnb1',
    title: 'Years of Lightning, Day of Drums',
    speaker: 'John F. Kennedy Memorial Documentary',
    year: '1964',
    quoteText: 'Let us begin anew — remembering on both sides that civility is not a sign of weakness.',
    startSec: 95,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/gov.ntis.ava11312vnb1/gov.ntis.ava11312vnb1_512kb.mp4',
    pageUrl: 'https://archive.org/details/gov.ntis.ava11312vnb1',
  },

  // Movie Quotes
  {
    id: 'mov-his-girl-friday-1940',
    category: 'movies',
    source: 'archive',
    externalId: 'his_girl_friday',
    title: 'His Girl Friday',
    speaker: 'Cary Grant & Rosalind Russell',
    year: '1940',
    quoteText: 'You have an old-fashioned idea that a newspaperman is a cross between a saint and a detective.',
    startSec: 185,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/his_girl_friday/his_girl_friday.mp4',
    audioUrl: 'https://archive.org/download/his_girl_friday/his_girl_friday.mp3',
    pageUrl: 'https://archive.org/details/his_girl_friday',
  },
  {
    id: 'mov-he-walked-by-night-1948',
    category: 'movies',
    source: 'archive',
    externalId: 'He_Walked_By_Night.avi',
    title: 'He Walked By Night (Film Noir)',
    speaker: 'LAPD Noir Narration',
    year: '1948',
    quoteText: 'This is the city. Somewhere in the dark streets, a voice waits on the police band.',
    startSec: 28,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/He_Walked_By_Night.avi/He_Walked_By_Night.mp4',
    pageUrl: 'https://archive.org/details/He_Walked_By_Night.avi',
  },
  {
    id: 'mov-detour-1945',
    category: 'movies',
    source: 'archive',
    externalId: 'Detour',
    title: 'Detour (Film Noir)',
    speaker: 'Tom Neal',
    year: '1945',
    quoteText: 'Whichever way you turn, Fate sticks out a foot to trip you.',
    startSec: 120,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/Detour/Detour.mp4',
    pageUrl: 'https://archive.org/details/Detour',
  },
  {
    id: 'mov-wot-a-night',
    category: 'movies',
    source: 'archive',
    externalId: 'TomAndJerryWotANight',
    title: 'Wot A Night (Vintage Animation)',
    speaker: 'Van Beuren Studio',
    year: '1931',
    quoteText: 'Classic optical-track vintage cartoon dialogue and brassy midnight swing.',
    startSec: 18,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/TomAndJerryWotANight/WotANight.mp4',
    audioUrl: 'https://archive.org/download/TomAndJerryWotANight/WotANight.mp3',
    pageUrl: 'https://archive.org/details/TomAndJerryWotANight',
  },

  // Cosmos & NASA Quotes
  {
    id: 'cos-apollo11-eagle',
    category: 'cosmos',
    source: 'nasa',
    externalId: 'KSC-19690716-MH-NAS01-0001-The_Flight_of_Apollo_11_The_Eagle_Has_Landed_HS_from_Film_JSC-DVC_1928',
    title: 'Apollo 11: The Eagle Has Landed',
    speaker: 'Neil Armstrong & Mission Control',
    year: '1969',
    quoteText: 'Houston, Tranquility Base here. The Eagle has landed.',
    startSec: 75,
    mediaType: 'video',
    videoUrl: 'https://images-assets.nasa.gov/video/KSC-19690716-MH-NAS01-0001-The_Flight_of_Apollo_11_The_Eagle_Has_Landed_HS_from_Film_JSC-DVC_1928/KSC-19690716-MH-NAS01-0001-The_Flight_of_Apollo_11_The_Eagle_Has_Landed_HS_from_Film_JSC-DVC_1928~mobile.mp4',
    pageUrl: 'https://images.nasa.gov/details/KSC-19690716-MH-NAS01-0001-The_Flight_of_Apollo_11_The_Eagle_Has_Landed_HS_from_Film_JSC-DVC_1928',
  },
  {
    id: 'cos-apollo11-onboard',
    category: 'cosmos',
    source: 'archive',
    externalId: 'Apollo1116mmOnboardFilm',
    title: 'Apollo 11 16mm Onboard Film & Comms',
    speaker: 'Apollo 11 Crew',
    year: '1969',
    quoteText: 'One small step for man, one giant leap for mankind.',
    startSec: 40,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/Apollo1116mmOnboardFilm/apollo11_6_1.mp4',
    pageUrl: 'https://archive.org/details/Apollo1116mmOnboardFilm',
  },
  {
    id: 'cos-iss-laminar-flow',
    category: 'cosmos',
    source: 'archive',
    externalId: 'MSFC-0601215',
    title: 'ISS Microgravity Fluid Demonstration',
    speaker: 'NASA Orbital Crew',
    year: '2003',
    quoteText: 'Observing fluid dynamics in sustained microgravity aboard the International Space Station.',
    startSec: 8,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/MSFC-0601215/0601215.mp4',
    pageUrl: 'https://archive.org/details/MSFC-0601215',
  },
  {
    id: 'cos-nasa-space-flight',
    category: 'cosmos',
    source: 'archive',
    externalId: 'NasaKsnn-SpaceFlightPhysicalChanges',
    title: 'NASA Space Flight & Cosmic Gravity',
    speaker: 'NASA Science Desk',
    year: '2001',
    quoteText: 'What happens to the human body when we leave Earth orbit?',
    startSec: 15,
    mediaType: 'video',
    videoUrl: 'https://archive.org/download/NasaKsnn-SpaceFlightPhysicalChanges/NASAKSN-SpaceFlightPhysicalChanges.mp4',
    pageUrl: 'https://archive.org/details/NasaKsnn-SpaceFlightPhysicalChanges',
  },
];
