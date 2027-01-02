import { supabase } from '@/integrations/supabase/client';
import type { Medicine } from '@/types/consultation';

export type VoiceLang = 'en-IN' | 'en-US' | 'ta-IN' | 'ja-JP';

export function isAppleMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOSUA = /iPad|iPhone|iPod/i.test(ua);
  // iPadOS 13+ desktop-class Safari reports Macintosh with touch points
  const isIPadOS = navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
  return isIOSUA || isIPadOS;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as any;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

/**
 * Triggers the native browser/iOS microphone permission prompt directly from a user gesture
 * and immediately releases the stream tracks once permission is confirmed.
 */
export async function requestMicrophonePermission(): Promise<{ granted: boolean; error?: string }> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      granted: false,
      error: isAppleMobileDevice()
        ? 'Microphone API unavailable here. Open PreScripto in Safari over HTTPS (Settings → Safari → Microphone → Allow).'
        : 'Microphone API is not available in this browser.',
    };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch { /* ignore */ }
    });
    return { granted: true };
  } catch (err: any) {
    const name = String(err?.name || '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return {
        granted: false,
        error: isAppleMobileDevice()
          ? 'Microphone access blocked. Tap "aA" / Settings → Website Settings → Microphone → Allow, and turn on Settings → General → Keyboard → Enable Dictation.'
          : 'Microphone permission denied. Please allow microphone access in browser settings.',
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return {
        granted: false,
        error: 'No microphone detected on this device.',
      };
    }
    return {
      granted: false,
      error: isAppleMobileDevice()
        ? 'Could not access microphone on this iPad/iPhone. Check Settings → Safari → Microphone → Allow and Enable Dictation.'
        : 'Could not access microphone. Please check browser permissions.',
    };
  }
}

export function createSpeechRecognitionInstance(lang: VoiceLang = 'en-IN'): any | null {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;
  const isApple = isAppleMobileDevice();
  const rec = new Ctor();
  rec.lang = lang;
  // iOS/iPadOS Safari handles single-utterance sessions much more reliably than continuous=true
  rec.continuous = !isApple;
  rec.interimResults = true;
  rec.maxAlternatives = isApple ? 1 : 3;
  return rec;
}

export function stopVoicePrompt(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch { /* ignore */ }
}

export function speakVoicePrompt(text: string, onEnd?: () => void, lang: VoiceLang = 'en-IN'): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    utter.pitch = 1.0;
    utter.volume = 0.9;
    utter.lang = lang;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      onEnd?.();
    };
    utter.onend = finish;
    utter.onerror = finish;
    // Safety fallback if browser speechSynthesis never fires onend
    window.setTimeout(finish, Math.max(1500, text.length * 75));
    window.speechSynthesis.speak(utter);
  } catch {
    onEnd?.();
  }
}

export type VoiceNavCommand =
  | 'next'
  | 'skip'
  | 'back'
  | 'done'
  | 'submit'
  | 'fill_form'
  | 'preview'
  | 'add_medicine'
  | 'clear'
  | 'repeat';

export function detectVoiceCommand(raw: string): VoiceNavCommand | null {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/^(?:please|ok|okay|alright|hey|um|uh)\s+/i, '')
    .replace(/[.,!?]+$/g, '')
    .trim();
  if (!clean) return null;
  if (/^(?:submit|submit\s+prescription|save\s+prescription|save\s+and\s+complete|complete\s+prescription)$/i.test(clean)) {
    return 'submit';
  }
  if (/^(?:fill\s+form|open\s+form|manual\s+edit|edit\s+in\s+form|apply\s+to\s+form)$/i.test(clean)) {
    return 'fill_form';
  }
  if (/^(?:preview|show\s+preview|back\s+to\s+preview|go\s+to\s+preview)$/i.test(clean)) {
    return 'preview';
  }
  if (/^(?:next|next\s+(?:step|field|one)|go\s+(?:to\s+)?next|move\s+next|continue)(?:\s+please)?$/i.test(clean)) {
    return 'next';
  }
  if (/^(?:skip|skip\s+(?:this|it|field|step)|pass|nothing|no\s+thanks|no|nil|none)(?:\s+please)?$/i.test(clean)) {
    return 'skip';
  }
  if (/^(?:previous|prev|previous\s+(?:step|field|one)|go\s+(?:to\s+)?previous|back|go\s+back|last\s+(?:field|step))(?:\s+please)?$/i.test(clean)) {
    return 'back';
  }
  if (/^(?:done|finish|finished|complete|save|apply(?:\s+prescription)?)$/i.test(clean)) {
    return 'done';
  }
  if (/^(?:yes|yeah|yep|add(?:\s+another)?\s+medicine|another\s+medicine|next\s+medicine|new\s+medicine|one\s+more(?:\s+medicine)?)$/i.test(clean)) {
    return 'add_medicine';
  }
  if (/^(?:clear|reset|erase|remove|delete|clear\s+(?:this|field)|remove\s+this|delete\s+this)$/i.test(clean)) {
    return 'clear';
  }
  if (/^(?:repeat|say\s+again|pardon)$/i.test(clean)) {
    return 'repeat';
  }
  return null;
}

export type PreviewJumpStepId =
  | 'diagnosis'
  | 'notes'
  | 'med_type'
  | 'med_name'
  | 'med_dosage'
  | 'med_route'
  | 'med_frequency'
  | 'med_duration'
  | 'med_notes'
  | 'advice';

export function detectPreviewFieldTarget(raw: string): {
  stepId: PreviewJumpStepId;
  medIndex?: number;
} | null {
  const s = replaceSpokenDigits(raw.trim().toLowerCase());
  const medNumMatch = s.match(/\bmedicine\s*(?:number\s*)?(\d+)\b/) || s.match(/\b(\d+)(?:st|nd|rd|th)?\s*medicine\b/);
  const medIndex = medNumMatch ? Math.max(0, parseInt(medNumMatch[1], 10) - 1) : undefined;

  if (/\b(diagnosis|diagnoses)\b/.test(s)) return { stepId: 'diagnosis' };
  if (/\b(clinical\s+notes?|notes?|symptoms?)\b/.test(s)) return { stepId: 'notes' };
  if (/\b(advice|patient\s+advice)\b/.test(s)) return { stepId: 'advice' };
  if (/\b(type|medicine\s+type|form)\b/.test(s)) return { stepId: 'med_type', medIndex };
  if (/\b(dosage|dose|strength|count)\b/.test(s)) return { stepId: 'med_dosage', medIndex };
  if (/\b(route)\b/.test(s)) return { stepId: 'med_route', medIndex };
  if (/\b(frequency|timing|schedule)\b/.test(s)) return { stepId: 'med_frequency', medIndex };
  if (/\b(duration|days|weeks)\b/.test(s)) return { stepId: 'med_duration', medIndex };
  if (/\b(remarks?|instructions?)\b/.test(s)) return { stepId: 'med_notes', medIndex };
  if (/\b(medicine\s+name|medicine|medicines|drug|name)\b/.test(s) || medIndex !== undefined) {
    return { stepId: 'med_name', medIndex };
  }
  return null;
}

/**
 * Extracts an optional trailing navigation command from a longer utterance,
 * e.g. "Paracetamol 500mg next" -> { content: "Paracetamol 500mg", command: "next" }.
 */
