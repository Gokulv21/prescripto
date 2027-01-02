import { supabase } from '@/integrations/supabase/client';
import type { PikoMessage } from './pikoService';

const PIKO_BUCKET = 'piko-chat-images';

export interface PikoChatThread {
  sessionId: string;
  title: string;
  messages: PikoMessage[];
  updatedAt: Date;
  isPinned: boolean;
  isArchived: boolean;
  hasImage: boolean;
}

export function generateAutoChatTitle(firstQuery: string): string {
  const clean = String(firstQuery || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'Clinical Query';
  return clean.length > 42 ? `${clean.slice(0, 42).trim()}…` : clean;
}

export async function uploadPikoChatImage(
  file: File,
  userId: string,
  clinicId?: string
): Promise<{ imageUrl: string; imagePath: string; base64: string; mimeType: string }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please select a valid image file (PNG, JPG, WEBP).');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Image must be under 5 MB.');
  }

  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });

  const ext = (file.name.split('.').pop() || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
  const imagePath = `${userId}/${clinicId || 'global'}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from(PIKO_BUCKET)
    .upload(imagePath, file, { contentType: file.type, upsert: false });

  if (uploadErr) {
    throw new Error(uploadErr.message || 'Image upload failed');
  }

  const { data: pubData } = supabase.storage.from(PIKO_BUCKET).getPublicUrl(imagePath);
  return {
    imageUrl: pubData?.publicUrl || '',
    imagePath,
    base64,
    mimeType: file.type || 'image/jpeg',
  };
}

export async function loadPikoChatThreads(
  userId?: string,
  clinicId?: string
): Promise<PikoChatThread[] | null> {
  if (!userId) return null;

  try {
    const nowIso = new Date().toISOString();

    // 1. Auto-purge expired (> 7 days) chat rows & their storage bucket images
    const { data: expiredRows } = await (supabase.from as any)('piko_chat_history')
      .select('id, image_path')
      .eq('user_id', userId)
      .lt('expires_at', nowIso);

    if (Array.isArray(expiredRows) && expiredRows.length > 0) {
      const expiredPaths = expiredRows.map((r: any) => r.image_path).filter(Boolean);
      if (expiredPaths.length > 0) {
        await supabase.storage.from(PIKO_BUCKET).remove(expiredPaths).catch(() => {});
      }
      await (supabase.from as any)('piko_chat_history')
        .delete()
        .eq('user_id', userId)
        .lt('expires_at', nowIso);
    }

    // 2. Fetch active (last 7 days) messages and group into conversation threads
    let query = (supabase.from as any)('piko_chat_history')
      .select('*')
      .eq('user_id', userId)
      .gte('expires_at', nowIso)
      .order('created_at', { ascending: true })
      .limit(200);

    if (clinicId) {
      query = query.eq('clinic_id', clinicId);
    }

    const { data, error } = await query;
    if (error || !Array.isArray(data)) return null;

    const threadMap = new Map<string, PikoChatThread>();
    for (const row of data) {
      const sid = row.session_id || row.id;
      const msg: PikoMessage = {
        id: row.id,
        sessionId: sid,
        sessionTitle: row.session_title || undefined,
        sender: row.sender,
        text: row.message_text || '',
        timestamp: new Date(row.created_at),
        imageUrl: row.image_url || undefined,
        imagePath: row.image_path || undefined,
        isPinned: Boolean(row.is_pinned),
        isArchived: Boolean(row.is_archived),
        ...(row.meta || {}),
      };

      const existing = threadMap.get(sid);
      if (!existing) {
        const firstTitle = row.session_title || (row.sender === 'user' ? generateAutoChatTitle(row.message_text) : 'Clinical Chat');
        threadMap.set(sid, {
          sessionId: sid,
          title: firstTitle,
          messages: [msg],
          updatedAt: msg.timestamp,
          isPinned: Boolean(row.is_pinned),
          isArchived: Boolean(row.is_archived),
          hasImage: Boolean(row.image_url),
        });
      } else {
        existing.messages.push(msg);
        if (msg.timestamp > existing.updatedAt) existing.updatedAt = msg.timestamp;
        if (row.session_title) existing.title = row.session_title;
        if (row.is_pinned) existing.isPinned = true;
        if (row.is_archived) existing.isArchived = true;
        if (row.image_url) existing.hasImage = true;
      }
    }

    return Array.from(threadMap.values());
  } catch {
    return null;
  }
}

export async function savePikoChatMessage(params: {
  userId?: string;
  clinicId?: string;
  sessionId: string;
  sessionTitle: string;
  message: PikoMessage;
}): Promise<void> {
  if (!params.userId) return;
  try {
    const meta: Record<string, any> = {};
    if (params.message.actionLink) meta.actionLink = params.message.actionLink;
    if (params.message.patientDetail) meta.patientDetail = params.message.patientDetail;
    if (params.message.patientCards) meta.patientCards = params.message.patientCards;

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.message.id);
    const payload: Record<string, any> = {
      ...(isUuid ? { id: params.message.id } : {}),
      user_id: params.userId,
      clinic_id: params.clinicId || null,
      session_id: params.sessionId,
      session_title: params.sessionTitle,
      sender: params.message.sender,
      message_text: params.message.text || '',
      image_url: params.message.imageUrl || null,
      image_path: params.message.imagePath || null,
      meta: Object.keys(meta).length > 0 ? meta : null,
    };

    const { error } = await (supabase.from as any)('piko_chat_history').insert(payload);
    if (error && String(error.message || '').toLowerCase().includes('session_id')) {
      delete payload.session_id;
      delete payload.session_title;
      await (supabase.from as any)('piko_chat_history').insert(payload);
    }
  } catch { /* ignore */ }
}

export async function renamePikoChatThread(
  sessionId: string,
  userId: string | undefined,
  newTitle: string
): Promise<void> {
  if (!userId || !sessionId || !newTitle.trim()) return;
  try {
    await (supabase.from as any)('piko_chat_history')
      .update({ session_title: newTitle.trim() })
      .eq('session_id', sessionId)
      .eq('user_id', userId);
  } catch { /* ignore */ }
}

export async function updatePikoChatThreadState(
  sessionId: string,
  userId: string | undefined,
  patch: { is_pinned?: boolean; is_archived?: boolean }
): Promise<void> {
  if (!userId || !sessionId) return;
  try {
    await (supabase.from as any)('piko_chat_history')
      .update(patch)
      .eq('session_id', sessionId)
      .eq('user_id', userId);
  } catch { /* ignore */ }
}

export async function deletePikoChatThread(
  sessionId: string,
  userId: string | undefined,
  imagePaths: string[] = []
): Promise<void> {
  if (!userId || !sessionId) return;
  try {
    const cleanPaths = imagePaths.filter(Boolean);
    if (cleanPaths.length > 0) {
      await supabase.storage.from(PIKO_BUCKET).remove(cleanPaths).catch(() => {});
    }
    await (supabase.from as any)('piko_chat_history')
      .delete()
      .eq('session_id', sessionId)
      .eq('user_id', userId);
  } catch { /* ignore */ }
}

export async function clearPikoChatHistory(userId?: string, clinicId?: string): Promise<void> {
  if (!userId) return;
  try {
    let fetchQ = (supabase.from as any)('piko_chat_history')
      .select('image_path')
      .eq('user_id', userId);
    if (clinicId) fetchQ = fetchQ.eq('clinic_id', clinicId);
    const { data: rows } = await fetchQ;

    const paths = (rows || []).map((r: any) => r.image_path).filter(Boolean);
    if (paths.length > 0) {
      await supabase.storage.from(PIKO_BUCKET).remove(paths).catch(() => {});
    }

    let delQ = (supabase.from as any)('piko_chat_history').delete().eq('user_id', userId);
    if (clinicId) delQ = delQ.eq('clinic_id', clinicId);
    await delQ;
  } catch { /* ignore */ }
}
