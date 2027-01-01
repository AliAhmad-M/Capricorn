#!/usr/bin/env node
/**
 * Friend Invite Manager for the Capricorn Cloudflare Worker Proxy.
 *
 * Environment variables:
 *   CAPRICORN_PROXY_URL   e.g. https://capricorn-proxy.<subdomain>.workers.dev
 *   CAPRICORN_ADMIN_SECRET  The ADMIN_SECRET configured in `wrangler secret put ADMIN_SECRET`
 *
 * Usage:
 *   node manage-invites.mjs create "Hamza" --chat 50 --tts 30 --stt 25 --search 20 --days 14
 *   node manage-invites.mjs list
 *   node manage-invites.mjs disable CAPRI-XXXX-XXXX
 *   node manage-invites.mjs enable CAPRI-XXXX-XXXX
 *   node manage-invites.mjs revoke CAPRI-XXXX-XXXX
 */

const baseUrl = (process.env.CAPRICORN_PROXY_URL || '').trim().replace(/\/+$/, '');
const adminSecret = (process.env.CAPRICORN_ADMIN_SECRET || '').trim();

if (!baseUrl || !adminSecret) {
  console.error(
    'Set CAPRICORN_PROXY_URL and CAPRICORN_ADMIN_SECRET environment variables first.'
  );
  process.exit(1);
}

const [, , command, ...rest] = process.argv;

function parseFlag(args, flag) {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

async function api(method, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'X-Admin-Secret': adminSecret,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // plain text fallback
  }
  if (!res.ok) {
    console.error(`HTTP ${res.status}:`, parsed);
    process.exit(1);
  }
  return parsed;
}

if (command === 'create') {
  const label = rest[0] && !rest[0].startsWith('--') ? rest[0] : 'Friend';
  const chat = parseFlag(rest, '--chat');
  const stt = parseFlag(rest, '--stt');
  const tts = parseFlag(rest, '--tts');
  const search = parseFlag(rest, '--search');
  const days = parseFlag(rest, '--days');
  const code = parseFlag(rest, '--code');

  const body = { label };
  if (code) body.code = code;
  if (days !== undefined) body.expiresInDays = Number(days);
  const dailyLimits = {};
  if (chat !== undefined) dailyLimits.chat = Number(chat);
  if (stt !== undefined) dailyLimits.stt = Number(stt);
  if (tts !== undefined) dailyLimits.tts = Number(tts);
  if (search !== undefined) dailyLimits.search = Number(search);
  if (Object.keys(dailyLimits).length > 0) body.dailyLimits = dailyLimits;

  const data = await api('POST', '/v1/admin/invites', body);
  console.log('Invite created:');
  console.log(JSON.stringify(data.invite, null, 2));
} else if (command === 'list') {
  const data = await api('GET', '/v1/admin/invites');
  console.log(`Day (UTC): ${data.day}`);
  for (const inv of data.invites) {
    const status = inv.active ? 'ACTIVE' : 'DISABLED';
    console.log(
      `- ${inv.code} (${inv.label}) [${status}] ` +
        `chat ${inv.usage.chat}/${inv.dailyLimits.chat}, ` +
        `tts ${inv.usage.tts}/${inv.dailyLimits.tts}, ` +
        `stt ${inv.usage.stt}/${inv.dailyLimits.stt}, ` +
        `search ${inv.usage.search}/${inv.dailyLimits.search}` +
        (inv.expiresAt ? ` | expires ${inv.expiresAt.slice(0, 10)}` : '')
    );
  }
} else if (command === 'disable' || command === 'enable') {
  const code = rest[0];
  if (!code) {
    console.error(`Usage: node manage-invites.mjs ${command} <INVITE_CODE>`);
    process.exit(1);
  }
  const data = await api('PATCH', `/v1/admin/invites/${encodeURIComponent(code)}`, {
    active: command === 'enable',
  });
  console.log(JSON.stringify(data.invite, null, 2));
} else if (command === 'revoke') {
  const code = rest[0];
  if (!code) {
    console.error('Usage: node manage-invites.mjs revoke <INVITE_CODE>');
    process.exit(1);
  }
  const data = await api('DELETE', `/v1/admin/invites/${encodeURIComponent(code)}`);
  console.log(JSON.stringify(data, null, 2));
} else {
  console.log(
    [
      'Commands:',
      '  create "<Friend Name>" [--chat 60] [--tts 40] [--stt 30] [--search 25] [--days 14] [--code CUSTOM-CODE]',
      '  list',
      '  disable <CODE>',
      '  enable <CODE>',
      '  revoke <CODE>',
    ].join('\n')
  );
}