export function splitTrailingVoiceCommand(raw: string): { content: string; command: VoiceNavCommand | null } {
  const exact = detectVoiceCommand(raw);
  if (exact) return { content: '', command: exact };

  const trimmed = raw.trim().replace(/[.,!?]+$/g, '').trim();
  const trailingMatch = trimmed.match(
    /^(.*?)(?:,|\s)+\b(next(?:\s+(?:field|step|one))?|skip(?:\s+(?:this|field))?|previous(?:\s+(?:field|step))?|go\s+back|done|finish)\s*$/i
  );
  if (trailingMatch && trailingMatch[1]?.trim()) {
    const cmd = detectVoiceCommand(trailingMatch[2]);
    if (cmd) {
      return { content: trailingMatch[1].trim(), command: cmd };
    }
  }
  return { content: trimmed, command: null };
}

const DIAGNOSIS_PREFIXES = [
  /^(the\s+)?diagnosis\s*(is|:)?\s*/i,
  /^patient\s+(has|having|with|diagnosed\s+with)\s*/i,
  /^diagnosed\s+(as|with)\s*/i,
];

const DIAGNOSIS_ALIASES: Record<string, string> = {
  'fever': 'FEVER',
  'viral fever': 'VIRAL FEVER',
  'acute febrile illness': 'AFI',
  'upper respiratory infection': 'URI',
  'upper respiratory tract infection': 'URTI',
  'urinary tract infection': 'UTI',
  'acute gastroenteritis': 'AGE',
  'hypertension': 'HTN',
  'high bp': 'HTN',
  'blood pressure': 'HTN',
  'diabetes': 'DM',
  'type 2 diabetes': 'T2DM',
  'cold and cough': 'URI',
  'common cold': 'URI',
  'gastritis': 'GASTRITIS',
  'migraine': 'MIGRAINE',
};

export function parseDiagnosisSpeech(raw: string): string[] {
  let text = raw.trim();
  if (!text) return [];
  for (const rx of DIAGNOSIS_PREFIXES) {
    text = text.replace(rx, '');
  }
  const parts = text
    .split(/\s*(?:,|\band\b|\bplus\b|&|;)\s*/i)
    .map((p) => p.trim().replace(/[.,!?]+$/g, ''))
    .filter((p) => p.length > 1);

  const unique = new Set<string>();
  for (const part of parts) {
    const lower = part.toLowerCase();
    const mapped = DIAGNOSIS_ALIASES[lower] || part.toUpperCase();
    if (mapped) unique.add(mapped);
  }
  return Array.from(unique);
}

const WORD_DIGITS: Record<string, string> = {
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  half: '0.5',
};

function replaceSpokenDigits(text: string): string {
  return text.replace(
    /\b(zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|half)\b/gi,
    (m) => WORD_DIGITS[m.toLowerCase()] ?? m
  );
}

export function normalizeFrequencySpeech(raw: string): string {
  const s = replaceSpokenDigits(raw.trim().toLowerCase());
  // Match triplet like "1-0-1", "1 0 1", "1, 0, 1"
  const triplet = s.match(/\b(\d(?:\.\d)?)\s*[-\s,./]+\s*(\d(?:\.\d)?)\s*[-\s,./]+\s*(\d(?:\.\d)?)\b/);
  if (triplet) {
    return `${triplet[1]}-${triplet[2]}-${triplet[3]}`;
  }
  if (/\b(stat|immediately|right now)\b/i.test(s)) return 'Stat';
  if (/\b(sos|as needed|when required|whenever needed|if needed)\b/i.test(s)) return 'SOS';
  if (/\b(four times|qid|4 times)\b/i.test(s)) return 'Four times daily';
  if (/\b(thrice|three times|tds|3 times|morning afternoon night|m a n)\b/i.test(s)) return '1-1-1';
  if (/\b(twice|two times|bd|bid|2 times|morning and night|morning night)\b/i.test(s)) return '1-0-1';
  if (/\b(morning and afternoon|morning afternoon)\b/i.test(s)) return '1-1-0';
  if (/\b(afternoon and night|afternoon night)\b/i.test(s)) return '0-1-1';
  if (/\b(once a day|once daily|od|morning only|every morning|in the morning)\b/i.test(s)) return '1-0-0';
  if (/\b(afternoon only|every afternoon)\b/i.test(s)) return '0-1-0';
  if (/\b(night only|hs|at night|every night|bedtime|before sleep|at bedtime)\b/i.test(s)) return '0-0-1';
  return raw.trim();
}

export function normalizeDurationSpeech(raw: string): string {
  const s = replaceSpokenDigits(raw.trim());
  const match = s.match(/(?:for\s+)?(\d+(?:\.\d+)?)\s*(day|days|week|weeks|month|months)\b/i);
  if (match) {
    const num = match[1];
    const unitRaw = match[2].toLowerCase();
    const unit =
      unitRaw.startsWith('day')
        ? Number(num) === 1 ? 'Day' : 'Days'
        : unitRaw.startsWith('week')
          ? Number(num) === 1 ? 'Week' : 'Weeks'
          : Number(num) === 1 ? 'Month' : 'Months';
    return `${num} ${unit}`;
  }
  return raw.trim();
}

const TYPE_PATTERNS: Array<{ rx: RegExp; type: string }> = [
  { rx: /\b(?:tablet|tablets|tabs?|tab\.?)\b/gi, type: 'Tab.' },
  { rx: /\b(?:capsule|capsules|caps?|cap\.?)\b/gi, type: 'Cap.' },
  { rx: /\b(?:syrup|syrups|syp\.?|suspension|liquid)\b/gi, type: 'Syp.' },
  { rx: /\b(?:injection|injections|inj\.?|ampoule|vial)\b/gi, type: 'Inj.' },
  { rx: /\b(?:ointment|ointments|oin\.?)\b/gi, type: 'Oin.' },
  { rx: /\b(?:cream|creams|cr\.?|gel|lotion)\b/gi, type: 'cr.' },
  { rx: /\b(?:drops?|eye\s+drops|ear\s+drops|nasal\s+drops)\b/gi, type: 'drops.' },
  { rx: /\b(?:suppository|suppositories|supp\.?)\b/gi, type: 'Supp.' },
  { rx: /\b(?:sachet|sachets|powder|sac)\b/gi, type: 'Sac' },
];

export function extractMedicineTypeSpeech(raw: string): { type: string | null; stripped: string } {
  let working = raw;
  let lastIndex = -1;
  let chosenType: string | null = null;

  for (const tp of TYPE_PATTERNS) {
    const rx = new RegExp(tp.rx.source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = rx.exec(working)) !== null) {
      if (match.index >= lastIndex) {
        lastIndex = match.index;
        chosenType = tp.type;
      }
    }
    working = working.replace(new RegExp(tp.rx.source, 'gi'), ' ');
  }
  return { type: chosenType, stripped: working };
}

