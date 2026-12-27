export type ApexLang = "gsw" | "de" | "en";
export type GraphicsPreset = "high" | "balanced" | "performance";

const LANG_KEY = "apex_drive_lang";
const VOL_KEY = "apex_drive_volume";
const GFX_KEY = "apex_drive_gfx";

export function loadSavedLang(): ApexLang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === "gsw" || v === "de" || v === "en") return v;
  } catch {}
  return "gsw";
}

export function saveLang(lang: ApexLang): void {
  try { localStorage.setItem(LANG_KEY, lang); } catch {}
}

export function loadSavedVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOL_KEY));
    if (Number.isFinite(v) && v >= 0 && v <= 100) return Math.round(v);
  } catch {}
  return 80;
}

export function saveVolume(vol: number): void {
  try { localStorage.setItem(VOL_KEY, String(Math.round(vol))); } catch {}
}

export function loadSavedGfx(): GraphicsPreset {
  try {
    const v = localStorage.getItem(GFX_KEY);
    if (v === "high" || v === "balanced" || v === "performance") return v;
  } catch {}
  return "high";
}

export function saveGfx(gfx: GraphicsPreset): void {
  try { localStorage.setItem(GFX_KEY, gfx); } catch {}
}

export interface VehicleStatProfile {
  topSpeedKmh: number; // 210..420
  accel: number;       // 0..100
  handling: number;    // 0..100
  nitrous: number;     // 0..100
  classTier: number;   // 20..100 for 5th bar
  classLabel: Record<ApexLang, string>;
}

export const VEHICLE_STATS: VehicleStatProfile[] = [
  // 0: NA2 3.2L Coupe
  { topSpeedKmh: 282, accel: 82, handling: 94, nitrous: 85, classTier: 78, classLabel: { gsw: "A · Sport-Coupe", de: "A · Sport-Coupe", en: "A · Sports Coupe" } },
  // 1: EK9 1.6L Hatch
  { topSpeedKmh: 238, accel: 74, handling: 96, nitrous: 78, classTier: 62, classLabel: { gsw: "B · Kompakt-Racer", de: "B · Kompakt-Racer", en: "B · Hot Hatch" } },
  // 2: BB6 2.2L Coupe
  { topSpeedKmh: 256, accel: 78, handling: 91, nitrous: 82, classTier: 70, classLabel: { gsw: "B+ · Strasse-Coupe", de: "B+ · Strassen-Coupe", en: "B+ · Street Coupe" } },
  // 3: ??? Aether-Vortex X1
  { topSpeedKmh: 398, accel: 98, handling: 92, nitrous: 100, classTier: 98, classLabel: { gsw: "X · Prototyp-Warp", de: "X · Prototyp-Warp", en: "X · Prototype Warp" } },
  // 4: MX 450 Enduro
  { topSpeedKmh: 215, accel: 88, handling: 90, nitrous: 74, classTier: 68, classLabel: { gsw: "Offroad · Enduro", de: "Offroad · Enduro", en: "Offroad · Enduro" } },
  // 5: V-Twin 1800 Cruiser
  { topSpeedKmh: 232, accel: 76, handling: 79, nitrous: 72, classTier: 64, classLabel: { gsw: "Cruiser · V-Twin", de: "Cruiser · V-Twin", en: "Cruiser · V-Twin" } },
  // 6: ??? V10 Apex-GT Concept
  { topSpeedKmh: 368, accel: 95, handling: 95, nitrous: 94, classTier: 94, classLabel: { gsw: "S+ · V10 Konzept", de: "S+ · V10 Konzept", en: "S+ · V10 Concept" } },
  // 7: Group-B Rally Turbo
  { topSpeedKmh: 278, accel: 92, handling: 89, nitrous: 86, classTier: 84, classLabel: { gsw: "Rally · Gruppe-B", de: "Rally · Gruppe-B", en: "Rally · Group-B" } },
  // 8: Le-Mans Carbon LMH
  { topSpeedKmh: 362, accel: 94, handling: 98, nitrous: 90, classTier: 95, classLabel: { gsw: "S+ · Prototyp LMH", de: "S+ · Prototyp LMH", en: "S+ · Prototype LMH" } },
  // 9: V8 Fastback 69
  { topSpeedKmh: 268, accel: 84, handling: 76, nitrous: 88, classTier: 74, classLabel: { gsw: "Classic · Muscle V8", de: "Classic · Muscle V8", en: "Classic · Muscle V8" } },
  // 10: 4x4 Baja Trophy
  { topSpeedKmh: 244, accel: 82, handling: 86, nitrous: 84, classTier: 76, classLabel: { gsw: "Offroad · 4x4 Trophy", de: "Offroad · 4x4 Trophy", en: "Offroad · 4x4 Trophy" } },
  // 11: R34 Twin-Turbo Coupe
  { topSpeedKmh: 308, accel: 89, handling: 93, nitrous: 90, classTier: 86, classLabel: { gsw: "S · Allrad-Turbo", de: "S · Allrad-Turbo", en: "S · AWD Twin-Turbo" } },
  // 12: Track-Flat6 Coupe
  { topSpeedKmh: 324, accel: 91, handling: 97, nitrous: 88, classTier: 90, classLabel: { gsw: "S · Track-Coupe", de: "S · Track-Coupe", en: "S · Track Coupe" } },
  // 13: Iron-Fang V8 Demolition
  { topSpeedKmh: 248, accel: 80, handling: 74, nitrous: 92, classTier: 76, classLabel: { gsw: "Arena · Derby V8", de: "Arena · Derby V8", en: "Arena · Derby V8" } },
  // 14: Sky-Rammer V8 Derby
  { topSpeedKmh: 254, accel: 82, handling: 75, nitrous: 94, classTier: 78, classLabel: { gsw: "Arena · Rammer V8", de: "Arena · Rammer V8", en: "Arena · Rammer V8" } },
  // 15: Nordic Hyper-V8 Megacar
  { topSpeedKmh: 412, accel: 99, handling: 94, nitrous: 98, classTier: 100, classLabel: { gsw: "X · Hyper-V8", de: "X · Hyper-V8", en: "X · Hyper-V8" } },
  // 16: Nordic Mega-GT Quattro
  { topSpeedKmh: 396, accel: 97, handling: 95, nitrous: 96, classTier: 97, classLabel: { gsw: "X · Mega-GT 4x4", de: "X · Mega-GT 4x4", en: "X · Mega-GT AWD" } },
];

