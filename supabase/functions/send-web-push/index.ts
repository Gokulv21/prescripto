import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.50.0'
import webpush from 'npm:web-push@3.6.7'

const ALLOWED_ORIGIN_PATTERNS = [
  /^http:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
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

function jsonResponse(body: unknown, status: number, req: Request) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    const origin = req.headers.get('origin')
    if (origin && !isOriginAllowed(origin)) {
      return new Response('Forbidden origin', { status: 403 })
    }
    return new Response('ok', { headers: getCorsHeaders(req) })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req)
  }

  const origin = req.headers.get('origin')
  if (origin && !isOriginAllowed(origin)) {
    return jsonResponse({ error: 'Access denied: Unauthorized domain origin.' }, 403, req)
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || ''
    const vapidPublicKey = (Deno.env.get('VAPID_PUBLIC_KEY') || '').trim()
    const vapidPrivateKey = (Deno.env.get('VAPID_PRIVATE_KEY') || '').trim()
    const vapidSubject = (Deno.env.get('VAPID_SUBJECT') || 'mailto:contact.zevox@gmail.com').trim()

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: 'Supabase env missing' }, 500, req)
    }

    if (!vapidPublicKey || !vapidPrivateKey) {
      return jsonResponse({ skipped: true, reason: 'VAPID keys not configured' }, 200, req)
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401, req)
    }

    const token = authHeader.replace(/^Bearer\s+/i, '').trim()
    const isServiceRole = token === serviceRoleKey
    const adminClient = createClient(supabaseUrl, serviceRoleKey)

    let callerUserId: string | null = null
    if (!isServiceRole) {
      const callerClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      })
      const { data: { user }, error: authErr } = await callerClient.auth.getUser()
      if (authErr || !user) {
        return jsonResponse({ error: 'Unauthorized' }, 401, req)
      }
      callerUserId = user.id
    }

    const body = await req.json().catch(() => ({}))
    const rawUserIds = Array.isArray(body?.userIds) ? body.userIds : []
    const userIds = Array.from(
      new Set(rawUserIds.filter((id: unknown) => typeof id === 'string' && id.trim().length > 0).map((id: string) => id.trim()))
    ) as string[]

    if (userIds.length === 0) {
      return jsonResponse({ sent: 0 }, 200, req)
    }
    if (userIds.length > 50) {
      return jsonResponse({ error: 'Too many recipients (max 50).' }, 400, req)
    }

    const title = String(body?.title || 'PreScripto').slice(0, 120)
    const message = String(body?.body || 'You have a new clinic notification.').slice(0, 500)
    const rawUrl = body?.url ? String(body.url) : '/prescripto/'
    const url = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl.slice(0, 300) : '/prescripto/'
    const tag = body?.tag ? String(body.tag).slice(0, 100) : `prescripto-${Date.now()}`

    // Authorization for normal users: self, clinic owner -> clinic team,
    // clinic team -> clinic owner, or SuperAdmin -> anyone.
    if (!isServiceRole && callerUserId) {
      const { data: callerProfile } = await adminClient
        .from('profiles')
        .select('user_id, is_superadmin, role, clinic_id, email')
        .eq('user_id', callerUserId)
        .maybeSingle()

      if (!callerProfile) {
        return jsonResponse({ error: 'Forbidden: profile not found' }, 403, req)
      }

      const isSuper = callerProfile.is_superadmin === true || String(callerProfile.role || '').toLowerCase() === 'superadmin'

      if (!isSuper) {
        const { data: targetProfiles, error: targetErr } = await adminClient
          .from('profiles')
          .select('user_id, role, clinic_id')
          .in('user_id', userIds)

        if (targetErr || !targetProfiles || targetProfiles.length !== userIds.length) {
          return jsonResponse({ error: 'Forbidden: unknown recipient' }, 403, req)
        }

        let clinicOwnerId: string | null = null
        if (callerProfile.clinic_id) {
          const { data: clinicRow } = await adminClient
            .from('clinics')
            .select('owner_id')
            .eq('id', callerProfile.clinic_id)
            .maybeSingle()
          clinicOwnerId = clinicRow?.owner_id || null
        }

        const callerIsOwner =
          String(callerProfile.role || '').toLowerCase() === 'owner' || clinicOwnerId === callerUserId

        const allowed = userIds.every((uid) => {
          const target = targetProfiles.find((t: any) => t.user_id === uid)
          if (!target) return false
          if (uid === callerUserId) return true
          if (!callerProfile.clinic_id || target.clinic_id !== callerProfile.clinic_id) return false
          if (callerIsOwner) return true
          return String(target.role || '').toLowerCase() === 'owner' || target.user_id === clinicOwnerId
        })

        if (!allowed) {
          return jsonResponse({ error: 'Forbidden: you cannot notify this user' }, 403, req)
        }
      }
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey)

    const { data: subs, error: subsErr } = await adminClient
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .in('user_id', userIds)

    if (subsErr) {
      return jsonResponse({ error: 'Could not load push subscriptions.' }, 400, req)
    }

    const payload = JSON.stringify({ title, body: message, url, tag })
    let sent = 0
    const staleIds: string[] = []

    await Promise.all(
      (subs || []).map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload
          )
          sent += 1
        } catch (err: any) {
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            staleIds.push(sub.id)
          }
        }
      })
    )

    if (staleIds.length > 0) {
      await adminClient.from('push_subscriptions').delete().in('id', staleIds)
    }

    return jsonResponse({ sent, cleaned: staleIds.length }, 200, req)
  } catch (err: any) {
    console.error('[send-web-push]', err?.message || err)
    return jsonResponse({ error: 'Web push failed' }, 500, req)
  }
})