export function normalizeRouteSpeech(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (/\b(i\.?v\.?|intravenous)\b/i.test(s)) return 'I.V';
  if (/\b(i\.?m\.?|intramuscular)\b/i.test(s)) return 'I.M';
  if (/\b(s\.?c\.?|subcutaneous)\b/i.test(s)) return 'S.C';
  if (/\b(external|topical|apply(?:\s+externally)?|skin)\b/i.test(s)) return 'External';
  if (/\b(inhalation|inhale|nebuli[sz]er)\b/i.test(s)) return 'Inhalation';
  if (/\b(sublingual|under\s+tongue)\b/i.test(s)) return 'Sublingual';
  if (/\b(oral|orally|by\s+mouth)\b/i.test(s)) return 'Oral';
  return raw.trim();
}

const COMMON_MEDICINES = [
  'Paracetamol',
  'Dolo',
  'Calpol',
  'Crocin',
  'Combiflam',
  'Amoxicillin',
  'Augmentin',
  'Azithromycin',
  'Cefixime',
  'Cefpodoxime',
  'Ciprofloxacin',
  'Ofloxacin',
  'Metronidazole',
  'Doxycycline',
  'Clavulanate',
  'Pantoprazole',
  'Omeprazole',
  'Rabeprazole',
  'Esomeprazole',
  'Ranitidine',
  'Domperidone',
  'Ondansetron',
  'Cetirizine',
  'Levocetirizine',
  'Montelukast',
  'Allegra',
  'Fexofenadine',
  'Atarax',
  'Ibuprofen',
  'Diclofenac',
  'Aceclofenac',
  'Naproxen',
  'Meftal',
  'Cyclopam',
  'Metformin',
  'Glimepiride',
  'Atorvastatin',
  'Rosuvastatin',
  'Amlodipine',
  'Telmisartan',
  'Losartan',
  'Ambroxol',
  'Salbutamol',
  'Levosalbutamol',
  'Budesonide',
  'Prednisolone',
  'Deflazacort',
  'Gelusil',
  'Digene',
  'Betadine',
  'Mupirocin',
  'Clotrimazole',
  'Calamine',
  'Becosules',
  'Shelcal',
  'Zincovit',
  'Limcee',
  'ORS',
];

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

function phoneticKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/z/g, 's')
    .replace(/[aeiou]+/g, 'a')
    .replace(/(.)\1+/g, '$1');
}

const LEARNED_MEDS_STORAGE_KEY = 'prescripto_learned_medicines_v1';
const LEARNED_VOCAB_STORAGE_KEY = 'prescripto_learned_voice_vocab_v1';
const LEARNED_MEDS_TTL_MS = 15 * 60 * 1000;
let memoryLearnedMeds: string[] = [];
let memoryLearnedFetchedAt = 0;

export interface GlobalVoiceVocabulary {
  medicines: string[];
  diagnoses: string[];
  orders: string[];
}

let memoryLearnedVocab: { diagnoses: string[]; orders: string[]; ts: number } = {
  diagnoses: [],
  orders: [],
  ts: 0,
};

function sanitizeVocabTerm(raw: string, minLen = 2, maxLen = 90): string | null {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < minLen || cleaned.length > maxLen) return null;
  if (/^[0-9.\-/\s]+$/.test(cleaned)) return null;
  if (!/[a-zA-Z]{2,}/.test(cleaned)) return null;
  return cleaned;
}

export function getCachedGlobalVoiceVocabulary(): GlobalVoiceVocabulary {
  let diagnoses = memoryLearnedVocab.diagnoses;
  let orders = memoryLearnedVocab.orders;
  if (diagnoses.length === 0 && orders.length === 0) {
    try {
      const raw = localStorage.getItem(LEARNED_VOCAB_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        diagnoses = Array.isArray(parsed?.diagnoses) ? parsed.diagnoses : [];
        orders = Array.isArray(parsed?.orders) ? parsed.orders : [];
        memoryLearnedVocab = { diagnoses, orders, ts: parsed?.ts || 0 };
      }
    } catch { /* ignore */ }
  }
  return {
    medicines: getCachedLearnedMedicines(),
    diagnoses,
    orders,
  };
}

function sanitizeLearnedMedicineName(raw: string): string | null {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 3 || cleaned.length > 80) return null;
  if (/^[0-9.\-/\s]+$/.test(cleaned)) return null;
  if (!/[a-zA-Z]{2,}/.test(cleaned)) return null;
  return cleaned;
}

export function getCachedLearnedMedicines(): string[] {
  if (memoryLearnedMeds.length > 0) return memoryLearnedMeds;
  try {
    const raw = localStorage.getItem(LEARNED_MEDS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.names)) {
        memoryLearnedMeds = parsed.names;
        memoryLearnedFetchedAt = parsed.ts || 0;
        return memoryLearnedMeds;
      }
    }
  } catch { /* ignore */ }
  return [];
}

/**
 * Fetches global learned medicine spellings across clinics (tiny cached payload, zero console noise).
 */
export async function fetchLearnedMedicines(clinicId?: string): Promise<string[]> {
  const cached = getCachedLearnedMedicines();
  if (cached.length > 0 && Date.now() - memoryLearnedFetchedAt < LEARNED_MEDS_TTL_MS) {
    return cached;
  }
  try {
    const { data, error } = await (supabase as any)
      .from('learned_medicines')
      .select('display_name')
      .order('usage_count', { ascending: false })
      .limit(120);

    if (!error && Array.isArray(data) && data.length > 0) {
      const names = Array.from(
        new Set(data.map((r: any) => sanitizeLearnedMedicineName(r?.display_name)).filter(Boolean) as string[])
      );
      memoryLearnedMeds = names;
      memoryLearnedFetchedAt = Date.now();
      try {
        localStorage.setItem(LEARNED_MEDS_STORAGE_KEY, JSON.stringify({ names, ts: memoryLearnedFetchedAt }));
      } catch { /* ignore */ }
      return names;
    }

    // Fallback: mine clinic's recent prescriptions silently if global table is not yet migrated
    if (clinicId) {
      const { data: rxRows } = await supabase
        .from('prescriptions')
        .select('medicines')
        .eq('clinic_id', clinicId)
        .order('created_at', { ascending: false })
        .limit(80);
      if (Array.isArray(rxRows)) {
        const extracted = new Set<string>(cached);
        for (const row of rxRows) {
          if (Array.isArray(row?.medicines)) {
            for (const m of row.medicines as any[]) {
              const s = sanitizeLearnedMedicineName(m?.name);
              if (s) extracted.add(s);
            }
          }
        }
        const names = Array.from(extracted).slice(0, 120);
        memoryLearnedMeds = names;
        memoryLearnedFetchedAt = Date.now();
        try {
          localStorage.setItem(LEARNED_MEDS_STORAGE_KEY, JSON.stringify({ names, ts: memoryLearnedFetchedAt }));
        } catch { /* ignore */ }
        return names;
      }
    }
  } catch { /* ignore */ }
  return cached;
}

/**
 * Remembers doctor-typed medicine names globally across clinics & devices in tiny storage.
 */
export async function learnMedicineNames(names: string[]): Promise<void> {
  const valid = Array.from(
    new Set(names.map((n) => sanitizeLearnedMedicineName(n)).filter(Boolean) as string[])
  );
  if (valid.length === 0) return;

  const merged = Array.from(new Set([...valid, ...getCachedLearnedMedicines()])).slice(0, 150);
  memoryLearnedMeds = merged;
  memoryLearnedFetchedAt = Date.now();
  try {
    localStorage.setItem(LEARNED_MEDS_STORAGE_KEY, JSON.stringify({ names: merged, ts: memoryLearnedFetchedAt }));
  } catch { /* ignore */ }

  try {
    await (supabase as any).rpc('upsert_learned_medicines', { p_names: valid });
  } catch {
    // Silent fallback if migration has not been run yet
  }
}

