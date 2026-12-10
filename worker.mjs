import { API_PREFIX, handleTicketApi, serveTicketPage } from './worker/ticketing.mjs';
import { campaignGateway, serveAdmin } from './worker/campaigns/gateway.mjs';
import { PUBLIC_CASE_API, handlePublicCaseApi, serveCasePage } from './worker/cases.mjs';
import { ADMIN_SUPPORT_PREFIX, PUBLIC_SUPPORT_API, handleAdminSupport, handlePublicSupportApi } from './worker/support.mjs';

const PREFIX = '/mibc-pulse';
const PROJECT_TOKEN = 'phc_DbtF2v2rM5f4jj4quFvWzDebRTytBxvbhKNsLvgc2Zim';

// True for "/admin" and anything below it, like "/admin/emails/".
const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // Help desk screens inside /admin. Handled here, not by the campaign service.
    if (under(url.pathname, ADMIN_SUPPORT_PREFIX)) return handleAdminSupport(request, env);
    if (under(url.pathname, '/api/campaigns')) return campaignGateway(request, env);
    if (under(url.pathname, '/admin')) return serveAdmin(request, env);
    if (url.pathname.startsWith(API_PREFIX)) return handleTicketApi(request, env, ctx);
    if (url.pathname.startsWith(PUBLIC_SUPPORT_API)) return handlePublicSupportApi(request, env);
    if (url.pathname.startsWith(PUBLIC_CASE_API)) return handlePublicCaseApi(request, env, ctx);
    if (under(url.pathname, '/case')) return serveCasePage(request, env, '/case/', ctx);
    if (under(url.pathname, '/casemanagement')) return serveCasePage(request, env, '/casemanagement/');
    if (under(url.pathname, '/ticketmanagement')) return serveTicketPage(request, env);
    if (!url.pathname.startsWith(`${PREFIX}/`)) return env.ASSETS.fetch(request);

    const path = url.pathname.slice(PREFIX.length);
    const asset = path.startsWith('/static/') || path.startsWith('/array/');
    const api = /^\/(e|i\/v0\/e|flags|decide|capture|batch)\/?$/.test(path);
    if (!asset && !api) return new Response('Not found', { status: 404 });
    if (!['GET', 'HEAD', 'POST', 'OPTIONS'].includes(request.method) || (asset && request.method === 'POST')) {
      return new Response('Method not allowed', { status: 405 });
    }

    const headers = new Headers(request.headers);
    headers.delete('cookie');
    headers.delete('host');
    if (headers.get('authorization') !== `Bearer ${PROJECT_TOKEN}`) headers.delete('authorization');
    const ip = request.headers.get('CF-Connecting-IP');
    headers.delete('x-forwarded-for');
    if (ip) headers.set('x-forwarded-for', ip);

    const upstream = `https://${asset ? 'us-assets.i.posthog.com' : 'us.i.posthog.com'}${path}${url.search}`;
    try {
      const response = await fetch(upstream, {
        method: request.method,
        headers,
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
        redirect: 'manual',
      });
      const outgoing = new Headers(response.headers);
      outgoing.delete('set-cookie');
      if (!asset) outgoing.set('cache-control', 'no-store');
      return new Response(response.body, { status: response.status, headers: outgoing });
    } catch {
      return new Response('Service temporarily unavailable', { status: 502, headers: { 'cache-control': 'no-store' } });
    }
  },
};
