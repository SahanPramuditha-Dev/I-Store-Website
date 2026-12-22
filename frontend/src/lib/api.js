import axios from 'axios';
import { clearAuthState, getAuthValue } from './rbac';

const REQUEST_TIMEOUT_MS = 15000;
const MAX_GET_RETRIES = 2;

const isLocalhost = typeof window !== 'undefined' && (
  window.location.protocol === 'file:'
  || window.location.hostname === 'localhost'
  || window.location.hostname === '127.0.0.1'
);
export const API_BASE_URL = globalThis.window?.istore?.backendUrl || import.meta.env.VITE_API_URL || (isLocalhost ? 'http://127.0.0.1:8000' : 'https://i-store-website-by6z.vercel.app');

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
});

api.interceptors.request.use((config) => {
  const fullUrl = String(config.url || '');
  const isLocalRequest = isLocalhost || fullUrl.includes('127.0.0.1') || fullUrl.includes('localhost') || fullUrl.startsWith('/');
  if (!isLocalRequest && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.reject(new axios.AxiosError('You are offline. Reconnect to continue.', 'ERR_NETWORK', config));
  }
  const token = getAuthValue('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  if (typeof config.__retryCount !== 'number') config.__retryCount = 0;
  return config;
});

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableGet(error) {
  const method = String(error?.config?.method || '').toLowerCase();
  if (method !== 'get') return false;
  if (error.code === 'ECONNABORTED') return true;
  if (!error.response) return true;
  const status = Number(error.response.status || 0);
  return status >= 500 || status === 429;
}

function toUserMessage(error) {
  const config = error?.config || {};
  const fullUrl = String(config.url || '');
  const isLocalRequest = isLocalhost || fullUrl.includes('127.0.0.1') || fullUrl.includes('localhost') || fullUrl.startsWith('/');
  if (!isLocalRequest && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You are offline. Please check your network connection.';
  }
  if (error.code === 'ECONNABORTED') {
    return 'Request timed out. Please try again.';
  }
  const message = error.response?.data?.message;
  if (typeof message === 'string' && message.trim()) return message;
  const detail = error.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (!error.response) return 'Unable to reach backend service.';
  return `Request failed (${error.response.status}).`;
}

api.interceptors.response.use(
  (response) => {
    const payload = response?.data;
    if (payload && typeof payload === 'object' && payload.success === true && Object.prototype.hasOwnProperty.call(payload, 'data')) {
      response.data = payload.data;
    }
    return response;
  },
  async (error) => {
    if (axios.isCancel(error)) return Promise.reject(error);
    const config = error?.config || {};
    if (isRetryableGet(error) && Number(config.__retryCount || 0) < MAX_GET_RETRIES) {
      config.__retryCount = Number(config.__retryCount || 0) + 1;
      const backoff = 350 * config.__retryCount;
      await delay(backoff);
      return api.request(config);
    }

    const reqUrl = String(config.url || '');
    if (error.response?.status === 402 || error.response?.data?.error === 'LICENSE_REQUIRED') {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('istore_license_locked', { detail: error.response?.data }));
      }
    }
    if (error.response?.status === 401 && !reqUrl.includes('/auth/login')) {
      clearAuthState();
      if (typeof window !== 'undefined') {
        if (window.location.protocol === 'file:') {
          if (window.location.hash !== '#/login') {
            window.location.hash = '#/login';
          }
        } else if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
      }
    }
    const code = error?.response?.data?.error_code;
    error.userMessage = toUserMessage(error);
    // The server sends its reason as "message". Many screens look for "detail", so give it both names.
    // A crash or a failed form check has no reason worth showing, so those keep the screen's own words.
    const body = error?.response?.data;
    if (body && typeof body.message === 'string' && body.detail === undefined && error.response.status < 500 && body.message !== 'Request validation failed') {
      body.detail = body.message;
    }
    if (typeof code === 'string' && code.trim()) {
      error.errorCode = code;
    }
    return Promise.reject(error);
  }
);

export default api;
