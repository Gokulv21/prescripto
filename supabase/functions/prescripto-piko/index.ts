import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// 1. Strict CORS Allowlist
const ALLOWED_ORIGIN_PATTERNS = [
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
  /^capacitor:\/\/localhost$/,
  /^ionic:\/\/localhost$/,
  /^https:\/\/([a-zA-Z0-9-]+\.)?github\.io$/,
  /^https:\/\/([a-zA-Z0-9-]+\.)?vercel\.app$/,
]

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return false
  return ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin))
}

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('origin')
  const allowed = isOriginAllowed(origin)
  return {
    'Access-Control-Allow-Origin': allowed ? (origin as string) : 'null',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}

// Remove direct identifiers before sending clinical context to the AI provider.
function redactPii(value: string): string {
  return String(value || '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[EMAIL REDACTED]')
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[PHONE REDACTED]')
    .replace(/\b\d{10,}\b/g, '[NUMBER REDACTED]')
}

const MODEL_CACHE_TTL_MS = 30 * 60 * 1000
let cachedDiscoveredModels: string[] | null = null
let cachedModelsFetchedAt = 0

serve(async (req) => {
  const origin = req.headers.get('origin')
  const corsHeaders = getCorsHeaders(req)

  // Handle preflight OPTIONS request
  if (req.method === 'OPTIONS') {
    if (origin && !isOriginAllowed(origin)) {
      return new Response('Forbidden origin', { status: 403 })
    }
    return new Response('ok', { headers: corsHeaders })
  }

  // Reject unauthorized origins for actual POST requests
  if (origin && !isOriginAllowed(origin)) {
    return new Response(
      JSON.stringify({ error: 'Access denied: Unauthorized domain origin.' }),
      { headers: { 'Content-Type': 'application/json' }, status: 403 }
    )
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? ''

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    })

    // 1. Verify user authentication (Reject unauthenticated users)
    const { data: { user }, error: userError } = await supabaseClient.auth.getUser()
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized user session.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // 2. Validate request input & payload size
    const body = await req.json().catch(() => ({}))
    const { message, mode, currentStep, activeMedIndex, currentState, languageHint, alternatives, knownMedicines, knownDiagnoses, knownOrders, clinicId, userRole, clinicContext, history, imageBase64, imageMimeType, extraImages, audioBase64, audioMimeType } = body

    const validExtraImages = Array.isArray(extraImages)
      ? extraImages.filter((img: any) => typeof img?.base64 === 'string' && img.base64.length > 0).slice(0, 4)
      : []
    const hasImage = (typeof imageBase64 === 'string' && imageBase64.length > 0) || validExtraImages.length > 0
    const hasAudio = typeof audioBase64 === 'string' && audioBase64.length > 0
    if ((!message || typeof message !== 'string' || message.trim().length === 0) && !hasImage && !hasAudio) {
      return new Response(JSON.stringify({ error: 'Invalid query: message content, image, or audio is required.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (hasAudio && audioBase64.length > 6_000_000) {
      return new Response(JSON.stringify({ error: 'Audio recording is too large. Please keep each recording under ~2 minutes.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Input length limit: Cap to 2000 characters to prevent token exhaustion attacks
    if (typeof message === 'string' && message.length > 2000) {
      return new Response(JSON.stringify({ error: 'Query exceeds max length limit of 2000 characters.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // 3. Rate Limit Enforcement: 60/min for real-time Voice Rx structuring, 20/min for Piko chat queries
    const isVoiceParse = mode === 'parse_voice_rx'
    const { data: rateAllowed } = await supabaseClient.rpc('check_rate_limit', {
      p_identifier: user.id,
      p_bucket: isVoiceParse ? 'voice-rx-parse' : 'nova-ai-query',
      p_max_requests: isVoiceParse ? 60 : 20,
      p_interval_seconds: 60,
    })

    if (rateAllowed === false) {
      return new Response(
        JSON.stringify({ error: 'Rate limit exceeded: Please wait a moment before sending more AI queries.' }),
        { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // 3b. Server-side identity + clinic authorization (never trust client clinicId/userRole)
    const { data: callerProfile, error: callerProfileError } = await supabaseClient
      .from('profiles')
      .select('clinic_id, role, is_superadmin')
      .eq('user_id', user.id)
      .maybeSingle()

    if (callerProfileError || !callerProfile) {
      return new Response(JSON.stringify({ error: 'Forbidden: user profile not found.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const callerIsSuper =
      callerProfile.is_superadmin === true || String(callerProfile.role || '').toLowerCase() === 'superadmin'
    const callerClinicId = callerProfile.clinic_id || null
    const requestedClinicId = typeof clinicId === 'string' && clinicId.trim() ? clinicId.trim() : null

    if (!callerIsSuper && requestedClinicId && requestedClinicId !== callerClinicId) {
      return new Response(JSON.stringify({ error: 'Forbidden: clinic access denied.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const effectiveClinicId = callerIsSuper ? requestedClinicId : callerClinicId
    const effectiveUserRole = callerIsSuper ? 'superadmin' : String(callerProfile.role || 'staff')
    const safeClinicContext = redactPii(typeof clinicContext === 'string' ? clinicContext.slice(0, 2000) : '')

    // 4. Explicit patient lookup with strict clinic multi-tenant isolation
    const qLower = typeof message === 'string' ? message.toLowerCase().trim() : ''
    const isExplicitPatientLookup =
      qLower.length > 0 && (
        /^(find|search|lookup|open|show|fetch|get)\s+(patient|record|details)\b/i.test(qLower) ||
        /\b(search patient|find patient|lookup patient|patient details|patient record|patient profile|patient history|details for patient|details of patient|patient pathi|patient oda)\b/i.test(qLower)
      )

    let patientMatches: any[] = []
    if (isExplicitPatientLookup && effectiveClinicId) {
      const clean = message
        .replace(/\b(search|patient|find|lookup|open|show|fetch|get|details|record|history|profile|for|of|the|give|me|please|pathi|oda|venum)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      if (clean.length >= 2) {
        const { data } = await supabaseClient
          .from('patients')
          .select('id, name, title, age, sex, phone, registration_id, reg_no, last_opened_at')
          .eq('clinic_id', effectiveClinicId)
          .ilike('name', `%${clean}%`)
          .limit(5)
        patientMatches = data || []
      }
    }

    // Strip phone numbers before sharing matched patient context with the AI provider
    const safePatientMatches = patientMatches.map((p: any) => {
      const { phone: _phone, ...rest } = p || {}
      return rest
    })

    // 5. Call Google Gemini AI with server-side secret API key (zero client leakage)
    const modelErrors: string[] = []
    if (geminiApiKey) {
      // Cached model discovery prioritizing active 3.5 / 3.0 / latest Gemini Flash models
      let modelsToTry = [
        'gemini-3.5-flash-lite',
        'gemini-3.0-flash',
        'gemini-3-flash-preview',
        'gemini-flash-lite-latest',
        'gemini-flash-latest',
        'gemini-2.0-flash',
        'gemini-2.5-flash-lite',
        'gemini-2.5-flash',
      ]

      const now = Date.now()
      if (cachedDiscoveredModels && now - cachedModelsFetchedAt < MODEL_CACHE_TTL_MS) {
        modelsToTry = cachedDiscoveredModels
      } else {
        try {
          const listController = new AbortController()
          const listTimer = setTimeout(() => listController.abort(), 1400)
          const listRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiApiKey)}&pageSize=60`,
            { signal: listController.signal }
          )
          clearTimeout(listTimer)
          if (listRes.ok) {
            const listJson = await listRes.json()
            const discovered = (listJson?.models || [])
              .filter((m: any) =>
                Array.isArray(m?.supportedGenerationMethods) &&
                m.supportedGenerationMethods.includes('generateContent') &&
                typeof m?.name === 'string' &&
                m.name.includes('gemini-') &&
                !/(embedding|imagen|veo|tts|audio|live|robotics|computer-use|image-generation|-image\b|preview-image|aqa)/i.test(m.name)
              )
              .map((m: any) => String(m.name).replace(/^models\//, ''))

            if (discovered.length > 0) {
              discovered.sort((a: string, b: string) => {
                const score = (id: string) =>
                  (id.includes('3.5-flash') ? 55 : 0) +
                  ((id.includes('3.0-flash') || id.includes('3-flash')) ? 45 : 0) +
                  ((id.includes('flash-latest') || id.includes('flash-lite-latest')) ? 35 : 0) +
                  (id.includes('2.0-flash') ? 28 : 0) +
                  (id.includes('flash') ? 15 : 0) +
                  (id.includes('lite') ? 6 : 0) -
                  (id.includes('2.5-flash') ? 25 : 0) -
                  (id.includes('pro') ? 10 : 0) -
                  (id.includes('preview') || id.includes('exp') ? 8 : 0)
                return score(b) - score(a)
              })
              modelsToTry = [...new Set([...discovered, ...modelsToTry])]
              cachedDiscoveredModels = modelsToTry
              cachedModelsFetchedAt = now
            }
          }
        } catch {
          // Fallback to static fast presets if listModels times out
        }
      }

      const systemInstruction = `You are Google Gemini acting as "ぴこ AI" (Piko AI), a helpful clinical, medical, and clinic-operations AI assistant engineered by Zevox for PreScripto.
User Role: ${effectiveUserRole}

Rules:
1. Answer ANY question directly, accurately, and naturally — just as Google Gemini would answer it (clinical/medical, pharmacology/dosing, general knowledge, coding, daily topics, or PreScripto operations).
2. If asked who you are, introduce yourself as ぴこ AI (Piko AI) by Zevox for PreScripto, and elaborate that "Piko" (ぴこ) means playful, bright, and lively in Japanese—bringing a warm, approachable, yet clinically precise spirit to everyday clinic workflows.
3. NEVER inject unrelated PreScripto UI instructions, clinic boilerplate, or navigation steps unless the user specifically asked about PreScripto software or their clinic/patients.
4. Match the user's language naturally (Tamil script, Tanglish, or English).
5. When analyzing ANY uploaded clinical image (X-ray, lab report, ECG, prescription, or clinical photo), deliver a thorough, high-precision, doctor-ready breakdown:
   - **Lab Reports**: Present ALL visible values in a clean Markdown table (\`| Test / Parameter | Value | Reference Range | Status |\`), clearly marking **High (↑)**, **Low (↓)**, or **Normal**, followed by **Key Clinical Interpretation**, **Possible Causes**, and **Suggested Next Steps**.
   - **X-rays / Scans / ECG / Clinical Photos**: Organize into **Modality & View**, **Systematic Observations** (bulleted), **Key Impression**, and **Clinical Correlation / Red Flags**.
   - **Prescriptions (Typed or Handwritten)**: Read and transcribe **any doctor's handwritten prescription** (past, present, or future pages) carefully — even cursive or clinical abbreviations ('OD', 'BD', 'TDS', 'HS', 'SOS', 'Tab.', 'Syp.'). Extract medicines into a Markdown table ('| Medicine | Dosage | Frequency | Duration |') and answer any clinical doubt about them clearly.
   - Always note if any part of the image is blurry/unreadable rather than guessing values.
6. Use the PreScripto context below ONLY when relevant to a clinic/patient/software question:
${safeClinicContext ? `\n${safeClinicContext}\n` : ''}`

      const turns: { role: 'user' | 'model'; parts: any[] }[] = []
      if (Array.isArray(history)) {
        for (const h of history.slice(-6)) {
          if (!h?.text) continue
          const role = h.sender === 'user' ? 'user' : 'model'
          if (turns.length === 0 && role !== 'user') continue
          if (turns.length > 0 && turns[turns.length - 1].role === role) {
            turns[turns.length - 1].parts[0].text += `\n${redactPii(String(h.text))}`
          } else {
            turns.push({ role, parts: [{ text: redactPii(String(h.text)) }] })
          }
        }
      }

      const safeMessage = redactPii(
        typeof message === 'string' && message.trim()
          ? message.trim()
          : 'Analyze this clinical image and summarize key findings.'
      )
      const userPrompt = safePatientMatches.length > 0
        ? `${safeMessage}\n\nMatching Patients found in clinic: ${JSON.stringify(safePatientMatches)}`
        : safeMessage
      const currentParts: any[] = [{ text: userPrompt }]
      if (typeof imageBase64 === 'string' && imageBase64.length > 0) {
        currentParts.push({
          inlineData: {
            mimeType: typeof imageMimeType === 'string' && imageMimeType ? imageMimeType : 'image/jpeg',
            data: imageBase64,
          },
        })
      }
      for (const extra of validExtraImages) {
        if (extra.label) {
          currentParts.push({ text: `[${String(extra.label)}]` })
        }
        currentParts.push({
          inlineData: {
            mimeType: typeof extra.mimeType === 'string' && extra.mimeType ? extra.mimeType : 'image/jpeg',
            data: extra.base64,
          },
        })
      }
      if (turns.length > 0 && turns[turns.length - 1].role === 'user') {
        turns[turns.length - 1].parts.push(...currentParts)
      } else {
        turns.push({ role: 'user', parts: currentParts })
      }

      const callModel = async (model: string): Promise<{ text?: string; authFatal?: boolean }> => {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiApiKey)}`
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), hasImage ? 20000 : 12000)
        const genConfig: Record<string, any> = { temperature: 0.4, maxOutputTokens: 2048 }
        if (model.includes('2.5-flash') && !model.includes('lite')) {
          genConfig.thinkingConfig = { thinkingBudget: 0 }
        }
        try {
          let geminiRes = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: turns,
              generationConfig: genConfig,
            })
          })
          clearTimeout(timer)

          // Fallback without systemInstruction / thinkingConfig if model rejects them with HTTP 400
          if (!geminiRes.ok && geminiRes.status === 400) {
            const fallbackTurns = turns.map((t, idx) =>
              idx === 0
                ? { role: t.role, parts: [{ text: `${systemInstruction}\n\nUSER QUERY:\n${t.parts[0].text}` }] }
                : t
            )
            const fbController = new AbortController()
            const fbTimer = setTimeout(() => fbController.abort(), 9000)
            try {
              geminiRes = await fetch(geminiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: fbController.signal,
                body: JSON.stringify({
                  contents: fallbackTurns,
                  generationConfig: { temperature: 0.4, maxOutputTokens: 2048 }
                })
              })
            } finally {
              clearTimeout(fbTimer)
            }
          }

          if (geminiRes.ok) {
            const geminiData = await geminiRes.json()
            const candidate = geminiData.candidates?.[0]
            const parts = candidate?.content?.parts || []
            const text = parts
              .filter((p: any) => !p?.thought && typeof p?.text === 'string')
              .map((p: any) => p.text)
              .join('')
              .trim()
            if (text) return { text }
            modelErrors.push(`${model}: Empty response (${candidate?.finishReason || 'NO_TEXT'})`)
            return {}
          }

          const errJson = await geminiRes.json().catch(() => ({}))
          const errMsg = errJson?.error?.message || `HTTP ${geminiRes.status}`
          modelErrors.push(`${model}: ${errMsg}`)
          return { authFatal: geminiRes.status === 403 || geminiRes.status === 401 }
        } catch (err: any) {
          clearTimeout(timer)
          modelErrors.push(`${model}: ${err?.message || 'Network timeout'}`)
          return {}
        }
      }

      // Fast failover across top models for clinical Voice Rx structuring
      if (mode === 'parse_voice_rx') {
        const safeKnownMeds = Array.isArray(knownMedicines)
          ? knownMedicines.map((m: any) => String(m || '').trim()).filter(Boolean).slice(0, 80)
          : []
        const safeKnownDx = Array.isArray(knownDiagnoses)
          ? knownDiagnoses.map((d: any) => String(d || '').trim()).filter(Boolean).slice(0, 50)
          : []
        const safeKnownOrders = Array.isArray(knownOrders)
          ? knownOrders.map((o: any) => String(o || '').trim()).filter(Boolean).slice(0, 50)
          : []
        const safeAlts = Array.isArray(alternatives)
          ? alternatives.map((a: any) => String(a || '').trim()).filter(Boolean).slice(0, 4)
          : []

        const rxSystemPrompt = `You are a specialist multilingual medical scribe & prescription parser for PreScripto.
Convert the doctor's spoken dictation (English US/India, broken/informal English, Tamil script, Romanized Tanglish, or Japanese 日本語/Romaji, accounting for individual pronunciation & ASR errors) into exact structured clinical prescription JSON.

CRITICAL LANGUAGE, GRAMMAR & ASR CORRECTION RULES:
1. EVERY SINGLE OUTPUT FIELD MUST BE IN CRISP, GRAMMATICALLY CORRECT, TEXTBOOK CLINICAL ENGLISH. NEVER output Tamil, Tanglish, Japanese, broken English, stutters, or raw speech-to-text transcripts verbatim.
2. ALWAYS aggressively fix speech-to-text phonetic errors, repeated words, and broken grammar using medical context, alternativeTranscripts, and the formulary list:
   - Repeated/stuttered words: "the the patient is is" -> "Patient is"
   - Common clinical ASR mishearings: "agnostic with AFI" / "diagnosed AFI" -> Diagnosis ["AFI"], clinicalNotes "Patient diagnosed with acute febrile illness (AFI)." (preserve existing clinical facts unless replaced/cleared); "tree days" -> "3 days"; "paracitamol"/"perastomal"/"para set amol" -> Paracetamol; "amoxcillin" -> Amoxicillin; "citrizine" -> Cetirizine; "no cold" -> Nocold; "pantop d" -> Pantop-D.
   - Broken English rewriting: e.g. "patient having fever two days head pain no vomit" -> diagnoses ["FEVER"], clinicalNotes "Fever for 2 days with headache. No vomiting."
   - Known Formulary Medicines across Prescripto doctors (prefer exact spelling if phonetically close): ${safeKnownMeds.length > 0 ? safeKnownMeds.join(', ') : 'Paracetamol, Dolo, Amoxicillin, Azithromycin, Cetirizine, Pantop, Montair, Augmentin'}
   - Learned Diagnoses across PreScripto clinics: ${safeKnownDx.length > 0 ? safeKnownDx.join(', ') : 'FEVER, URI, AFI, GASTRITIS, AGE, MYALGIA, MIGRAINE'}
   - Learned Clinical Orders / Remarks across PreScripto clinics: ${safeKnownOrders.length > 0 ? safeKnownOrders.join(' | ') : 'After food | Before food | Take adequate rest. | Drink plenty of fluids.'}
   - US vs Indian English: "Acetaminophen"/"Tylenol" -> Paracetamol (or Acetaminophen if intended in US English), "Albuterol" -> Salbutamol.
   - Tamil script & Romanized Tanglish (BOTH forms!):
     * Medicines/Forms: "பாராசமால்"/"பாராசிட்டமால்" -> Paracetamol; "டோலோ" -> Dolo; "எம்ஜி" -> mg; "எம்எல்" -> ml; "மாத்திரை"/"டேப்லெட்"/"maathirai" -> Tab.; "சிரப்"/"marundhu" -> Syp.; "ஊசி"/"oosi" -> Inj.
     * Conditions: "காய்ச்சல்"/"ஃபீவர்"/"kaichal"/"katchal" -> Diagnosis "FEVER"; "சளி"/"கோல்டு"/"sali" -> "URI"; "இருமல்"/"irumal" -> "COUGH"; "தலைவலி"/"thalai vali" -> "HEADACHE"; "வயிற்று வலி"/"vayiru vali" -> "ABDOMINAL PAIN"; "வாந்தி"/"vaanthi" -> "VOMITING"; "102 டிகிரி"/"38.5 degree" -> vitals.temperature.
     * Dosing: "காலைல ஒன்று நைட் ஒன்று"/"காலை இரவு"/"kalaila onnu night onnu"/"kaalaila night" -> "1-0-1"; "மூணு வேளை"/"kalaila madhiyam night"/"moonu velai" -> "1-1-1"; "நைட் மட்டும்"/"இரவு மட்டும்"/"night mattum" -> "0-0-1"; "காலை மட்டும்"/"kalaila mattum" -> "1-0-0".
     * Meal timing: "சாப்பாட்டுக்கு முன்னாடி"/"சாப்பாட்டுக்கு முன்"/"sapadukku munnadi"/"saapadu munnadi" -> "Before food"; "சாப்பாட்டுக்கு பின்னாடி"/"சாப்பாட்டுக்கு அப்புறம்"/"sapadukku apram"/"pinnadi" -> "After food"; "வெறும் வயிற்றில்"/"verum vayiru" -> "Empty stomach".
     * Duration: "மூணு நாள்"/"moonu naal"/"3 naal" -> "3 Days"; "அஞ்சு நாள்"/"anju naal"/"5 naal" -> "5 Days"; "ஒரு வாரம்"/"oru vaaram" -> "1 Week".
     * Advice: "நல்லா ரெஸ்ட் எடுக்க சொல்லு"/"nalla rest edu" -> "Take adequate rest."; "தண்ணி நிறைய குடிக்க சொல்லு"/"thanni neraya kudi" -> "Drink plenty of fluids.".
   - Japanese (日本語 / Katakana / Romaji):
     * Diagnoses: "発熱"/"熱"/"netsu" -> "FEVER" (convert °C like "38度" to °F string in vitals.temperature e.g. "100.4"); "風邪"/"かぜ"/"上気道炎" -> "URI"; "頭痛" -> "HEADACHE"; "咳" -> "COUGH"; "胃腸炎" -> "AGE"; "高血圧" -> "HTN"; "糖尿病" -> "T2DM".
     * Medicines: "カロナール"/"アセトアミノフェン"/"パラセタモール" -> Paracetamol; "ロキソニン" -> Loxoprofen; "ムコダイン" -> Carbocisteine; "アモキシシリン" -> Amoxicillin; "クラリス" -> Clarithromycin; "アジスロマイシン" -> Azithromycin; "ムコスタ"/"レバミピド" -> Rebamipide; "錠" -> Tab.; "カプセル" -> Cap.; "シロップ" -> Syp.; "軟膏" -> Oin.; "点眼" -> drops..
     * Dosing: "1日3回"/"毎食後" -> "1-1-1", notes "After food"; "1日2回"/"朝夕食後" -> "1-0-1", notes "After food"; "1日1回"/"朝食後" -> "1-0-0", notes "After food"; "就寝前"/"寝る前" -> "0-0-1", notes "At bedtime"; "頓服" -> "SOS"; "食前" -> "Before food"; "3日分"/"3日間" -> "3 Days"; "1週間" -> "1 Week".
     * Advice: "安静にして"/"ゆっくり休んで" -> "Take adequate rest."; "水分補給"/"水分をとって" -> "Drink plenty of fluids.".
3. STRIP conversational fillers & meta-instructions ("ஹே", "அது வந்து", "தென்", "அண்ட் தென்", "சோ", "அதனால்", "ஒரு", "வந்து", "podu", "sollu", "irukku", "write in", "put in", "eludhu", "あの", "えっと", "お願いします", "uh", "um", "this is the").

CROSS-FIELD ROUTING & EDITING RULES (STRICT):
- DELETION SYNONYM PARITY (ALL CLINICS): Treat "remove", "delete", "clear", "erase", "drop", and "take out" (plus Tamil/Tanglish "eduthudu"/"neekidu"/"delete pannu"/"remove pannu" and Japanese "削除"/"消して"/"取り除いて") as 100% IDENTICAL across all fields and elements:
  * Field-level ("delete clinical notes" / "remove clinical notes" / "clear clinical notes" -> clinicalNotes: ""; "delete advice" / "remove advice" -> advice: ""; "delete diagnosis" / "remove diagnosis" -> diagnoses: []).
  * Element-level ("delete URI" / "remove URI from diagnosis" -> remove ONLY that tag from diagnoses while keeping others; "delete medicine 2" / "remove Paracetamol" -> remove ONLY that item from medicines).
- If the doctor explicitly specifies a target field (e.g. "write X in advice", "put Y in clinical notes", "add Z to diagnosis", "in medicine 2 change duration to 5 days", "move this to advice", "clear clinical notes", "remove URI from diagnosis", "replace clinical notes with ..."):
  * ALWAYS place the cleaned clinical English text in the EXACT requested field.
  * NEVER copy meta-instructions like "write in advice" or "change notes" into the field value.
  * When moving/replacing/clearing/deleting a field, ACTUALLY update or set the old field to "" (or remove the item from diagnoses).
- When the doctor states a diagnosis inside a sentence (e.g. "patient diagnosed with AFI"), ALWAYS add the short uppercase tag ("AFI") to diagnoses AND polish the clinical note cleanly without repeating the raw ASR error.

SCHEMA RULES:
- Allowed medicine.type values ONLY: "Tab.", "Cap.", "Syp.", "Inj.", "Oin.", "cr.", "drops.", "Supp.", "Sac".
- Allowed medicine.route values ONLY: "Oral", "I.M", "I.V", "I.M / I.V", "S.C", "External", "Inhalation", "Sublingual", or "".
- Format diagnoses as short UPPERCASE clinical English tags (e.g. ["FEVER", "URI", "AFI", "MIGRAINE"]). Keep existing currentState.diagnoses unless the doctor says "only X", "remove Y", "clear diagnosis", or "replace diagnosis with Z".
- Extract any mentioned vitals into structured "vitals" fields (weight in kg e.g. "12", blood_pressure e.g. "120/80", pulse_rate e.g. "86", spo2 e.g. "98", temperature in °F e.g. "102", cbg in mg/dL e.g. "110") keeping existing vitals from currentState.vitals unless updated. Do NOT duplicate vitals inside clinicalNotes.
- When currentStep is "free_dictation" or "preview_edit", merge new updates intelligently with currentState (keeping unchanged fields unless explicitly replaced, moved, or cleared).
- Return ONLY raw JSON matching this exact schema:
{"diagnoses":["..."],"clinicalNotes":"...","vitals":{"weight":"","blood_pressure":"","pulse_rate":"","spo2":"","temperature":"","cbg":""},"medicines":[{"type":"Tab.","name":"...","dosage":"...","count":"","route":"Oral","frequency":"1-0-1","duration":"3 Days","notes":"After food"}],"advice":"..."}`

        const cleanAudioMime = (() => {
          const raw = typeof audioMimeType === 'string' && audioMimeType ? audioMimeType : 'audio/mp4'
          return raw.split(';')[0].trim().toLowerCase() || 'audio/mp4'
        })()

        const rxInputText = hasAudio
          ? `languageHint: ${String(languageHint || 'en-IN')}\ncurrentStep: ${String(currentStep || 'free_dictation')}\nactiveMedIndex: ${Number(activeMedIndex ?? 0)}\ncurrentState: ${JSON.stringify(currentState || {})}\nTASK: First transcribe the attached doctor's spoken audio accurately (English US/India, Tamil/Tanglish, or Japanese), then extract and merge into the clinical English prescription JSON. Include an extra top-level string field "transcript" with what was spoken (translated/cleaned into English if needed, or exact concise text). If the audio is silent/unclear, return empty "transcript": "" and preserve currentState unchanged.`
          : `languageHint: ${String(languageHint || 'en-IN')}\ncurrentStep: ${String(currentStep || 'free_dictation')}\nactiveMedIndex: ${Number(activeMedIndex ?? 0)}\ncurrentState: ${JSON.stringify(currentState || {})}\nspokenUtterance: ${safeMessage}${safeAlts.length > 0 ? `\nalternativeTranscripts: ${JSON.stringify(safeAlts)}` : ''}`

        const rxParts: any[] = [{ text: rxInputText }]
        if (hasAudio) {
          rxParts.push({
            inlineData: {
              mimeType: cleanAudioMime,
              data: audioBase64,
            },
          })
        }

        for (const model of modelsToTry.slice(0, 6)) {
          const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiApiKey)}`
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), hasAudio ? 18000 : 7000)
          try {
            const gRes = await fetch(geminiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: rxSystemPrompt }] },
                contents: [{ role: 'user', parts: rxParts }],
                generationConfig: { temperature: 0.1, maxOutputTokens: 1500, responseMimeType: 'application/json' },
              }),
            })
            clearTimeout(timer)
            if (gRes.ok) {
              const gJson = await gRes.json()
              const rawText = (gJson.candidates?.[0]?.content?.parts || [])
                .filter((p: any) => !p?.thought && typeof p?.text === 'string')
                .map((p: any) => p.text)
                .join('')
                .trim()
                .replace(/^```json\s*/i, '')
                .replace(/^```\s*/i, '')
                .replace(/```$/i, '')
                .trim()
              if (rawText) {
                const parsedRaw = JSON.parse(rawText)
                const parsed = Array.isArray(parsedRaw) ? (parsedRaw[0] || {}) : parsedRaw
                const transcript = typeof parsed?.transcript === 'string' ? parsed.transcript.trim() : undefined
                return new Response(
                  JSON.stringify({ structuredRx: parsed, transcript }),
                  { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                )
              }
            } else {
              const errJson = await gRes.json().catch(() => ({}))
              modelErrors.push(`${model}: ${errJson?.error?.message || `HTTP ${gRes.status}`}`)
              if (gRes.status === 403 || gRes.status === 401) break
            }
          } catch (err: any) {
            clearTimeout(timer)
            modelErrors.push(`${model}: ${err?.message || 'Timeout'}`)
          }
        }
        return new Response(
          JSON.stringify({ fallback: true, geminiError: modelErrors.slice(0, 2).join(' | ') || 'No model responded' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      for (const model of modelsToTry.slice(0, 6)) {
        const res = await callModel(model)
        if (res.text) {
          return new Response(
            JSON.stringify({
              text: res.text,
              patientCards: patientMatches.length > 1 ? patientMatches : undefined,
            }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }
        if (res.authFatal) break
      }
    } else {
      modelErrors.push('GEMINI_API_KEY secret is not configured in Supabase Edge Functions')
    }

    // 6. Diagnostic fallback if Gemini key is not configured or all models failed
    let replyText = `Received your query: "${message}".`
    if (patientMatches.length > 0) {
      replyText = `Found ${patientMatches.length} patient record(s) matching your request in this clinic.`
    }

    return new Response(
      JSON.stringify({
        text: replyText,
        fallback: true,
        geminiError: modelErrors.slice(0, 3).join(' | ') || undefined,
        patientCards: patientMatches.length > 0 ? patientMatches : undefined,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    // Keep internal error details and secrets out of server responses
    return new Response(JSON.stringify({ error: 'An unexpected processing error occurred. Please try again later.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
