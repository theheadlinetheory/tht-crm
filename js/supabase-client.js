// SUPABASE CLIENT — single shared instance (one GoTrue client only).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=20270101205435';
// Exact version, not @2: a floating version changes the code every user runs with no deploy on our side.
// scripts/check-cdn-pins.mjs enforces the pin.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
