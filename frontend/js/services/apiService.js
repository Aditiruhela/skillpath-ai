/**
 * Centralized backend API client for Gemini generation, signed learner sessions,
 * roadmap progression, GitHub project audits, and review issue reports.
 */

function resolveBackendUrl() {
    const configured = String(
        (typeof window !== 'undefined' && window.SKILLPATH_CONFIG?.API_BASE_URL) || ''
    ).trim().replace(/\/+$/, '');
    if (configured) {
        return configured;
    }
    const proto = typeof window !== 'undefined' ? window.location.protocol : '';
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    if (proto === 'file:' || host === '127.0.0.1' || host === 'localhost') {
        return 'http://127.0.0.1:8000';
    }
    // Same-origin relative '/api/*' fallback when reverse-proxied in production
    return '';
}

const BACKEND_URL = resolveBackendUrl();
let _lastBackendSuccessAt = 0;
const _WARM_WINDOW_MS = 12 * 60 * 1000;

function isBackendWarmRecently() {
    return _lastBackendSuccessAt > 0 && (Date.now() - _lastBackendSuccessAt) < _WARM_WINDOW_MS;
}

function _markBackendAlive() {
    _lastBackendSuccessAt = Date.now();
}

function _wrapNetworkError(err) {
    if (err?.isTimeout || err?.code === 'CLIENT_TIMEOUT') {
        return err;
    }
    if (err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(err?.message || '')) {
        const targetLabel = BACKEND_URL || window.location.origin;
        const netErr = new Error(
            `Cannot reach the SkillPath backend server (${targetLabel}). Please verify the backend service is running and reachable.`
        );
        netErr.isNetworkError = true;
        return netErr;
    }
    return err;
}

function _buildHttpApiError(status, errPayload) {
    const structured = errPayload?.error;
    const msg = structured?.message
        || (typeof errPayload?.detail === 'string' ? errPayload.detail : null)
        || `Request failed with status ${status}.`;
    const err = new Error(msg);
    err.status = status;
    err.code = structured?.code || `HTTP_${status}`;
    err.retryable = typeof structured?.retryable === 'boolean'
        ? structured.retryable
        : (status >= 500 || status === 408);
    err.retryAfterSeconds = structured?.retryAfterSeconds ?? null;
    err.quotaScope = structured?.quotaScope ?? null;
    return err;
}

async function fetchOnce(url, options = {}) {
    const { timeoutMs, signal: externalSignal, ...fetchOptions } = options;
    let controller = null;
    let timerId = null;
    let timedOut = false;

    if (timeoutMs || externalSignal) {
        controller = new AbortController();
        if (externalSignal) {
            if (externalSignal.aborted) {
                controller.abort();
            } else {
                externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
            }
        }
        if (timeoutMs && Number(timeoutMs) > 0) {
            timerId = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, Number(timeoutMs));
        }
        fetchOptions.signal = controller.signal;
    }

    try {
        const res = await fetch(url, fetchOptions);
        _markBackendAlive();
        return res;
    } catch (err) {
        if (timedOut || (err?.name === 'AbortError' && !externalSignal?.aborted)) {
            const timeoutErr = new Error('Request timed out while waiting for the server. Please retry.');
            timeoutErr.code = 'CLIENT_TIMEOUT';
            timeoutErr.isTimeout = true;
            timeoutErr.retryable = true;
            throw timeoutErr;
        }
        throw _wrapNetworkError(err);
    } finally {
        if (timerId) clearTimeout(timerId);
    }
}

async function ensureLearnerSession(forceRefresh = false, requestOptions = {}) {
    let token = !forceRefresh ? localStorage.getItem(CONFIG.STORAGE_KEYS.LEARNER_TOKEN) : null;
    if (token && !forceRefresh) {
        return token;
    }

    const res = await fetchOnce(`${BACKEND_URL}/api/session`, {
        method: 'POST',
        headers: token ? { 'X-Learner-Token': token } : {},
        timeoutMs: requestOptions.timeoutMs ?? 65000,
        signal: requestOptions.signal
    });

    let data = null;
    try {
        data = await res.json();
    } catch {
        data = null;
    }

    if (!res.ok) {
        throw _buildHttpApiError(res.status, data);
    }

    if (!data?.token) {
        throw new Error('Invalid session response from server.');
    }
    localStorage.setItem(CONFIG.STORAGE_KEYS.LEARNER_TOKEN, data.token);
    return data.token;
}

async function ensureBackendReady(timeoutMs = 65000) {
    if (!isBackendWarmRecently()) {
        const healthRes = await fetchOnce(`${BACKEND_URL}/health`, {
            method: 'GET',
            timeoutMs
        });
        if (!healthRes.ok && healthRes.status >= 500) {
            throw _buildHttpApiError(healthRes.status, null);
        }
    }
    return ensureLearnerSession(false, { timeoutMs });
}

async function apiRequest(path, options = {}) {
    const token = await ensureLearnerSession(false, { timeoutMs: options.timeoutMs });
    const headers = {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
        'X-Learner-Token': token
    };

    let res = await fetchOnce(`${BACKEND_URL}${path}`, {
        ...options,
        headers
    });

    if (res.status === 401) {
        const refreshedToken = await ensureLearnerSession(true, { timeoutMs: options.timeoutMs });
        res = await fetchOnce(`${BACKEND_URL}${path}`, {
            ...options,
            headers: {
                ...headers,
                'X-Learner-Token': refreshedToken
            }
        });
    }

    let data = null;
    try {
        data = await res.json();
    } catch {
        data = null;
    }

    if (!res.ok) {
        throw _buildHttpApiError(res.status, data);
    }

    return data;
}

async function callGeminiApi(payload, systemInstruction = null, requestOptions = {}) {
    const data = await apiRequest('/api/generate', {
        method: 'POST',
        body: JSON.stringify({ payload, systemInstruction }),
        timeoutMs: requestOptions.timeoutMs ?? (typeof CONFIG !== 'undefined' ? CONFIG.TIMEOUT_MS : 90000),
        signal: requestOptions.signal
    });

    const jsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!jsonText) {
        throw new Error('The AI service returned an empty roadmap response. Please retry.');
    }
    return JSON.parse(jsonText);
}
