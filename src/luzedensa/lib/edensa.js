// Client for the Oficina Virtual of EDENSA / EDEN (oficinavirtual.edensa.com.ar).
// The site is a Widergy "UtilityGO" app: it makes these same requests from the browser.
const API = 'https://utilitygo.widergy.com/';
const SITE = 'https://oficinavirtual.edensa.com.ar';
const UTILITY_ID = '10'; // EDEN within the Widergy platform
const TIMEOUT = 60000;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

class EdensaError extends Error {
  constructor(message, { status, auth = false } = {}) {
    super(message);
    this.status = status;
    this.auth = auth;
  }
}

function errorText(json) {
  const errs = json && json.errors;
  if (Array.isArray(errs)) return errs.map((e) => e && e.message).filter(Boolean).join(' ');
  return (json && (json.error || json.message)) || '';
}

async function request(path, { method = 'GET', token, body, fetchImpl = fetch } = {}) {
  const url = path.startsWith('http') ? path : API + path.replace(/^\//, '');
  const headers = {
    'User-Agent': UA,
    Accept: 'application/json',
    'Utility-ID': UTILITY_ID,
    Channel: 'web',
    Origin: SITE,
    Referer: `${SITE}/`,
  };
  if (token) headers.Authorization = token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (err) {
    throw new EdensaError(`No se pudo conectar con ${new URL(url).host}: ${err.message}`);
  }
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new EdensaError(`Respuesta inesperada de ${new URL(url).pathname} (${res.status})`, { status: res.status });
  }
  if (!res.ok) {
    throw new EdensaError(errorText(json) || `${new URL(url).pathname} respondió ${res.status}`, {
      status: res.status,
      auth: res.status === 401 || res.status === 403,
    });
  }
  return { status: res.status, json };
}

// The */async endpoints and printed_bill answer 202 with a job; its result is polled
async function job(path, { token, fetchImpl, wait = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 60 } = {}) {
  const first = await request(path, { token, fetchImpl });
  if (first.status !== 202) return first.json;
  const id = first.json.job_id || first.json.response;
  const url = first.json.url || `${API}async_request/jobs?id=${encodeURIComponent(id)}`;
  for (let i = 0; i < tries; i++) {
    await wait(1500);
    const r = await request(url, { token, fetchImpl });
    if (r.status !== 202) return r.json;
  }
  throw new EdensaError(`La Oficina Virtual no terminó de responder ${path.split('?')[0]}`);
}

async function login(email, password, opts = {}) {
  let r;
  try {
    r = await request('api/v1/users/sessions', {
      ...opts,
      method: 'POST',
      body: { email: String(email).trim(), password: String(password) },
    });
  } catch (err) {
    if (err.status >= 400 && err.status < 500) err.auth = true;
    throw err;
  }
  const token = r.json && r.json.access_token;
  if (!token) throw new EdensaError('Usuario o contraseña incorrectos', { auth: true });
  return token;
}

// Supplies (suministros) associated to the account
async function accounts(token, opts = {}) {
  const list = await job('api/v1/accounts/async?brief_data=true', { ...opts, token });
  if (!Array.isArray(list)) throw new EdensaError('La Oficina Virtual no devolvió los suministros');
  return list;
}

async function bills(token, accountId, opts = {}) {
  const json = await job(`api/v1/accounts/${encodeURIComponent(accountId)}/bills/async?page_size=24&page=1`, { ...opts, token });
  if (!json || !Array.isArray(json.bills)) throw new EdensaError('La Oficina Virtual no devolvió la lista de facturas');
  return json.bills;
}

async function billPdf(token, clientNumber, externalId, opts = {}) {
  const json = await job(
    `api/v1/bills/printed_bill?client_number=${encodeURIComponent(clientNumber)}&external_id=${encodeURIComponent(externalId)}`,
    { ...opts, token },
  );
  const data = json && json.base64 ? Buffer.from(json.base64, 'base64') : null;
  if (!data || data.subarray(0, 5).toString() !== '%PDF-') {
    throw new EdensaError((json && json.error) || 'La factura todavía no está disponible para descargar');
  }
  return data;
}

module.exports = { login, accounts, bills, billPdf, job, EdensaError };
