/**
 * Runtime deployment configuration for SkillPath Frontend.
 *
 * Local development:
 *   Leave API_BASE_URL empty (''). apiService.js automatically targets
 *   'http://127.0.0.1:8000' when opened on localhost, 127.0.0.1, or file://.
 *
 * Production deployment (e.g. Vercel / Netlify static host + Render / Railway backend):
 *   Set API_BASE_URL to your deployed HTTPS backend base URL with no trailing slash:
 *     API_BASE_URL: 'https://your-backend.onrender.com'
 */
window.SKILLPATH_CONFIG = window.SKILLPATH_CONFIG || {
    API_BASE_URL: 'https://skillpath-backend-oyhv.onrender.com'
};