export interface ApexStrings {
  title: string;
  subtitle: string;
  tabs: {
    play: string;
    tracks: string;
    garage: string;
    settings: string;
    controls: string;
  };
  play: {
    launchBtn: string;
    activeWorld: string;
    activeMode: string;
    activeCar: string;
    activePaint: string;
    quickTip: string;
  };
  modes: {
    endless: string;
    circuit: string;
    stage: string;
  };
  garage: {
    vehicle: string;
    paint: string;
    statSpeed: string;
    statAccel: string;
    statHandling: string;
    statNitrous: string;
    statClass: string;
    showcaseHint: string;
  };
  settings: {
    language: string;
    langName: Record<ApexLang, string>;
    volume: string;
    graphics: string;
    gfxNames: Record<GraphicsPreset, string>;
    savedNote: string;
  };
  controls: {
    heading: string;
    rows: [string, string, string][]; // [glyphKey, label, kbHint]
  };
  prompts: {
    nav: string;
    tabs: string;
    rotate: string;
    confirm: string;
    back: string;
  };
}

export const APEX_I18N: Record<ApexLang, ApexStrings> = {
  gsw: {
    title: "APEX DRIVE 3D",
    subtitle: "18 WELTE · 17 FAHRZÜÜG · ARCADE RACER",
    tabs: {
      play: "Renne starte",
      tracks: "Strecki / Welt",
      garage: "Garage & Stats",
      settings: "Iistellige",
      controls: "Stuerig",
    },
    play: {
      launchBtn: "RENNE JETZT STARTE",
      activeWorld: "Strecki / Welt",
      activeMode: "Fahrmodus",
      activeCar: "Fahrzueug",
      activePaint: "Lackierig",
      quickTip: "Mit A oder Start direkt losfahre · R-Stick / Q·E dreiht s 3D-Auto",
    },
    modes: {
      endless: "Endlos-Cruisen",
      circuit: "Rundstrecki",
      stage: "Etappe · Start -> Ziel",
    },
    garage: {
      vehicle: "Fahrzueug waehle",
      paint: "Lackierig",
      statSpeed: "Top-Speed (km/h)",
      statAccel: "Beschleunigig",
      statHandling: "Handling / Grip",
      statNitrous: "Nitrous N2O",
      statClass: "Fahrzueug-Klass",
      showcaseHint: "R-Stick / Q·E / Ziehe zum Dreihe",
    },
    settings: {
      language: "Sprach",
      langName: { gsw: "Schwiizerduetsch (CH)", de: "Deutsch (DE)", en: "English (EN)" },
      volume: "Motor- & Effekt-Luutstaerki",
      graphics: "Grafik-Qualitaet",
      gfxNames: { high: "Hoch (ACES-Filmic)", balanced: "Usgwoge", performance: "Leischtig (60 FPS)" },
      savedNote: "Wird automatisch lokal gspeicheret",
    },
    controls: {
      heading: "Xbox / Razer Kishi V2 & Tastatur",
      rows: [
        ["RT", "Gas gae", "W / Pfeil ufe"],
        ["LT", "Bremse / Rueckwaerts", "S / Pfeil abe"],
        ["LSTICK", "Lenke", "A / D · Pfeil L/R"],
        ["A", "Handbrems / Drift", "Leertaste"],
        ["X", "Nitrous N2O Boost", "Shift"],
        ["Y", "Kamera wächsle", "C"],
        ["RSTICK", "3D-Auto dreihe (Menue)", "Q / E / Muus"],
        ["START", "Startmenue ufmache", "Tab / Esc"],
      ],
    },
    prompts: {
      nav: "Waehle",
      tabs: "Reiter",
      rotate: "3D dreihe",
      confirm: "Bestaetige",
      back: "Zrugg",
    },
  },
  de: {
    title: "APEX DRIVE 3D",
    subtitle: "18 WELTEN · 17 FAHRZEUGE · ARCADE RACER",
    tabs: {
      play: "Rennen starten",
      tracks: "Strecke / Welt",
      garage: "Garage & Stats",
      settings: "Einstellungen",
      controls: "Steuerung",
    },
    play: {
      launchBtn: "RENNEN STARTEN",
      activeWorld: "Strecke / Welt",
      activeMode: "Fahrmodus",
      activeCar: "Fahrzeug",
      activePaint: "Lackierung",
      quickTip: "Mit A oder Start direkt losfahren · R-Stick / Q·E dreht das 3D-Fahrzeug",
    },
    modes: {
      endless: "Endlos-Fahrt",
      circuit: "Rundstrecke",
      stage: "Etappen · Start -> Ziel",
    },
    garage: {
      vehicle: "Fahrzeug waehlen",
      paint: "Lackierung",
      statSpeed: "Top-Speed (km/h)",
      statAccel: "Beschleunigung",
      statHandling: "Handling / Grip",
      statNitrous: "Nitrous N2O",
      statClass: "Fahrzeug-Klasse",
      showcaseHint: "R-Stick / Q·E / Ziehen zum Drehen",
    },
    settings: {
      language: "Sprache",
      langName: { gsw: "Schwiizerduetsch (CH)", de: "Deutsch (DE)", en: "English (EN)" },
      volume: "Motor- & Effekt-Lautstaerke",
      graphics: "Grafik-Qualitaet",
      gfxNames: { high: "Hoch (ACES-Filmic)", balanced: "Ausgewogen", performance: "Leistung (60 FPS)" },
      savedNote: "Wird automatisch lokal gespeichert",
    },
    controls: {
      heading: "Xbox / Razer Kishi V2 & Tastatur",
      rows: [
        ["RT", "Beschleunigen", "W / Pfeil hoch"],
        ["LT", "Bremsen / Rueckwaerts", "S / Pfeil runter"],
        ["LSTICK", "Lenken", "A / D · Pfeil L/R"],
        ["A", "Handbremse / Drift", "Leertaste"],
        ["X", "Nitrous N2O Boost", "Shift"],
        ["Y", "Kamera wechseln", "C"],
        ["RSTICK", "3D-Fahrzeug drehen", "Q / E / Maus"],
        ["START", "Startmenue oeffnen", "Tab / Esc"],
      ],
    },
    prompts: {
      nav: "Waehlen",
      tabs: "Tabs",
      rotate: "3D drehen",
      confirm: "Bestaetigen",
      back: "Zurueck",
    },
  },
  en: {
    title: "APEX DRIVE 3D",
    subtitle: "18 WORLDS · 17 VEHICLES · ARCADE RACER",
    tabs: {
      play: "Start Race",
      tracks: "Track / World",
      garage: "Garage & Stats",
      settings: "Settings",
      controls: "Controls",
    },
    play: {
      launchBtn: "START RACE NOW",
      activeWorld: "Track / World",
      activeMode: "Race Mode",
      activeCar: "Vehicle",
      activePaint: "Paint Finish",
      quickTip: "Press A or Start to drive · R-Stick / Q·E rotates the 3D Hero Car",
    },
    modes: {
      endless: "Endless Cruise",
      circuit: "Circuit Laps",
      stage: "Point-to-Point Stage",
    },
    garage: {
      vehicle: "Select Vehicle",
      paint: "Paint Finish",
      statSpeed: "Top Speed (km/h)",
      statAccel: "Acceleration",
      statHandling: "Handling / Grip",
      statNitrous: "Nitrous N2O",
      statClass: "Vehicle Class",
      showcaseHint: "R-Stick / Q·E / Drag to Rotate",
    },
    settings: {
      language: "Language",
      langName: { gsw: "Schwiizerduetsch (CH)", de: "Deutsch (DE)", en: "English (EN)" },
      volume: "Engine & SFX Volume",
      graphics: "Graphics Quality",
      gfxNames: { high: "High (ACES-Filmic)", balanced: "Balanced", performance: "Performance (60 FPS)" },
      savedNote: "Saved automatically to local storage",
    },
    controls: {
      heading: "Xbox / Razer Kishi V2 & Keyboard",
      rows: [
        ["RT", "Accelerate", "W / Up Arrow"],
        ["LT", "Brake / Reverse", "S / Down Arrow"],
        ["LSTICK", "Steer", "A / D · Left/Right"],
        ["A", "Handbrake / Drift", "Space"],
        ["X", "Nitrous N2O Boost", "Shift"],
        ["Y", "Switch Camera", "C"],
        ["RSTICK", "Rotate 3D Showcase", "Q / E / Mouse"],
        ["START", "Open Start Menu", "Tab / Esc"],
      ],
    },
    prompts: {
      nav: "Navigate",
      tabs: "Section",
      rotate: "Rotate 3D",
      confirm: "Confirm",
      back: "Back",
    },
  },
};
