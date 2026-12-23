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
    const { message, clinicId, userRole, clinicContext, history, imageBase64, imageMimeType, extraImages } = body

    const validExtraImages = Array.isArray(extraImages)
      ? extraImages.filter((img: any) => typeof img?.base64 === 'string' && img.base64.length > 0).slice(0, 4)
      : []
    const hasImage = (typeof imageBase64 === 'string' && imageBase64.length > 0) || validExtraImages.length > 0
    if ((!message || typeof message !== 'string' || message.trim().length === 0) && !hasImage) {
      return new Response(JSON.stringify({ error: 'Invalid query: message content or image is required.' }), {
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

    // 3. Rate Limit Enforcement: Max 20 AI queries per minute per user
    const { data: rateAllowed } = await supabaseClient.rpc('check_rate_limit', {
      p_identifier: user.id,
      p_bucket: 'nova-ai-query',
      p_max_requests: 20,
      p_interval_seconds: 60,
    })

    if (rateAllowed === false) {
      return new Response(
        JSON.stringify({ error: 'Rate limit exceeded: Please wait a moment before sending more AI queries.' }),
        { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // 4. Explicit patient lookup with strict clinic multi-tenant isolation
    const qLower = message.toLowerCase().trim()
    const isExplicitPatientLookup =
      /^(find|search|lookup|open|show|fetch|get)\s+(patient|record|details)\b/i.test(qLower) ||
      /\b(search patient|find patient|lookup patient|patient details|patient record|patient profile|patient history|details for patient|details of patient|patient pathi|patient oda)\b/i.test(qLower)

    let patientMatches: any[] = []
    if (isExplicitPatientLookup && clinicId && typeof clinicId === 'string') {
      const clean = message
        .replace(/\b(search|patient|find|lookup|open|show|fetch|get|details|record|history|profile|for|of|the|give|me|please|pathi|oda|venum)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      if (clean.length >= 2) {
        const { data } = await supabaseClient
          .from('patients')
          .select('id, name, title, age, sex, phone, registration_id, reg_no, last_opened_at')
          .eq('clinic_id', clinicId)
          .ilike('name', `%${clean}%`)
          .limit(5)
        patientMatches = data || []
      }
    }

    // 5. Call Google Gemini AI with server-side secret API key (zero client leakage)
    const modelErrors: string[] = []
    if (geminiApiKey) {
      // Dynamic model discovery with Google's recommended gemini-3.0-flash default
      let modelsToTry = [
        'gemini-3.0-flash',
        'gemini-2.5-flash-lite',
        'gemini-flash-latest',
        'gemini-flash-lite-latest',
        'gemini-3.5-flash-lite',
        'gemini-3.0-pro'
      ]

      try {
        const listController = new AbortController()
        const listTimer = setTimeout(() => listController.abort(), 2000)
        const listRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiApiKey)}&pageSize=50`,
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
              !/(embedding|imagen|veo|tts|audio|live|robotics|computer-use|image-generation|aqa)/i.test(m.name)
            )
            .map((m: any) => String(m.name).replace(/^models\//, ''))

          if (discovered.length > 0) {
            discovered.sort((a: string, b: string) => {
              const score = (id: string) =>
                (id.includes('3.0') ? 25 : 0) +
                (id.includes('flash') ? 15 : 0) +
                (id.includes('lite') ? 8 : 0) +
                (id.includes('latest') ? 5 : 0) -
                (id.includes('pro') ? 2 : 0)
              return score(b) - score(a)
            })
            modelsToTry = [...new Set([...discovered, ...modelsToTry])]
          }
        }
      } catch {
        // Fallback to static presets if listModels times out
      }

      const systemInstruction = `You are Google Gemini acting as "ぴこ AI" (Piko AI), a helpful clinical, medical, and clinic-operations AI assistant engineered by Zevox for PreScripto.
User Role: ${userRole || 'Staff'}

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
${typeof clinicContext === 'string' && clinicContext ? `\n${clinicContext.slice(0, 2000)}\n` : ''}`

      const turns: { role: 'user' | 'model'; parts: any[] }[] = []
      if (Array.isArray(history)) {
        for (const h of history.slice(-6)) {
          if (!h?.text) continue
          const role = h.sender === 'user' ? 'user' : 'model'
          if (turns.length === 0 && role !== 'user') continue
          if (turns.length > 0 && turns[turns.length - 1].role === role) {
            turns[turns.length - 1].parts[0].text += `\n${String(h.text)}`
          } else {
            turns.push({ role, parts: [{ text: String(h.text) }] })
          }
        }
      }

      const safeMessage = typeof message === 'string' && message.trim()
        ? message.trim()
        : 'Analyze this clinical image and summarize key findings.'
      const userPrompt = patientMatches.length > 0
        ? `${safeMessage}\n\nMatching Patients found in clinic: ${JSON.stringify(patientMatches)}`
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
        const timer = setTimeout(() => controller.abort(), hasImage ? 12000 : 4500)
        try {
          let geminiRes = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: turns,
              generationConfig: { temperature: 0.4, maxOutputTokens: 2048 }
            })
          })
          clearTimeout(timer)

          // Fallback without systemInstruction if model rejects it with HTTP 400
          if (!geminiRes.ok && geminiRes.status === 400) {
            const fallbackTurns = turns.map((t, idx) =>
              idx === 0
                ? { role: t.role, parts: [{ text: `${systemInstruction}\n\nUSER QUERY:\n${t.parts[0].text}` }] }
                : t
            )
            const fbController = new AbortController()
            const fbTimer = setTimeout(() => fbController.abort(), 4000)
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

      // Fast failover across top models (max 9s total)
      for (const model of modelsToTry.slice(0, 3)) {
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
