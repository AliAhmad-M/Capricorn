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

  if (status === 401 || /authenticationerror|invalid api key|incorrect api key/.test(details)) {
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

  if (/set a groq api key|missing groq api key/.test(details)) {
    return "Uh oh, it looks like you haven't set up your Groq API key yet. Add it in Settings and we'll be back in business.";
  }
  if (status === 401 || /authenticationerror|invalid api key|incorrect api key/.test(details)) {
    return "That Groq API key doesn't seem to be valid. Check it in Settings, choom.";
  }
  if (status === 403 || /permissiondeniederror|insufficient permissions/.test(details)) {
    return "Groq won't let me use that model with this API key. Check your key and model settings.";
  }
  if (status === 404 || /notfounderror|model.*not found/.test(details)) {
    return "I couldn't find that model or page. Check the model name or the address and try again.";
  }
  if (status === 429 || /ratelimiterror|rate limit|quota exceeded/.test(details)) {
    return "Groq's a little swamped or your usage limit kicked in. Give it a moment, then try again.";
  }
  if (status >= 500 || /internalservererror|service unavailable/.test(details)) {
    return 'The service is having a rough moment. Give it a bit and try again, choom.';
  }
  if (errorName.includes('timeout') || /timed out|timeout|etimedout/.test(details)) {
    return 'That took too long and timed out. Check your connection and give it another go.';
  }
  if (
    /enotfound|eai_again|econnreset|econnrefused|networkerror|failed to fetch|fetch failed/.test(
      details
    )
  ) {
    return "I can't reach the service right now. Check your internet connection and try again.";
  }
  if (details.includes('unsupported voice recording format')) {
    return "This recording format won't play nice with transcription. Try recording again.";
  }
  if (status === 400 || status === 422) {
    return "Groq couldn't process that request. Check the model settings and try again.";
  }

  return 'Ugh, something went sideways on my end. Give it another shot, choom.';
}
