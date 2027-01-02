import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// 1. Strict CORS Allowlist: Local development + Production domains
const ALLOWED_ORIGIN_PATTERNS = [
  /^http:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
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
    'Access-Control-Allow-Headers': [
      'authorization',
      'x-client-info',
      'apikey',
      'content-type',
      'accept',
      'x-supabase-api-version',
      'x-supabase-client-platform',
      'x-supabase-client-platform-version',
      'x-supabase-client-runtime',
      'x-supabase-client-runtime-version',
    ].join(', '),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  }
}

serve(async (req) => {
  const origin = req.headers.get('origin')
  const corsHeaders = getCorsHeaders(req)

  // Handle preflight OPTIONS request with a 2xx response so the browser passes CORS.
  if (req.method === 'OPTIONS') {
    if (origin && !isOriginAllowed(origin)) {
      return new Response('Forbidden origin', { status: 403, headers: { 'Vary': 'Origin' } })
    }
    return new Response(null, { status: 204, headers: corsHeaders })
  }

  // Reject unauthorized origins for actual POST requests
  if (origin && !isOriginAllowed(origin)) {
    return new Response(
      JSON.stringify({ error: 'Access denied: Unauthorized domain origin.' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
    )
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const supabaseClient = createClient(
      supabaseUrl,
      anonKey,
      { global: { headers: { Authorization: req.headers.get('Authorization')! } } }
    )

    const adminClient = createClient(
      supabaseUrl,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // 1. Authenticate caller
    const { data: { user }, error: userError } = await supabaseClient.auth.getUser()
    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized: Valid administrative session required.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      )
    }

    // 2. Validate request body and password complexity
    const body = await req.json().catch(() => ({}))
    const { userId, newPassword, requestId } = body

    if (!userId || typeof userId !== 'string') {
      return new Response(
        JSON.stringify({ error: 'Invalid request: Target user identifier is missing.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    const rawPassword = typeof newPassword === 'string' ? newPassword : ''
    if (rawPassword.length < 8) {
      return new Response(
        JSON.stringify({ error: 'Password must be at least 8 characters long.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    if (rawPassword.length > 72) {
      return new Response(
        JSON.stringify({ error: 'Password cannot exceed 72 characters.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    if (!/[a-z]/.test(rawPassword) || !/[A-Z]/.test(rawPassword) || !/[0-9]/.test(rawPassword)) {
      return new Response(
        JSON.stringify({ error: 'Password must include uppercase, lowercase and a number.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    // 3. Validate clinic & role authorization FIRST (before rate limit, so unauthorized callers cannot exhaust rate-limit buckets)
    const { data: adminProfile } = await adminClient
      .from('profiles')
      .select('clinic_id, is_superadmin, role')
      .eq('user_id', user.id)
      .single()

    const { data: targetProfile } = await adminClient
      .from('profiles')
      .select('clinic_id')
      .eq('user_id', userId)
      .single()

    if (!adminProfile || !targetProfile) {
      return new Response(
        JSON.stringify({ error: 'User profile not found in clinic records.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404 }
      )
    }

    const isSuper = adminProfile.is_superadmin === true
    const isSameClinic = Boolean(adminProfile.clinic_id && adminProfile.clinic_id === targetProfile.clinic_id)

    let isAuthorizedRole = isSuper || ['owner', 'admin', 'superadmin'].includes(String(adminProfile.role || '').toLowerCase())

    if (!isAuthorizedRole && targetProfile.clinic_id) {
      const { data: clinicRow } = await adminClient
        .from('clinics')
        .select('owner_id')
        .eq('id', targetProfile.clinic_id)
        .maybeSingle()

      if (clinicRow?.owner_id === user.id) {
        isAuthorizedRole = true
      }
    }

    if (!isAuthorizedRole) {
      const { data: userRoleRow } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', user.id)
        .in('role', ['owner', 'admin', 'superadmin'])
        .maybeSingle()

      if (userRoleRow) {
        isAuthorizedRole = true
      }
    }

    if (!isAuthorizedRole || (!isSameClinic && !isSuper)) {
      return new Response(
        JSON.stringify({ error: 'Forbidden: Only clinic owners or administrators may reset passwords for their clinic.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      )
    }

    // 3b. Require a valid password_reset_requests row for non-superadmin resets
    if (!isSuper && !requestId) {
      return new Response(
        JSON.stringify({ error: 'Forbidden: A valid password reset request ID is required.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    if (requestId) {
      const { data: reqRow, error: reqErr } = await adminClient
        .from('password_reset_requests')
        .select('id, user_id, status, requester_role')
        .eq('id', requestId)
        .maybeSingle()

      if (reqErr || !reqRow || reqRow.user_id !== userId || reqRow.status === 'rejected') {
        return new Response(
          JSON.stringify({ error: 'Invalid or mismatched password reset request.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }

      // Super admins can only handle clinic owner requests. Clinic owners/doctors
      // can only handle staff/doctor requests for their own clinic.
      if (isSuper && !isSameClinic && reqRow.requester_role !== 'owner') {
        return new Response(
          JSON.stringify({ error: 'Forbidden: Super admins can only reset clinic owner passwords.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
        )
      }
    }

    // 4. Rate Limit Enforcement (after authorization): Max 1 password reset per account every 30 days
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
    const { data: recentResets } = await adminClient
      .from('password_reset_requests')
      .select('id, updated_at')
      .eq('user_id', userId)
      .eq('status', 'approved')
      .gte('updated_at', thirtyDaysAgo)
      .limit(1)

    const { data: allowedRate } = await adminClient.rpc('check_rate_limit', {
      p_identifier: `pwd_reset_${userId}`,
      p_bucket: 'password-reset-account',
      p_max_requests: 1,
      p_interval_seconds: 30 * 24 * 3600 // 30 days in seconds
    })

    if ((recentResets && recentResets.length > 0) || allowedRate === false) {
      return new Response(
        JSON.stringify({ 
          error: 'Security Policy: Password can only be reset once every 30 days for this account.' 
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 429 }
      )
    }

    // 4b. Reject the old password. The new password must not match the current password.
    const { data: targetUserData } = await adminClient.auth.admin.getUserById(userId)
    const targetEmail = targetUserData?.user?.email
    if (targetEmail) {
      const probeClient = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false }
      })
      const { error: samePasswordCheck } = await probeClient.auth.signInWithPassword({
        email: targetEmail,
        password: rawPassword,
      })
      if (!samePasswordCheck) {
        return new Response(
          JSON.stringify({ error: 'New password must be different from the old password.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }
    }

    // 5. Update password via Supabase Admin SDK
    const { error: resetError } = await adminClient.auth.admin.updateUserById(
      userId,
      { password: rawPassword }
    )

    if (resetError) {
      console.error('[admin-reset-password] Admin update error:', resetError)
      return new Response(
        JSON.stringify({ error: 'Failed to update user password. Please try again later.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    // 6. Mark request as approved if requestId was provided & record audit trail
    if (requestId) {
      await adminClient
        .from('password_reset_requests')
        .update({ 
          status: 'approved',
          updated_at: new Date().toISOString()
        })
        .eq('id', requestId)
    }

    try {
      await adminClient.from('clinic_audit_logs').insert({
        clinic_id: targetProfile.clinic_id,
        actor_id: user.id,
        action: 'password_reset',
        entity_type: 'user',
        entity_id: userId,
        metadata: { request_id: requestId || null }
      })
    } catch {
      // Non-fatal if audit table not yet migrated
    }

    return new Response(
      JSON.stringify({ message: 'Password updated successfully' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )

  } catch (error: any) {
    // 7. Sanitized Error Response - Never leak DB schema or stack trace details
    console.error('[admin-reset-password unexpected error]:', error)
    return new Response(
      JSON.stringify({ error: 'An unexpected error occurred while resetting password. Please contact support.' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
