/**
 * Application configuration, localStorage persistence, and shared runtime state.
 */

const CONFIG = {
    GEMINI_MODEL: 'gemini-3-flash-preview',
    STORAGE_KEYS: {
        ACTIVE_PLAN: 'skillpath_active_plan',
        SAVED_PLANS: 'skillpath_saved_plans_list',
        THEME: 'skillpath_theme',
        STREAK: 'skillpath_learning_streak',
        NOTES: 'skillpath_study_notes',
        LEARNER_TOKEN: 'skillpath_learner_token',
        HIDE_KNOWN: 'skillpath_hide_known'
    },
    TIMEOUT_MS: 90000
};

const Storage = {
    get(key, fallback = null) {
        try {
            const val = localStorage.getItem(key);
            return val ? JSON.parse(val) : fallback;
        } catch (err) {
            console.warn(`Storage read failed for "${key}":`, err);
            return fallback;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (err) {
            console.warn(`Storage write failed for "${key}":`, err);
            return false;
        }
    }
};

/* Global Application State (preserved across components) */
let currentPlan = null;
let activeInputTab = 'manual';
let currentUploadedFile = null;
let extractedResumeSkills = [];
let activeSidebarTab = 'planner';
let activeResourceCategory = 'All';

/* Audit polling & expandable detail UI state (not persisted as authority) */
const activeAuditPollers = new Map();
const expandedAuditDetails = new Set();
const resubmitFormOpenWeeks = new Set();
let pendingAuditSubmitLocks = new Set();

/**
 * Tracks real learning activity dates in localStorage without fabricating fake progress.
 */
const ActivityTracker = {
    getStreakData() {
        return Storage.get(CONFIG.STORAGE_KEYS.STREAK, {
            streakDays: 0,
            lastActiveDate: null,
            weeklySessions: 0,
            weekStartDate: null
        });
    },

    recordActivity() {
        const today = new Date().toISOString().slice(0, 10);
        const data = this.getStreakData();

        if (data.lastActiveDate === today) {
            return data;
        }

        const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
        if (data.lastActiveDate === yesterday) {
            data.streakDays = (data.streakDays || 0) + 1;
        } else {
            data.streakDays = 1;
        }
        data.lastActiveDate = today;

        const now = new Date();
        const mondayOffset = (now.getDay() + 6) % 7;
        const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset)
            .toISOString()
            .slice(0, 10);

        if (data.weekStartDate !== weekStart) {
            data.weekStartDate = weekStart;
            data.weeklySessions = 1;
        } else {
            data.weeklySessions = (data.weeklySessions || 0) + 1;
        }

        Storage.set(CONFIG.STORAGE_KEYS.STREAK, data);
        if (typeof updateLearningMotivationUI === 'function') {
            updateLearningMotivationUI();
        }
        return data;
    }
};