/**
 * Fetches global learned medicines, diagnoses, and custom orders shared across all clinics.
 */
export async function fetchGlobalVoiceVocabulary(clinicId?: string): Promise<GlobalVoiceVocabulary> {
  const medicines = await fetchLearnedMedicines(clinicId);
  const cached = getCachedGlobalVoiceVocabulary();
  if ((cached.diagnoses.length > 0 || cached.orders.length > 0) && Date.now() - memoryLearnedVocab.ts < LEARNED_MEDS_TTL_MS) {
    return { medicines, diagnoses: cached.diagnoses, orders: cached.orders };
  }

  let diagnoses = [...cached.diagnoses];
  let orders = [...cached.orders];
  try {
    const { data, error } = await (supabase as any)
      .from('learned_voice_terms')
      .select('category, display_text')
      .order('usage_count', { ascending: false })
      .limit(120);

    if (!error && Array.isArray(data) && data.length > 0) {
      const dxList = new Set<string>(diagnoses);
      const ordList = new Set<string>(orders);
      for (const row of data) {
        const clean = sanitizeVocabTerm(row?.display_text, 2, 95);
        if (!clean) continue;
        if (row.category === 'diagnosis') dxList.add(clean.toUpperCase());
        else if (row.category === 'order') ordList.add(clean);
      }
      diagnoses = Array.from(dxList).slice(0, 80);
      orders = Array.from(ordList).slice(0, 80);
    } else if (clinicId) {
      const { data: rxRows } = await supabase
        .from('prescriptions')
        .select('diagnosis, medicines, advice_image')
        .eq('clinic_id', clinicId)
        .order('created_at', { ascending: false })
        .limit(60);
      if (Array.isArray(rxRows)) {
        const dxSet = new Set<string>(diagnoses);
        const ordSet = new Set<string>(orders);
        for (const row of rxRows as any[]) {
          if (typeof row?.diagnosis === 'string') {
            row.diagnosis.split(/[/,;]+/).forEach((d: string) => {
              const s = sanitizeVocabTerm(d, 2, 60);
              if (s) dxSet.add(s.toUpperCase());
            });
          }
          if (Array.isArray(row?.medicines)) {
            row.medicines.forEach((m: any) => {
              const note = sanitizeVocabTerm(m?.notes, 3, 80);
              if (note) ordSet.add(note);
            });
          }
          if (typeof row?.advice_image === 'string' && !row.advice_image.startsWith('data:image') && !row.advice_image.startsWith('[')) {
            const adv = sanitizeVocabTerm(row.advice_image, 4, 95);
            if (adv) ordSet.add(adv);
          }
        }
        diagnoses = Array.from(dxSet).slice(0, 80);
        orders = Array.from(ordSet).slice(0, 80);
      }
    }
    memoryLearnedVocab = { diagnoses, orders, ts: Date.now() };
    try {
      localStorage.setItem(LEARNED_VOCAB_STORAGE_KEY, JSON.stringify(memoryLearnedVocab));
    } catch { /* ignore */ }
  } catch { /* ignore */ }

  return { medicines, diagnoses, orders };
}

/**
 * Saves newly spoken/typed medicines, diagnoses, and custom orders globally across all clinics.
 */
export async function learnVoiceVocabulary(vocab: {
  medicines?: string[];
  diagnoses?: string[];
  orders?: string[];
}): Promise<void> {
  const meds = Array.isArray(vocab.medicines) ? vocab.medicines : [];
  if (meds.length > 0) {
    void learnMedicineNames(meds);
  }

  const cleanDx = Array.from(
    new Set((vocab.diagnoses || []).map((d) => sanitizeVocabTerm(d, 2, 60)?.toUpperCase()).filter(Boolean) as string[])
  );
  const cleanOrders = Array.from(
    new Set((vocab.orders || []).map((o) => sanitizeVocabTerm(o, 3, 95)).filter(Boolean) as string[])
  );

  if (cleanDx.length === 0 && cleanOrders.length === 0) return;

  const cached = getCachedGlobalVoiceVocabulary();
  const mergedDx = Array.from(new Set([...cleanDx, ...cached.diagnoses])).slice(0, 80);
  const mergedOrders = Array.from(new Set([...cleanOrders, ...cached.orders])).slice(0, 80);
  memoryLearnedVocab = { diagnoses: mergedDx, orders: mergedOrders, ts: Date.now() };
  try {
    localStorage.setItem(LEARNED_VOCAB_STORAGE_KEY, JSON.stringify(memoryLearnedVocab));
  } catch { /* ignore */ }

  try {
    await (supabase as any).rpc('upsert_learned_voice_terms', {
      p_diagnoses: cleanDx,
      p_orders: cleanOrders,
    });
  } catch {
    // Silent fallback if table migration has not been run yet
  }
}

/**
 * Treats "remove", "delete", "clear", "erase", "drop", and "take out" identically across all clinics
 * when deleting a whole field or a specific medicine/diagnosis element.
 */
