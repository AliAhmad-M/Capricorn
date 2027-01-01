interface ErrorLike {
  message?: string;
  status?: number;
  statusCode?: number;
  code?: string;
  name?: string;
  cause?: {
    code?: string;
    name?: string;
  };
}

export function isToolCallFailure(error: unknown): boolean {
  const err = error as ErrorLike | null | undefined;
  return (
    err?.status === 400 && /tool_use_failed|tool call validation failed/i.test(err.message ?? '')
  );
}

export function shouldFallbackToNextModel(error: unknown): boolean {
  const err = error as ErrorLike | null | undefined;
  if (
    err?.code === 'MODEL_OUTPUT_LIMIT' ||
    err?.code === 'MODEL_EMPTY_RESPONSE' ||
    isToolCallFailure(error)
  ) {
    return true;
  }

  const status = Number(err?.status ?? err?.statusCode);
  const details = [err?.message, err?.code, err?.cause?.code, err?.name]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (
    status === 401 ||
    /authenticationerror|invalid api key|incorrect api key|invite_invalid|invite_disabled|invite_expired|invite_missing|quota_exceeded/.test(
      details
    )
  ) {
    return false;
  }

  if ([403, 404, 408, 409, 413, 429].includes(status) || status >= 500) {
    return true;
  }

  return /model.{0,50}(not found|unavailable|unsupported|decommissioned)|unsupported.{0,30}model|permission.{0,30}model|rate.?limit|quota|overload|capacity|(?:token|context).{0,40}(?:limit|maximum|exceed|too large|capacity|length)|(?:limit|maximum|exceed).{0,40}(?:token|context)|request.{0,20}too large|econnreset|econnrefused|enotfound|eai_again|etimedout|failed to fetch|fetch failed/.test(
    details
  );
}

export function getFriendlyErrorMessage(error: unknown): string {
  const err = error as ErrorLike | null | undefined;
  const message = typeof error === 'string' ? error : (err?.message ?? '');
  const status = Number(err?.status ?? err?.statusCode);
  const errorCode = [err?.code, err?.cause?.code].filter(Boolean).join(' ').toLowerCase();
  const errorName = `${err?.name ?? ''} ${err?.cause?.name ?? ''}`.toLowerCase();
  const details = `${message} ${errorCode} ${errorName}`.toLowerCase();

  if (/invite_disabled|invite code has been disabled/.test(details)) {
    return 'That invite code has been disabled. Ask for a fresh one or add your own API key in Settings.';
  }
  if (/invite_expired|invite code has expired/.test(details)) {
    return 'That invite code expired. Ask for a new one or pop your own API key into Settings.';
  }
  if (/invite_invalid|invite_missing|invalid invite code/.test(details)) {
    return "That invite code didn't work. Double-check it in Settings.";
  }
  if (/quota_exceeded|daily .* invite limit reached/.test(details)) {
    return "You hit today's invite limit! It resets at midnight UTC, or you can add your own API key in Settings.";
  }
  if (/set a groq api key|missing groq api key/.test(details)) {
    return "Hey now, you haven't hooked up a Groq API key or invite code yet. Pop one into Settings so we can play!";
  }
  if (status === 401 || /authenticationerror|invalid api key|incorrect api key/.test(details)) {
    return "Ooh, that Groq API key didn't work at all. Double-check it in Settings, buddy.";
  }
  if (status === 403 || /permissiondeniederror|insufficient permissions/.test(details)) {
    return 'Groq locked me out of that model with this key. Check your key or model settings.';
  }
  if (status === 404 || /notfounderror|model.*not found/.test(details)) {
    return "Couldn't find that model or page anywhere. Check the name or link and try again.";
  }
  if (status === 429 || /ratelimiterror|rate limit|quota exceeded/.test(details)) {
    return "Groq's a little swamped right now, or your limit kicked in. Give it a sec and try again.";
  }
  if (status >= 500 || /internalservererror|service unavailable/.test(details)) {
    return "Their servers are having a meltdown over there. Give it a moment and let's try again.";
  }
  if (errorName.includes('timeout') || /timed out|timeout|etimedout/.test(details)) {
    return 'Ugh, that took way too long and timed out. Check your connection and try again.';
  }
  if (
    /enotfound|eai_again|econnreset|econnrefused|networkerror|failed to fetch|fetch failed/.test(
      details
    )
  ) {
    return "Can't reach the network right now. Check your internet connection and let's go again.";
  }
  if (details.includes('unsupported voice recording format')) {
    return "That audio format doesn't play nice with transcription. Try recording again.";
  }
  if (status === 400 || status === 422) {
    return "Groq didn't like that request. Check your model settings and give it another shot.";
  }

  return 'Huh, something went sideways on my end. Come on, try that again!';
}
