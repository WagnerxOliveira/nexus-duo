import {
  getSupabaseBrowserClient,
  isSupabaseConfigured,
} from '@/core/supabase/client';
import {
  NEXUS_PRIVACY_VERSION,
  NEXUS_TERMS_VERSION,
  NEXUS_WEB_APP_VERSION,
} from '@/core/legal/legalDocumentsBr';
import type { GameSearchItem } from '@/core/domain/types';

export interface EdgeFunctionResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
  data?: T;
}

export interface RegisterStartResponse {
  ok: boolean;
  masked_email?: string;
  expires_in_seconds?: number;
  cooldown_seconds?: number;
}

export interface VerifyOtpResponse {
  ok: boolean;
  verified?: boolean;
  reset_token?: string;
  remaining_attempts?: number;
}

export interface ForgotPasswordResponse {
  ok: boolean;
  masked_email?: string;
  expires_in_seconds?: number;
  cooldown_seconds?: number;
}

export interface ResetPasswordResponse {
  ok: boolean;
  message?: string;
}

export type OtpPurpose = 'signup_verify' | 'password_reset';

function getFunctionsBaseUrl(): { url: string; anonKey: string } | null {
  if (!isSupabaseConfigured()) return null;
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '');
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

async function callEdgeFunction<T>(
  functionName: string,
  payload: Record<string, unknown>,
  options?: { requireAuth?: boolean },
): Promise<EdgeFunctionResult<T>> {
  const config = getFunctionsBaseUrl();
  if (!config) {
    return {
      ok: false,
      status: 503,
      code: 'SUPABASE_NOT_CONFIGURED',
      message:
        'Supabase não configurado neste ambiente. Use o Modo Demo (/app?demo=1) para testar imediatamente.',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: config.anonKey,
  };

  const client = getSupabaseBrowserClient();
  if (client) {
    const {
      data: { session },
    } = await client.auth.getSession();
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    } else if (options?.requireAuth) {
      return {
        ok: false,
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Faça login para usar este recurso.',
      };
    } else {
      headers.Authorization = `Bearer ${config.anonKey}`;
    }
  } else {
    headers.Authorization = `Bearer ${config.anonKey}`;
  }

  try {
    const res = await fetch(`${config.url}/functions/v1/${functionName}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        code: typeof body.code === 'string' ? body.code : 'EDGE_ERROR',
        message:
          typeof body.message === 'string'
            ? body.message
            : typeof body.error === 'string'
              ? body.error
              : `Falha na solicitação (${res.status}).`,
        data: body as T,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: body as T,
      message: typeof body.message === 'string' ? body.message : undefined,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Não foi possível conectar ao servidor. Verifique sua conexão.',
    };
  }
}

export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<EdgeFunctionResult<{ userId: string }>> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return {
      ok: false,
      status: 503,
      code: 'SUPABASE_NOT_CONFIGURED',
      message:
        'Supabase não configurado neste ambiente. Entre pelo Modo Demo (/app?demo=1).',
    };
  }

  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });

  if (error || !data.user) {
    const msg = error?.message ?? 'E-mail ou senha inválidos.';
    const unconfirmed = msg.toLowerCase().includes('email not confirmed');
    return {
      ok: false,
      status: unconfirmed ? 403 : 401,
      code: unconfirmed ? 'EMAIL_NOT_CONFIRMED' : 'INVALID_CREDENTIALS',
      message: unconfirmed
        ? 'Seu e-mail ainda não foi verificado via código OTP de 6 dígitos.'
        : 'E-mail ou senha incorretos. Confira suas credenciais.',
    };
  }

  return {
    ok: true,
    status: 200,
    data: { userId: data.user.id },
  };
}

export async function signInWithDiscordOAuth(
  nextPath = '/app',
): Promise<EdgeFunctionResult> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return {
      ok: false,
      status: 503,
      code: 'SUPABASE_NOT_CONFIGURED',
      message:
        'Discord OAuth2 requer Supabase configurado. Use o Modo Demo (/app?demo=1) para testar.',
    };
  }

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://nexusduo.app';
  const redirectTo = `${origin}/auth/callback?next=${encodeURIComponent(nextPath)}`;

  const { error } = await client.auth.signInWithOAuth({
    provider: 'discord',
    options: { redirectTo },
  });

  if (error) {
    return {
      ok: false,
      status: 400,
      code: 'OAUTH_ERROR',
      message: error.message,
    };
  }

  return { ok: true, status: 200 };
}

export async function startEmailRegistration(params: {
  email: string;
  confirmEmail: string;
  password: string;
  confirmPassword: string;
  acceptTerms: boolean;
  confirmAge18Plus: boolean;
}): Promise<EdgeFunctionResult<RegisterStartResponse>> {
  return callEdgeFunction<RegisterStartResponse>('auth-register-start', {
    email: params.email.trim().toLowerCase(),
    confirm_email: params.confirmEmail.trim().toLowerCase(),
    password: params.password,
    confirm_password: params.confirmPassword,
    accept_terms: params.acceptTerms,
    confirm_age_18_plus: params.confirmAge18Plus,
    terms_version: NEXUS_TERMS_VERSION,
    privacy_version: NEXUS_PRIVACY_VERSION,
    app_version: NEXUS_WEB_APP_VERSION,
  });
}

export async function verifyEmailOtp(params: {
  email: string;
  code: string;
  purpose: OtpPurpose;
}): Promise<EdgeFunctionResult<VerifyOtpResponse>> {
  return callEdgeFunction<VerifyOtpResponse>('auth-verify-otp', {
    email: params.email.trim().toLowerCase(),
    code: params.code.trim(),
    purpose: params.purpose,
  });
}

export async function requestPasswordResetOtp(
  email: string,
): Promise<EdgeFunctionResult<ForgotPasswordResponse>> {
  return callEdgeFunction<ForgotPasswordResponse>('auth-forgot-password', {
    email: email.trim().toLowerCase(),
  });
}

export async function completePasswordReset(params: {
  email: string;
  resetToken: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<EdgeFunctionResult<ResetPasswordResponse>> {
  return callEdgeFunction<ResetPasswordResponse>('auth-reset-password', {
    email: params.email.trim().toLowerCase(),
    reset_token: params.resetToken.trim(),
    new_password: params.newPassword,
    confirm_password: params.confirmPassword,
  });
}

export async function searchGamesCatalog(
  query: string,
  limit = 10,
): Promise<GameSearchItem[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const result = await callEdgeFunction<{
    results?: Array<{
      id?: number;
      external_source?: string;
      external_id?: string;
      title?: string;
      slug?: string;
      cover_url?: string;
      genres?: string[];
      platforms?: string[];
      supports_crossplay?: boolean;
    }>;
  }>('game-search', { q: trimmed, limit }, { requireAuth: true });

  if (!result.ok || !result.data?.results) {
    return [];
  }

  return result.data.results
    .filter((item) => Boolean(item.title && item.slug))
    .map((item) => ({
      id: item.id,
      externalSource: item.external_source,
      externalId: item.external_id,
      title: String(item.title),
      slug: String(item.slug),
      coverUrl: item.cover_url,
      genres: Array.isArray(item.genres) ? item.genres : [],
      platforms: Array.isArray(item.platforms) ? item.platforms : ['pc'],
      supportsCrossplay: Boolean(item.supports_crossplay),
    }));
}