export function applyTargetedDeleteCommand(
  rawSpeech: string,
  currentState: StructuredVoiceRx
): {
  handled: boolean;
  nextState?: StructuredVoiceRx;
  changedSection?: 'diagnosis' | 'notes' | 'medicines' | 'advice';
  changedMedIdx?: number;
} {
  const clean = rawSpeech
    .trim()
    .replace(/^(?:please|ok|okay|hey|kindly)\s+/i, '')
    .replace(/[.,!?]+$/g, '')
    .trim();
  if (!clean) return { handled: false };

  // Compound commands (e.g. "remove URI and add fever") should still run through full AI mapping
  if (/\b(?:and|replace\s+with|instead|put|add|change\s+to)\b/i.test(clean)) {
    return { handled: false };
  }

  const deleteVerb = /^(?:remove|delete|clear|erase|drop|take\s+out)\s+(.+)$/i;
  const match = clean.match(deleteVerb);
  if (!match) return { handled: false };

  const target = match[1]
    .replace(/^(?:the|this|all\s+the|all|that)\s+/i, '')
    .replace(/\s+(?:please|now|field|entry|tag|item)$/i, '')
    .trim();
  if (!target) return { handled: false };

  const targetLower = target.toLowerCase();

  // 1. Whole-field deletion
  if (/^(?:diagnosis|diagnoses)$/i.test(targetLower)) {
    return {
      handled: true,
      nextState: { ...currentState, diagnoses: [] },
      changedSection: 'diagnosis',
    };
  }
  if (/^(?:clinical\s+notes?|notes?|symptoms?|history)$/i.test(targetLower)) {
    return {
      handled: true,
      nextState: { ...currentState, clinicalNotes: '' },
      changedSection: 'notes',
    };
  }
  if (/^(?:advice|patient\s+advice|follow[\s-]*up|instructions?)$/i.test(targetLower)) {
    return {
      handled: true,
      nextState: { ...currentState, advice: '' },
      changedSection: 'advice',
    };
  }
  if (/^(?:medicines?|drugs?|rx|medications?)$/i.test(targetLower) && /\ball\b/i.test(clean)) {
    return {
      handled: true,
      nextState: { ...currentState, medicines: [{ type: 'Tab.', name: '', route: 'Oral' }] },
      changedSection: 'medicines',
      changedMedIdx: 0,
    };
  }

  // 2. Specific medicine by index (e.g. "remove medicine 2", "delete second medicine", "remove last medicine")
  const ordMap: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, one: 1, two: 2, three: 3, four: 4, five: 5 };
  const medIdxMatch =
    targetLower.match(/^(?:medicine|med|tablet|drug)\s*(?:number\s*)?(\d+|first|second|third|fourth|fifth|one|two|three|four|five)$/i) ||
    targetLower.match(/^(\d+|first|second|third|fourth|fifth)(?:st|nd|rd|th)?\s+(?:medicine|med|tablet|drug)$/i);
  if (medIdxMatch || /^last\s+(?:medicine|med|tablet|drug)$/i.test(targetLower)) {
    const meds = currentState.medicines || [];
    const idx = /^last/i.test(targetLower)
      ? meds.length - 1
      : (ordMap[medIdxMatch![1].toLowerCase()] ?? parseInt(medIdxMatch![1], 10)) - 1;
    if (idx >= 0 && idx < meds.length) {
      const remaining = meds.filter((_, i) => i !== idx);
      return {
        handled: true,
        nextState: {
          ...currentState,
          medicines: remaining.length > 0 ? remaining : [{ type: 'Tab.', name: '', route: 'Oral' }],
        },
        changedSection: 'medicines',
        changedMedIdx: Math.max(0, Math.min(idx, remaining.length - 1)),
      };
    }
  }

  // 3. Specific element inside diagnoses or medicines (with optional "from diagnosis/medicines")
  const scoped = target.match(/^(.+?)\s+(?:from|in)\s+(diagnosis|diagnoses|medicines?|drugs?)$/i);
  const itemText = (scoped ? scoped[1] : target).trim();
  const scopeHint = scoped ? scoped[2].toLowerCase() : '';
  const itemLower = itemText.toLowerCase();

  if (!scopeHint || scopeHint.startsWith('diag')) {
    const existingDx = currentState.diagnoses || [];
    const matchedDxIdx = existingDx.findIndex(
      (d) => d.toLowerCase() === itemLower || d.toLowerCase().includes(itemLower)
    );
    if (matchedDxIdx !== -1) {
      return {
        handled: true,
        nextState: {
          ...currentState,
          diagnoses: existingDx.filter((_, i) => i !== matchedDxIdx),
        },
        changedSection: 'diagnosis',
      };
    }
  }

  if (!scopeHint || scopeHint.startsWith('med') || scopeHint.startsWith('drug')) {
    const existingMeds = currentState.medicines || [];
    const matchedMedIdx = existingMeds.findIndex((m) => {
      const n = (m.name || '').trim().toLowerCase();
      return n && (n === itemLower || n.includes(itemLower) || itemLower.includes(n));
    });
    if (matchedMedIdx !== -1) {
      const remaining = existingMeds.filter((_, i) => i !== matchedMedIdx);
      return {
        handled: true,
        nextState: {
          ...currentState,
          medicines: remaining.length > 0 ? remaining : [{ type: 'Tab.', name: '', route: 'Oral' }],
        },
        changedSection: 'medicines',
        changedMedIdx: Math.max(0, Math.min(matchedMedIdx, remaining.length - 1)),
      };
    }
  }

  return { handled: false };
}

export function correctMedicineName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return '';
  const allCandidates = Array.from(new Set([...getCachedLearnedMedicines(), ...COMMON_MEDICINES]));

  // Full multi-word match first (handles brand combinations like "Augmentin Duo", "Meftal Spas")
  const fullLower = trimmed.toLowerCase();
  const fullPKey = phoneticKey(fullLower);
  let fullBest: string | null = null;
  let fullBestScore = Infinity;
  for (const cand of allCandidates) {
    const cLower = cand.toLowerCase();
    if (cLower === fullLower) return cand;
    if (trimmed.includes(' ') || cand.includes(' ')) {
      const dist = levenshtein(fullLower, cLower);
      const maxAllowed = Math.max(2, Math.floor(cLower.length * 0.34));
      const pDist = levenshtein(fullPKey, phoneticKey(cLower));
      const score = Math.min(dist, pDist + 0.5);
      if ((dist <= maxAllowed || pDist <= 1) && score < fullBestScore) {
        fullBestScore = score;
        fullBest = cand;
      }
    }
  }
  if (fullBest) return fullBest;

  const words = trimmed.split(/\s+/);

  const corrected = words.map((word) => {
    if (/^\d+$/.test(word) || word.length < 4) return word;
    const lower = word.toLowerCase();
    const pKey = phoneticKey(lower);

    let bestMatch: string | null = null;
    let bestScore = Infinity;

    for (const candidate of allCandidates) {
      const cLower = candidate.toLowerCase();
      if (cLower === lower) return candidate;

      const dist = levenshtein(lower, cLower);
      const maxAllowed = Math.max(2, Math.floor(cLower.length * 0.38));
      const pDist = levenshtein(pKey, phoneticKey(cLower));
      const effectiveScore = Math.min(dist, pDist + 0.5);

      if ((dist <= maxAllowed || pDist <= 2) && effectiveScore < bestScore) {
        bestScore = effectiveScore;
        bestMatch = candidate;
      }
    }

    return bestMatch || word;
  });

  return corrected.join(' ');
}

/**
 * Parses a natural spoken medicine phrase such as:
 * "Tablet Paracetamol 650 mg 1-0-1 for 5 days after food"
 * into structured Medicine fields, while preserving any existing fields if only partial info is spoken.
 */
