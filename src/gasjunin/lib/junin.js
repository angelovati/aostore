// Client for the Oficina Virtual of Grupo Servicios Junín. It makes the same
// requests the official web app (oficinavirtual.grupojunin.com.ar) makes from the browser.
const SITE = 'https://oficinavirtual.grupojunin.com.ar';
const API = 'https://administracion.grupojunin.com.ar/api';
const PDF_API = 'https://api-g4s.grupojunin.com.ar/service/facturas/pdf';
const TIMEOUT = 30000;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

class JuninError extends Error {
  constructor(message, { status, auth = false } = {}) {
    super(message);
    this.status = status;
    this.auth = auth;
  }
}

async function request(url, { method = 'GET', headers = {}, body, fetchImpl = fetch, as = 'json' } = {}) {
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers: { 'User-Agent': UA, Accept: as === 'json' ? 'application/json' : '*/*', ...headers },
      body,
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (err) {
    throw new JuninError(`No se pudo conectar con ${new URL(url).host}: ${err.message}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new JuninError('La Oficina Virtual rechazó la sesión', { status: res.status, auth: true });
  }
  if (as === 'buffer') return { status: res.status, type: res.headers.get('content-type') || '', data: Buffer.from(await res.arrayBuffer()) };
  if (as === 'text') {
    if (!res.ok) throw new JuninError(`${new URL(url).host} respondió ${res.status}`, { status: res.status });
    return res.text();
  }
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new JuninError(`Respuesta inesperada de ${new URL(url).pathname} (${res.status})`, { status: res.status });
  }
  if (!res.ok) {
    throw new JuninError(errorText(json) || `${new URL(url).pathname} respondió ${res.status}`, {
      status: res.status,
      auth: res.status === 422,
    });
  }
  return json;
}

function errorText(json) {
  const e = json && (json.error || json.errors || json.message);
  if (!e) return '';
  if (typeof e === 'string') return e;
  return Object.values(e).flat().filter((x) => typeof x === 'string').join(' ');
}

async function login(email, password, opts = {}) {
  const json = await request(`${API}/login`, {
    ...opts,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: String(email).toLowerCase().trim(), password: String(password) }),
  });
  const token = json && json.data && json.data.token;
  if (!json.success || !token) {
    throw new JuninError(errorText(json) || 'Usuario o contraseña incorrectos', { auth: true });
  }
  return `Bearer ${token}`;
}

// Every CIS the account has associated, wherever it sits in the response
function collectCis(node, out = new Set()) {
  if (Array.isArray(node)) node.forEach((n) => collectCis(n, out));
  else if (node && typeof node === 'object') {
    if (typeof node.cis === 'string' || typeof node.cis === 'number') out.add(String(node.cis));
    Object.values(node).forEach((n) => collectCis(n, out));
  }
  return out;
}

// The official app tells gas services apart by digits 2-3 of the CIS ("01")
function isGasCis(cis) {
  return String(cis).substring(1, 3) === '01';
}

async function gasServices(auth, opts = {}) {
  const json = await request(`${API}/user/services`, { ...opts, headers: { Authorization: auth } });
  return [...collectCis(json && json.data)].filter(isGasCis);
}

async function invoices(auth, cis, opts = {}) {
  const json = await request(`${API}/facturas/${encodeURIComponent(cis)}`, { ...opts, headers: { Authorization: auth } });
  const list = json && json.data && json.data.facturas;
  if (!Array.isArray(list)) throw new JuninError('La Oficina Virtual no devolvió la lista de facturas');
  return list;
}

// The PDF service takes a fixed key that the official app ships in its script;
// it is read from the live app so it keeps working if the site changes it.
async function pdfServiceToken(opts = {}) {
  const html = await request(`${SITE}/login`, { ...opts, as: 'text' });
  const script = /src="?\/?(js\/app\.[\w]+\.js)/.exec(html);
  if (!script) throw new JuninError('No encontré el script de la Oficina Virtual');
  const js = await request(`${SITE}/${script[1]}`, { ...opts, as: 'text' });
  const at = js.indexOf('downloadFacturaGas');
  const near = at >= 0 ? js.slice(at, at + 3000) : js;
  const m = /token:"(eyJ[\w-]+\.[\w-]+\.[\w-]+)"/.exec(near) || /token:"(eyJ[\w-]+\.[\w-]+\.[\w-]+)"/.exec(js);
  if (!m) throw new JuninError('No encontré la clave del servicio de facturas');
  return m[1];
}

async function invoicePdf(downKey, serviceToken, opts = {}) {
  // Same URL the official app builds (the key is sent as is)
  const res = await request(`${PDF_API}?key=${downKey}`, { ...opts, as: 'buffer', headers: { token: serviceToken } });
  if (res.status !== 200 || res.data.subarray(0, 5).toString() !== '%PDF-') {
    throw new JuninError('La factura todavía no está disponible para descargar', { status: res.status });
  }
  return res.data;
}

module.exports = { login, gasServices, invoices, pdfServiceToken, invoicePdf, isGasCis, collectCis, JuninError };
