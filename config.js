// This is a publishable client key. Never put service-role / secret keys in frontend code.
export const SUPABASE_URL = "https://pqnuknmxstemsjxhpmau.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_MIn8_W789sKC7N_EuT5IVg_oTxReg3Z";

// Peer-to-peer calls use STUN initially. Add short-lived TURN credentials via a trusted server if a relay is needed; never commit permanent TURN secrets.
export const CALL_ICE_SERVERS = [{urls:"stun:stun.l.google.com:19302"}];
