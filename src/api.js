const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const API_PREFIX = '/api/v1';
let activeRequests = 0;
const loadingListeners = new Set();

export function subscribeToApiLoading(listener) {
  loadingListeners.add(listener);
  listener(activeRequests > 0);
  return () => loadingListeners.delete(listener);
}

function updateActiveRequests(amount) {
  const wasLoading = activeRequests > 0;
  activeRequests += amount;
  const isLoading = activeRequests > 0;
  if (wasLoading !== isLoading) {
    loadingListeners.forEach(listener => listener(isLoading));
  }
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request(path, { token, method = 'GET', body, trackLoading = true } = {}) {
  if (!API_BASE_URL) {
    throw new Error('Configure VITE_API_BASE_URL no arquivo .env antes de conectar à API.');
  }

  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  if (trackLoading) updateActiveRequests(1);
  try {
    let response;
    try {
      response = await fetch(`${API_BASE_URL}${API_PREFIX}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      if (error instanceof TypeError) {
        throw new Error('Não foi possível conectar à API. Verifique o endereço e a configuração de CORS.');
      }
      throw error;
    }

    const text = await response.text();
    let result = null;
    if (text) {
      try {
        result = JSON.parse(text);
      } catch {
        throw new Error(`A API retornou uma resposta inválida (${response.status}).`);
      }
    }

    if (!response.ok) {
      const detail = result?.detail;
      const message = Array.isArray(detail)
        ? detail.map(item => item.msg).filter(Boolean).join('; ')
        : typeof detail === 'string' ? detail : '';
      throw new ApiError(message || `A solicitação à API falhou (${response.status}).`, response.status);
    }

    return result;
  } finally {
    if (trackLoading) updateActiveRequests(-1);
  }
}

export const api = {
  login: (email, password) => request('/auth/login', {
    method: 'POST',
    body: { email, senha: password },
  }),

  logout: token => request('/auth/logout', {
    token,
    method: 'POST',
    trackLoading: false,
  }),

  register: data => request('/empresas', {
    method: 'POST',
    body: data,
  }),

  async loadAccount(token) {
    const [companies, buildings, records] = await Promise.all([
      request('/empresas', { token }),
      request('/predios', { token }),
      request('/consumos', { token }),
    ]);

    if (!Array.isArray(companies) || !companies[0]) {
      throw new Error('A API não retornou os dados da empresa autenticada.');
    }
    return { company: companies[0], buildings, records };
  },

  createBuilding: (token, data) => request('/predios', {
    token,
    method: 'POST',
    body: data,
  }),

  updateBuilding: (token, id, data) => request(`/predios/${id}`, {
    token,
    method: 'PATCH',
    body: data,
  }),

  deleteBuilding: (token, id) => request(`/predios/${id}`, {
    token,
    method: 'DELETE',
  }),

  createConsumption: (token, data) => request('/consumos', {
    token,
    method: 'POST',
    body: data,
  }),

  updateConsumption: (token, id, data) => request(`/consumos/${id}`, {
    token,
    method: 'PATCH',
    body: data,
  }),

  updateCompany: (token, id, data) => request(`/empresas/${id}`, {
    token,
    method: 'PATCH',
    body: data,
  }),

  deleteCompany: (token, id) => request(`/empresas/${id}`, {
    token,
    method: 'DELETE',
  }),
};