export function parseMedicineSpeech(raw: string, base?: Partial<Medicine>): Medicine {
  const original = replaceSpokenDigits(raw.trim());
  const { type: detectedType, stripped: afterType } = extractMedicineTypeSpeech(original);
  const medType = detectedType || base?.type || 'Tab.';
  let working = afterType;

  let route = base?.route || (medType === 'Inj.' ? 'I.M / I.V' : (medType === 'Oin.' || medType === 'cr.') ? 'External' : 'Oral');
  if (/\b(i\.?v\.?|intravenous)\b/i.test(working)) {
    route = 'I.V';
    working = working.replace(/\b(i\.?v\.?|intravenous)\b/gi, ' ');
  } else if (/\b(i\.?m\.?|intramuscular)\b/i.test(working)) {
    route = 'I.M';
    working = working.replace(/\b(i\.?m\.?|intramuscular)\b/gi, ' ');
  } else if (/\b(s\.?c\.?|subcutaneous)\b/i.test(working)) {
    route = 'S.C';
    working = working.replace(/\b(s\.?c\.?|subcutaneous)\b/gi, ' ');
  } else if (/\b(oral|orally|by\s+mouth)\b/i.test(working)) {
    route = 'Oral';
    working = working.replace(/\b(oral|orally|by\s+mouth)\b/gi, ' ');
  } else if (/\b(external|topical|apply\s+externally)\b/i.test(working)) {
    route = 'External';
    working = working.replace(/\b(external|topical|apply\s+externally)\b/gi, ' ');
  }

  // Extract remarks/notes
  let notes = base?.notes || '';
  const notesMatch = working.match(/\b(after food|before food|empty stomach|with food|after meals?|before meals?|at night|at bedtime|with warm water|with milk)\b/i);
  if (notesMatch) {
    const phrase = notesMatch[1];
    notes = phrase.charAt(0).toUpperCase() + phrase.slice(1).toLowerCase();
    working = working.replace(notesMatch[0], ' ');
  }

  // Extract duration
  let duration = base?.duration || '';
  const durMatch = working.match(/\b(?:for\s+)?(\d+(?:\.\d+)?)\s*(day|days|week|weeks|month|months)\b/i);
  if (durMatch) {
    duration = normalizeDurationSpeech(durMatch[0]);
    working = working.replace(durMatch[0], ' ');
  }

  // Extract frequency
  let frequency = base?.frequency || '';
  const freqTriplet = working.match(/\b(\d(?:\.\d)?)\s*[-\s,./]+\s*(\d(?:\.\d)?)\s*[-\s,./]+\s*(\d(?:\.\d)?)\b/);
  if (freqTriplet) {
    frequency = `${freqTriplet[1]}-${freqTriplet[2]}-${freqTriplet[3]}`;
    working = working.replace(freqTriplet[0], ' ');
  } else {
    const freqPhrase = working.match(/\b(stat|sos|four times(?: daily)?|thrice(?: daily)?|three times(?: daily)?|twice(?: daily)?|two times(?: daily)?|once(?: daily| a day)?|morning and night|at bedtime|bd|tds|qid|od|hs)\b/i);
    if (freqPhrase) {
      frequency = normalizeFrequencySpeech(freqPhrase[0]);
      working = working.replace(freqPhrase[0], ' ');
    }
  }

  // Extract dosage (e.g. 500 mg, 650mg, 5 ml, 1000 iu, 500 mcg)
  let dosage = base?.dosage || '';
  const doseMatch = working.match(/\b(\d+(?:\.\d+)?)\s*(mg|milligrams?|ml|milliliters?|mcg|grams?|gm|g|iu|%)\b/i);
  if (doseMatch) {
    const unitRaw = doseMatch[2].toLowerCase();
    const unit =
      unitRaw.startsWith('milligram') ? 'mg'
        : unitRaw.startsWith('milliliter') ? 'ml'
        : unitRaw.startsWith('gram') || unitRaw === 'gm' ? 'g'
        : unitRaw;
    dosage = `${doseMatch[1]}${unit}`;
    working = working.replace(doseMatch[0], ' ');
  }

  // Clean up remaining conversational filler & punctuation to isolate Medicine Name
  const cleanedName = working
    .replace(/\b(it'?s|this\s+is|that\s+is|ah|uh|um|er|for|take|give|add|medicine|with|and|the|to|of|an|a)\b/gi, ' ')
    .replace(/[.,!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawCapitalizedName = cleanedName
    ? cleanedName
        .split(' ')
        .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
        .join(' ')
    : base?.name || '';
  const capitalizedName = rawCapitalizedName ? correctMedicineName(rawCapitalizedName) : '';

  const isTopicalOrDrop = ['Oin.', 'cr.', 'drops.', 'Sac'].includes(medType);
  return {
    type: medType,
    name: capitalizedName,
    dosage: isTopicalOrDrop ? undefined : dosage,
    count: isTopicalOrDrop ? (dosage || base?.count || '1') : undefined,
    route,
    frequency,
    duration,
    notes,
  };
}

export type TvVoiceMode = 'tamil' | 'english' | 'both' | 'chime_only';

function pickBestVoice(langPrefix: string): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return (
    voices.find((v) => v.lang.toLowerCase() === langPrefix.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix.slice(0, 2).toLowerCase())) ||
    null
  );
}

export function speakTvPatientCall(opts: {
  tokenNumber: number | string;
  patientName: string;
  mode: TvVoiceMode;
  onEnd?: () => void;
}): void {
  if (opts.mode === 'chime_only' || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    opts.onEnd?.();
    return;
  }

  const cleanName = (opts.patientName || 'Patient').replace(/^(Mr\.|Mrs\.|Ms\.|Mast\.|Miss|Dr\.)\s+/i, '').trim();
  const tamilPhrase = `டோக்கன் எண் ${opts.tokenNumber}. ${cleanName}, தயவுசெய்து மருத்துவர் அறைக்கு வாருங்கள்.`;
  const englishPhrase = `Token number ${opts.tokenNumber}. ${opts.patientName || 'Patient'}, please proceed to the doctor's consultation room.`;

  try {
    window.speechSynthesis.cancel();
    const queue: { text: string; lang: string; rate: number }[] = [];
    if (opts.mode === 'tamil' || opts.mode === 'both') {
      queue.push({ text: tamilPhrase, lang: 'ta-IN', rate: 0.92 });
    }
    if (opts.mode === 'english' || opts.mode === 'both') {
      queue.push({ text: englishPhrase, lang: 'en-IN', rate: 0.95 });
    }

    const speakNext = (idx: number) => {
      if (idx >= queue.length) {
        opts.onEnd?.();
        return;
      }
      const item = queue[idx];
      const utter = new SpeechSynthesisUtterance(item.text);
      utter.lang = item.lang;
      utter.rate = item.rate;
      utter.pitch = 1.02;
      utter.volume = 1.0;
      const voice = pickBestVoice(item.lang);
      if (voice) utter.voice = voice;

      let advanced = false;
      const advance = () => {
        if (advanced) return;
        advanced = true;
        speakNext(idx + 1);
      };
      utter.onend = advance;
      utter.onerror = advance;
      window.setTimeout(advance, Math.max(2500, item.text.length * 100));
      window.speechSynthesis.speak(utter);
    };

    speakNext(0);
  } catch {
    opts.onEnd?.();
  }
}

export interface StructuredVoiceVitals {
  weight?: string;
  blood_pressure?: string;
  pulse_rate?: string;
  spo2?: string;
  temperature?: string;
  cbg?: string;
}

export interface StructuredVoiceRx {
  diagnoses: string[];
  clinicalNotes: string;
  vitals?: StructuredVoiceVitals;
  medicines: Medicine[];
  advice: string;
}

export interface VoiceRxAIResult {
  rx: StructuredVoiceRx | null;
  fallbackReason?: 'edge_fn_outdated' | 'auth_or_network' | 'gemini_error';
  detail?: string;
}

const VALID_MED_TYPES = new Set(['Tab.', 'Cap.', 'Syp.', 'Inj.', 'Oin.', 'cr.', 'drops.', 'Supp.', 'Sac']);

/**
 * Lightweight local transliteration & normalization for Tamil Web Speech API output
 * when offline or while waiting for the Gemini Edge Function to be deployed.
 */
export function normalizeTamilClinicalTranscript(raw: string): string {
  const replacements: [RegExp, string][] = [
    // Tamil script medical & phonetic normalization
    [/பாராசிட்டமால்|பாராசெட்டமால்|பாராசமால்/g, ' Paracetamol '],
    [/டோலோ/g, ' Dolo '],
    [/அமாக்சிசிலின்|அமாக்சிலின்/g, ' Amoxicillin '],
    [/அசித்ரோமைசின்/g, ' Azithromycin '],
    [/சிட்ரிசின்|செட்ரிசின்/g, ' Cetirizine '],
    [/பான்டோப்|பேன்டோப்/g, ' Pantop '],
    [/மோன்டேர்/g, ' Montair '],
    [/டேப்லெட்|மாத்திரை/g, ' Tablet '],
    [/கேப்ஸ்யூல்/g, ' Capsule '],
    [/சிரப்/g, ' Syrup '],
    [/இன்ஜெக்ஷன்|ஊசி/g, ' Injection '],
    [/எம்\s*ஜி/g, ' mg '],
    [/எம்\s*எல்/g, ' ml '],
    [/ஃபீவர்|காய்ச்சல்/g, ' Fever '],
    [/கோல்டு|சளி/g, ' URI Cold '],
    [/காஃப்|இருமல்/g, ' Cough '],
    [/ஒன் நாட் டூ/g, ' 102 '],
    [/டிகிரி/g, ' °F '],
    [/காலைல?\s*(?:ஒன்று|ஒன்னு)?\s*(?:மதியம்\s*(?:ஒன்று|ஒன்னு)?\s*)?(?:நைட்|இரவு)\s*(?:ஒன்று|ஒன்னு)?/g, ' 1-0-1 '],
    [/காலைல?\s*மதியம்\s*(?:நைட்|இரவு)/g, ' 1-1-1 '],
    [/மூணு\s*வேளை/g, ' 1-1-1 '],
    [/நைட்\s*மட்டும்|இரவு\s*மட்டும்/g, ' 0-0-1 '],
    [/சாப்பாட்டுக்கு\s*(?:முன்னாடி|முன்)/g, ' before food '],
    [/சாப்பாட்டுக்கு\s*(?:பின்னாடி|அப்புறம்|பின்)/g, ' after food '],
    [/அட்வைஸ்/g, ' advice '],
    [/நல்லா\s*ரெஸ்ட்\s*(?:எடுக்க\s*சொல்லு)?|ரெஸ்ட்\s*எடுக்க/g, ' take adequate rest '],
    [/தண்ணி\s*(?:நிறைய\s*)?(?:குடிக்க\s*சொல்லு)?/g, ' drink plenty of water '],
    [/மூணு\s*நாள்/g, ' 3 days '],
    [/அஞ்சு\s*நாள்/g, ' 5 days '],
    [/ஒரு\s*வாரம்/g, ' 1 week '],
    [/ஒன்று|ஒன்னு/g, ' 1 '],
    [/ரெண்டு/g, ' 2 '],
    [/ஹே|அது\s*வந்து|அண்ட்\s*தென்|தென்|சோ|அதனால்|நல்லா\s*இருக்கு|ஒரு|வந்து|சொல்லு|இருக்கு/g, ' '],
    // Romanized Tanglish normalization
    [/\b(?:kaichal|katchal|kaychal)\b/gi, ' Fever '],
    [/\bsali\b/gi, ' URI Cold '],
    [/\birumal\b/gi, ' Cough '],
    [/\bthalai\s*vali\b/gi, ' Headache '],
    [/\bmaathirai\b/gi, ' Tablet '],
    [/\boosi\b/gi, ' Injection '],
    [/\b(?:kalaila|kaalaila)\s*(?:onnu|1)?\s*(?:night|iravu)\s*(?:onnu|1)?\b/gi, ' 1-0-1 '],
    [/\bmoonu\s*velai\b/gi, ' 1-1-1 '],
    [/\b(?:sa?padukku|sapadu)\s*(?:munnadi|mun)\b/gi, ' before food '],
    [/\b(?:sa?padukku|sapadu)\s*(?:apram|pinnadi|pin)\b/gi, ' after food '],
    [/\bmoonu\s*naal\b/gi, ' 3 days '],
    [/\banju\s*naal\b/gi, ' 5 days '],
    [/\b(?:oru|1)\s*vaaram\b/gi, ' 1 week '],
    [/\bthanni\s*(?:neraya|niraya)?\s*kudi\b/gi, ' drink plenty of water '],
    [/\b(?:nalla\s*)?rest\s*edu(?:nga|ka)?\b/gi, ' take adequate rest '],
    [/\b(?:podu|sollu|vandu|vandhu|iruku|irukku)\b/gi, ' '],
    // Japanese offline safety net
    [/カロナール|アセトアミノフェン|パラセタモール/g, ' Paracetamol '],
    [/ロキソニン/g, ' Loxoprofen '],
    [/ムコダイン/g, ' Carbocisteine '],
    [/アモキシシリン/g, ' Amoxicillin '],
    [/発熱/g, ' Fever '],
    [/風邪|かぜ/g, ' URI '],
    [/1日3回|毎食後/g, ' 1-1-1 after food '],
    [/1日2回|朝夕食後/g, ' 1-0-1 after food '],
    [/就寝前|寝る前/g, ' 0-0-1 at bedtime '],
    [/食前/g, ' before food '],
    [/食後/g, ' after food '],
    [/(\d+)\s*日分/g, ' $1 days '],
  ];

  let out = raw;
  for (const [pattern, rep] of replacements) {
    out = out.replace(pattern, rep);
  }
  return out.replace(/\s+/g, ' ').trim();
}

export async function parseVoiceRxWithAI(opts: {
  transcript: string;
  currentStep: string;
  activeMedIndex: number;
  currentState: StructuredVoiceRx;
  languageHint?: VoiceLang;
  alternatives?: string[];
  knownMedicines?: string[];
  knownDiagnoses?: string[];
  knownOrders?: string[];
}): Promise<VoiceRxAIResult> {
  const text = opts.transcript.trim();
  if (!text || text.length < 2) return { rx: null };
  try {
    const cachedVocab = getCachedGlobalVoiceVocabulary();
    const knownMeds = (opts.knownMedicines && opts.knownMedicines.length > 0
      ? opts.knownMedicines
      : cachedVocab.medicines
    ).slice(0, 80);
    const knownDiagnoses = (opts.knownDiagnoses && opts.knownDiagnoses.length > 0
      ? opts.knownDiagnoses
      : cachedVocab.diagnoses
    ).slice(0, 50);
    const knownOrders = (opts.knownOrders && opts.knownOrders.length > 0
      ? opts.knownOrders
      : cachedVocab.orders
    ).slice(0, 50);

    const { data, error } = await supabase.functions.invoke('prescripto-piko', {
      body: {
        mode: 'parse_voice_rx',
        message: text.slice(0, 1800),
        currentStep: opts.currentStep,
        activeMedIndex: opts.activeMedIndex,
        currentState: opts.currentState,
        languageHint: opts.languageHint || 'en-IN',
        alternatives: opts.alternatives?.slice(0, 4) || [],
        knownMedicines: knownMeds,
        knownDiagnoses,
        knownOrders,
      },
    });
    if (error) {
      return { rx: null, fallbackReason: 'auth_or_network', detail: error.message };
    }
    // If Edge Function is older deployment without parse_voice_rx, it returns { text } without structuredRx
    if (!data?.structuredRx) {
      const isOlderEdgeFn = typeof data?.text === 'string' && !data?.geminiError && data?.fallback !== true;
      return {
        rx: null,
        fallbackReason: isOlderEdgeFn ? 'edge_fn_outdated' : 'gemini_error',
        detail: data?.geminiError || (isOlderEdgeFn ? 'Deploy updated prescripto-piko Edge Function' : undefined),
      };
    }
    return { rx: normalizeStructuredRxPayload(data.structuredRx, opts.currentState) };
  } catch (err: any) {
    return { rx: null, fallbackReason: 'auth_or_network', detail: err?.message };
  }
}

function normalizeStructuredRxPayload(rx: any, currentState: StructuredVoiceRx): StructuredVoiceRx {
  const diagnoses: string[] = Array.isArray(rx?.diagnoses)
    ? Array.from(new Set(rx.diagnoses.map((d: any) => String(d || '').trim().toUpperCase()).filter(Boolean)))
    : currentState.diagnoses;

  const clinicalNotes = typeof rx?.clinicalNotes === 'string' ? rx.clinicalNotes.trim() : currentState.clinicalNotes;
  const advice = typeof rx?.advice === 'string' ? rx.advice.trim() : currentState.advice;

  const cleanVitalVal = (val: any, isBp = false): string | undefined => {
    if (val === undefined || val === null) return undefined;
    const s = String(val).trim();
    if (!s) return undefined;
    if (isBp) {
      const bpMatch = s.match(/(\d{2,3}\s*\/\s*\d{2,3})/);
      return bpMatch ? bpMatch[1].replace(/\s+/g, '') : undefined;
    }
    const numMatch = s.match(/(\d+(?:\.\d+)?)/);
    return numMatch ? numMatch[1] : undefined;
  };

  const rawV = rx?.vitals && typeof rx.vitals === 'object' ? rx.vitals : {};
  const vitals: StructuredVoiceVitals | undefined = (() => {
    const merged: StructuredVoiceVitals = {
      weight: cleanVitalVal(rawV.weight) ?? currentState.vitals?.weight,
      blood_pressure: cleanVitalVal(rawV.blood_pressure, true) ?? currentState.vitals?.blood_pressure,
      pulse_rate: cleanVitalVal(rawV.pulse_rate) ?? currentState.vitals?.pulse_rate,
      spo2: cleanVitalVal(rawV.spo2) ?? currentState.vitals?.spo2,
      temperature: cleanVitalVal(rawV.temperature) ?? currentState.vitals?.temperature,
      cbg: cleanVitalVal(rawV.cbg) ?? currentState.vitals?.cbg,
    };
    const hasAny = Object.values(merged).some((v) => typeof v === 'string' && v.length > 0);
    return hasAny ? merged : undefined;
  })();

  const medicines: Medicine[] = Array.isArray(rx?.medicines) && rx.medicines.length > 0
    ? rx.medicines.map((m: any) => {
        const medType = VALID_MED_TYPES.has(m?.type) ? m.type : 'Tab.';
        const isTopical = ['Oin.', 'cr.', 'drops.', 'Sac'].includes(medType);
        return {
          type: medType,
          name: correctMedicineName(String(m?.name || '').trim()),
          dosage: isTopical ? undefined : (String(m?.dosage || '').trim() || undefined),
          count: isTopical ? (String(m?.count || m?.dosage || '').trim() || undefined) : undefined,
          route: String(m?.route || '').trim() || (medType === 'Inj.' ? 'I.M / I.V' : isTopical ? 'External' : 'Oral'),
          frequency: String(m?.frequency || '').trim(),
          duration: String(m?.duration || '').trim(),
          notes: String(m?.notes || '').trim(),
        };
      })
    : currentState.medicines;

  return { diagnoses, clinicalNotes, vitals, medicines, advice };
}

export function isMediaRecorderSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return Boolean(typeof (window as any).MediaRecorder === 'function' && navigator.mediaDevices?.getUserMedia);
}

export function pickSupportedAudioMimeType(): string {
  if (typeof window === 'undefined' || typeof (window as any).MediaRecorder === 'undefined') {
    return 'audio/mp4';
  }
  const MR = (window as any).MediaRecorder;
  const candidates = isAppleMobileDevice()
    ? ['audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const type of candidates) {
    try {
      if (typeof MR.isTypeSupported === 'function' && MR.isTypeSupported(type)) {
        return type;
      }
    } catch { /* ignore */ }
  }
  return isAppleMobileDevice() ? 'audio/mp4' : 'audio/webm';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio'));
    reader.readAsDataURL(blob);
  });
}

