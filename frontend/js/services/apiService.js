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

function _wrapNetworkError(err) {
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

async function fetchOnce(url, options) {
    try {
        return await fetch(url, options);
    } catch (err) {
        throw _wrapNetworkError(err);
    }
}

async function ensureLearnerSession(forceRefresh = false) {
    let token = !forceRefresh ? localStorage.getItem(CONFIG.STORAGE_KEYS.LEARNER_TOKEN) : null;
    if (token && !forceRefresh) {
        return token;
    }

    const res = await fetchOnce(`${BACKEND_URL}/api/session`, {
        method: 'POST',
        headers: token ? { 'X-Learner-Token': token } : {}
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

async function apiRequest(path, options = {}) {
    const token = await ensureLearnerSession(false);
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
        const refreshedToken = await ensureLearnerSession(true);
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

async function callGeminiApi(payload, systemInstruction = null) {
    const data = await apiRequest('/api/generate', {
        method: 'POST',
        body: JSON.stringify({ payload, systemInstruction })
    });

    const jsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!jsonText) {
        throw new Error('The AI service returned an empty roadmap response. Please retry.');
    }
    return JSON.parse(jsonText);
}
