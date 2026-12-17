export interface TalkStation {
  id: string;
  catalogIndex: number;
  title: string;
  city: string;
  countryCode: string;
  country: string;
  kbps: number;
  url: string;
  lat: number;
  lon: number;
}

export const TALK_STATIONS: TalkStation[] = [
  {
    "id": "talk-1",
    "catalogIndex": 0,
    "title": "Replay News Japanese",
    "city": "Tokyo",
    "countryCode": "JP",
    "country": "Japan",
    "kbps": 128,
    "url": "https://replaynewsja.ice.infomaniak.ch/replaynewsja-128.mp3",
    "lat": 35.6762,
    "lon": 139.6503
  },
  {
    "id": "talk-2",
    "catalogIndex": 1,
    "title": "FM Kahoku",
    "city": "Kahoku",
    "countryCode": "JP",
    "country": "Japan",
    "kbps": 96,
    "url": "http://radio.kahoku.net:8000/;",
    "lat": 36.7186,
    "lon": 136.7069
  },
  {
    "id": "talk-3",
    "catalogIndex": 2,
    "title": "FRED Japan",
    "city": "Osaka",
    "countryCode": "JP",
    "country": "Japan",
    "kbps": 128,
    "url": "https://s10.webradio-hosting.com/proxy/fredradiojp/stream",
    "lat": 34.6937,
    "lon": 135.5023
  },
  {
    "id": "talk-4",
    "catalogIndex": 3,
    "title": "BBC World Service",
    "city": "London",
    "countryCode": "GB",
    "country": "United Kingdom",
    "kbps": 56,
    "url": "https://stream.live.vc.bbcmedia.co.uk/bbc_world_service",
    "lat": 51.5072,
    "lon": -0.1276
  },
  {
    "id": "talk-5",
    "catalogIndex": 4,
    "title": "Radio Nacional AM 870",
    "city": "Buenos Aires",
    "countryCode": "AR",
    "country": "Argentina",
    "kbps": 64,
    "url": "https://sa.mp3.icecast.magma.edge-access.net/sc_rad1",
    "lat": -34.6037,
    "lon": -58.3816
  },
  {
    "id": "talk-6",
    "catalogIndex": 5,
    "title": "France Culture",
    "city": "Paris",
    "countryCode": "FR",
    "country": "France",
    "kbps": 128,
    "url": "https://icecast.radiofrance.fr/franceculture-midfi.mp3?id=openapi",
    "lat": 48.8566,
    "lon": 2.3522
  },
  {
    "id": "talk-7",
    "catalogIndex": 6,
    "title": "B5 aktuell",
    "city": "Munich",
    "countryCode": "DE",
    "country": "Germany",
    "kbps": 128,
    "url": "http://dispatcher.rndfnk.com/br/br24/live/mp3/mid",
    "lat": 48.1351,
    "lon": 11.582
  },
  {
    "id": "talk-8",
    "catalogIndex": 7,
    "title": "WDR 2 Rheinland",
    "city": "Cologne",
    "countryCode": "DE",
    "country": "Germany",
    "kbps": 128,
    "url": "http://wdr-wdr2-rheinland.icecast.wdr.de/wdr/wdr2/rheinland/mp3/128/stream.mp3",
    "lat": 50.9375,
    "lon": 6.9603
  },
  {
    "id": "talk-9",
    "catalogIndex": 8,
    "title": "702 Johannesburg",
    "city": "Johannesburg",
    "countryCode": "ZA",
    "country": "South Africa",
    "kbps": 64,
    "url": "http://22673.live.streamtheworld.com:3690/FM702_SC",
    "lat": -26.2041,
    "lon": 28.0473
  },
  {
    "id": "talk-10",
    "catalogIndex": 9,
    "title": "WDR 2 Rhein und Ruhr",
    "city": "Dortmund",
    "countryCode": "DE",
    "country": "Germany",
    "kbps": 128,
    "url": "http://wdr-wdr2-rheinruhr.icecast.wdr.de/wdr/wdr2/rheinruhr/mp3/128/stream.mp3",
    "lat": 51.5136,
    "lon": 7.4653
  },
  {
    "id": "talk-11",
    "catalogIndex": 10,
    "title": "RFI",
    "city": "Paris",
    "countryCode": "FR",
    "country": "France",
    "kbps": 96,
    "url": "http://live02.rfi.fr/rfirusse-96k.mp3",
    "lat": 48.8566,
    "lon": 2.3522
  },
  {
    "id": "talk-12",
    "catalogIndex": 11,
    "title": "Radyo Sputnik",
    "city": "Istanbul",
    "countryCode": "TR",
    "country": "Turkiye",
    "kbps": 128,
    "url": "https://icecast-rian.cdnvideo.ru/voicestm",
    "lat": 41.0082,
    "lon": 28.9784
  },
  {
    "id": "talk-13",
    "catalogIndex": 12,
    "title": "ABC Deportes (Monterrey) - 92.1 FM",
    "city": "Monterrey",
    "countryCode": "MX",
    "country": "Mexico",
    "kbps": 128,
    "url": "https://playerservices.streamtheworld.com/api/livestream-redirect/ABC_NOTICIAS_660AM.mp3",
    "lat": 25.6866,
    "lon": -100.3161
  },
  {
    "id": "talk-14",
    "catalogIndex": 13,
    "title": "XHUIA-FM Ibero 90.9.1 (90.9 MHz FM,",
    "city": "Mexico City",
    "countryCode": "MX",
    "country": "Mexico",
    "kbps": 128,
    "url": "http://noasrv.caster.fm:10182/live",
    "lat": 19.4326,
    "lon": -99.1332
  },
  {
    "id": "talk-15",
    "catalogIndex": 14,
    "title": "RFI Russia",
    "city": "Paris / Moscow",
    "countryCode": "FR",
    "country": "France",
    "kbps": 96,
    "url": "https://rfiukraine.ice.infomaniak.ch/rfiukraine-96.mp3",
    "lat": 55.7558,
    "lon": 37.6173
  },
  {
    "id": "talk-16",
    "catalogIndex": 15,
    "title": "Radio Notre Dame (lower bitrate)",
    "city": "Paris",
    "countryCode": "FR",
    "country": "France",
    "kbps": 192,
    "url": "https://windu.radionotredame.net/RadioNotreDame-Fm.mp3",
    "lat": 48.853,
    "lon": 2.3499
  },
  {
    "id": "talk-17",
    "catalogIndex": 16,
    "title": "TGRT FM",
    "city": "Ankara",
    "countryCode": "TR",
    "country": "Turkiye",
    "kbps": 96,
    "url": "https://icecasttgrt.ihlasdigitalassets.com/tgrtfm",
    "lat": 39.9334,
    "lon": 32.8597
  },
  {
    "id": "talk-18",
    "catalogIndex": 17,
    "title": "Amazon Gospel",
    "city": "Bel\u00e9m",
    "countryCode": "BR",
    "country": "Brazil",
    "kbps": 128,
    "url": "http://directradios.net:8197/;",
    "lat": -1.4558,
    "lon": -48.4902
  },
  {
    "id": "talk-19",
    "catalogIndex": 18,
    "title": "WRP News",
    "city": "Lyon",
    "countryCode": "FR",
    "country": "France",
    "kbps": 128,
    "url": "http://wrp.stream.dicast.fr:8000/wrp-128.mp3",
    "lat": 45.764,
    "lon": 4.8357
  },
  {
    "id": "talk-20",
    "catalogIndex": 19,
    "title": "Adictivo radio - 90.3 FM",
    "city": "Puebla",
    "countryCode": "MX",
    "country": "Mexico",
    "kbps": 192,
    "url": "http://s22.myradiostream.com:9504/stream",
    "lat": 19.0414,
    "lon": -98.2063
  },
  {
    "id": "talk-21",
    "catalogIndex": 20,
    "title": "meteorolojinin sesi",
    "city": "Ankara",
    "countryCode": "TR",
    "country": "Turkiye",
    "kbps": 128,
    "url": "http://radyomgm.canliyayinda.com/;stream.mp3",
    "lat": 39.9208,
    "lon": 32.8541
  },
  {
    "id": "talk-22",
    "catalogIndex": 21,
    "title": "RADIO METROPOLI 1150 (GDL) - 1150 A",
    "city": "Guadalajara",
    "countryCode": "MX",
    "country": "Mexico",
    "kbps": 64,
    "url": "https://s2.yesstreaming.net:9088/stream",
    "lat": 20.6597,
    "lon": -103.3496
  },
  {
    "id": "talk-23",
    "catalogIndex": 22,
    "title": "Tiradentes (Manaus) 89.7 FM",
    "city": "Manaus",
    "countryCode": "BR",
    "country": "Brazil",
    "kbps": 128,
    "url": "http://189.2.83.108:8040/tiradentes",
    "lat": -3.119,
    "lon": -60.0217
  },
  {
    "id": "talk-24",
    "catalogIndex": 23,
    "title": "REPLAY NEWS - 5",
    "city": "Mumbai",
    "countryCode": "IN",
    "country": "India",
    "kbps": 128,
    "url": "https://replaynewshi.ice.infomaniak.ch/replaynewshi-128.mp3",
    "lat": 19.076,
    "lon": 72.8777
  },
  {
    "id": "talk-25",
    "catalogIndex": 24,
    "title": "AM 830 LT8 Rosario",
    "city": "Rosario",
    "countryCode": "AR",
    "country": "Argentina",
    "kbps": 48,
    "url": "https://stream.lt8.com.ar:8443/lt8radio.mp3",
    "lat": -32.9442,
    "lon": -60.6505
  },
  {
    "id": "talk-26",
    "catalogIndex": 25,
    "title": "Radio PT",
    "city": "Bras\u00edlia",
    "countryCode": "BR",
    "country": "Brazil",
    "kbps": 128,
    "url": "https://s39.maxcast.com.br:8072/live",
    "lat": -15.7975,
    "lon": -47.8919
  },
  {
    "id": "talk-27",
    "catalogIndex": 26,
    "title": "PorDeus.fm",
    "city": "S\u00e3o Paulo",
    "countryCode": "BR",
    "country": "Brazil",
    "kbps": 128,
    "url": "https://stream.zenolive.com/92ptm8uua2zuv.aac",
    "lat": -23.5505,
    "lon": -46.6333
  },
  {
    "id": "talk-28",
    "catalogIndex": 27,
    "title": "Radio Adwaa FM 6",
    "city": "Casablanca",
    "countryCode": "MA",
    "country": "Morocco",
    "kbps": 128,
    "url": "https://stream.zeno.fm/tvxvud2kpm0uv",
    "lat": 33.5731,
    "lon": -7.5898
  },
  {
    "id": "talk-29",
    "catalogIndex": 28,
    "title": "Radio Azrou Live",
    "city": "Azrou",
    "countryCode": "MA",
    "country": "Morocco",
    "kbps": 128,
    "url": "https://stream.zeno.fm/nzdw7gqc0s8uv",
    "lat": 33.4344,
    "lon": -5.2213
  },
  {
    "id": "talk-30",
    "catalogIndex": 29,
    "title": "RADIO CENTRO",
    "city": "C\u00f3rdoba",
    "countryCode": "AR",
    "country": "Argentina",
    "kbps": 128,
    "url": "https://sonicpanel.hostradios.com/8710/stream",
    "lat": -31.4201,
    "lon": -64.1888
  },
  {
    "id": "talk-31",
    "catalogIndex": 30,
    "title": "Radio Rio Cuarto",
    "city": "R\u00edo Cuarto",
    "countryCode": "AR",
    "country": "Argentina",
    "kbps": 32,
    "url": "https://server6.hostradios.com/8552/stream/;/;type=mp3",
    "lat": -33.1232,
    "lon": -64.3493
  },
  {
    "id": "talk-32",
    "catalogIndex": 31,
    "title": "Kakarela FM",
    "city": "Cape Town",
    "countryCode": "ZA",
    "country": "South Africa",
    "kbps": 128,
    "url": "https://stream.zeno.fm/845opvifkhytv",
    "lat": -33.9249,
    "lon": 18.4241
  },
  {
    "id": "talk-33",
    "catalogIndex": 32,
    "title": "Eregli FM",
    "city": "Ere\u011fli",
    "countryCode": "TR",
    "country": "Turkiye",
    "kbps": 128,
    "url": "http://radyo.yayindakiler.com:3000/stream",
    "lat": 41.2844,
    "lon": 31.4219
  }
];
