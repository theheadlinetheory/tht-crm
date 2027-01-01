// ═══════════════════════════════════════════════════════════
// DEAL-RECORDINGS-API — storage + rows for call recordings on a deal card
// ═══════════════════════════════════════════════════════════
// Files: private `deal-recordings` bucket, path <dealId>/<uid>-<name>.
// Rows:  public.deal_recordings (staff only, never an SDR — RLS).
// Migration: tht-crm-backend/supabase/migrations/20261218190000_deal_recordings.sql

import { supabase, sbCall } from './api.js?v=20270101180000';
import { NotSavedError } from './write-safety.js?v=20270101180000';

const BUCKET = 'deal-recordings';
const TABLE = 'deal_recordings';

export const listDealRecordings = (dealId) => sbCall(async () => {
  const { data, error } = await supabase.from(TABLE).select('*').eq('deal_id', dealId)
    .order('recorded_at', { ascending: false, nullsFirst: false });
  if (error) throw error;
  return data || [];
}, { label: 'Load recordings' });

/** Uploads the file, then writes its row. A failed row write removes the file again. */
export const uploadDealRecording = (row, file) => sbCall(async () => {
  const up = await supabase.storage.from(BUCKET).upload(row.file_path, file, {
    cacheControl: '3600', upsert: false, contentType: row.mime_type,
  });
  if (up.error) throw up.error;
  const { data, error } = await supabase.from(TABLE).insert(row).select().single();
  if (error) {
    await supabase.storage.from(BUCKET).remove([row.file_path]);
    throw error;
  }
  return data;
}, { label: 'Upload recording', retries: 0 });

export const deleteDealRecording = (rec) => sbCall(async (attempt) => {
  const { data, error } = await supabase.from(TABLE).delete().eq('id', rec.id).select('id');
  if (error) throw error;
  if (!data.length && !attempt) throw new NotSavedError();
  await supabase.storage.from(BUCKET).remove([rec.file_path]);
}, { label: 'Delete recording' });

export const getDealRecording = (id) => sbCall(async () => {
  const { data, error } = await supabase.from(TABLE).select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}, { label: 'Load recording', retries: 0 });

export const recordingUrl = (filePath, expiresIn = 3600) => sbCall(async () => {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(filePath, expiresIn);
  if (error) throw error;
  return data.signedUrl;
}, { label: 'Open recording' });