export async function transcribeVoiceRxAudioWithAI(opts: {
  audioBlob: Blob;
  mimeType: string;
  currentStep: string;
  activeMedIndex: number;
  currentState: StructuredVoiceRx;
  languageHint?: VoiceLang;
  knownMedicines?: string[];
  knownDiagnoses?: string[];
  knownOrders?: string[];
}): Promise<VoiceRxAIResult & { transcript?: string }> {
  if (!opts.audioBlob || opts.audioBlob.size < 400) {
    return { rx: null, detail: 'Recording was too short or silent.' };
  }
  try {
    const audioBase64 = await blobToBase64(opts.audioBlob);
    if (!audioBase64 || audioBase64.length > 6_000_000) {
      return { rx: null, fallbackReason: 'gemini_error', detail: 'Recording too large. Keep each clip under ~2 minutes.' };
    }
    const cachedVocab = getCachedGlobalVoiceVocabulary();
    const knownMeds = (opts.knownMedicines && opts.knownMedicines.length > 0
      ? opts.knownMedicines
      : cachedVocab.medicines
    ).slice(0, 80);
    const knownDiagnoses = (opts.knownDiagnoses && opts.knownDiagnoses.length > 0
      ? opts.knownDiagnoses
      : cachedVocab.diagnoses
    ).slice(0, 50);
    const knownOrders = (opts.knownOrders && opts.knownOrders.length > 0
      ? opts.knownOrders
      : cachedVocab.orders
    ).slice(0, 50);

    const cleanMime = (opts.mimeType || opts.audioBlob.type || 'audio/mp4').split(';')[0].trim() || 'audio/mp4';
    const { data, error } = await supabase.functions.invoke('prescripto-piko', {
      body: {
        mode: 'parse_voice_rx',
        audioBase64,
        audioMimeType: cleanMime,
        currentStep: opts.currentStep,
        activeMedIndex: opts.activeMedIndex,
        currentState: opts.currentState,
        languageHint: opts.languageHint || 'en-IN',
        knownMedicines: knownMeds,
        knownDiagnoses,
        knownOrders,
      },
    });
    if (error) {
      return { rx: null, fallbackReason: 'auth_or_network', detail: error.message };
    }
    if (!data?.structuredRx) {
      const isOlderEdgeFn = typeof data?.text === 'string' && !data?.geminiError && data?.fallback !== true;
      return {
        rx: null,
        fallbackReason: isOlderEdgeFn ? 'edge_fn_outdated' : 'gemini_error',
        detail: data?.geminiError || (isOlderEdgeFn ? 'Deploy updated prescripto-piko Edge Function to enable Cloud Voice Rx.' : undefined),
      };
    }
    const transcript = typeof data?.transcript === 'string' ? data.transcript.trim() : undefined;
    return {
      rx: normalizeStructuredRxPayload(data.structuredRx, opts.currentState),
      transcript,
    };
  } catch (err: any) {
    return { rx: null, fallbackReason: 'auth_or_network', detail: err?.message };
  }
}
