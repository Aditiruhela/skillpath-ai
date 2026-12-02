/**
 * SkillPath AI — Main Application Entrypoint
 * Initializes theme, dynamic components, scroll/counter animations, and global event wiring.
 */

/* Theme Management (Light-first default with persistent Dark Mode) */
function initTheme() {
    const savedTheme = localStorage.getItem(CONFIG.STORAGE_KEYS.THEME) || 'light';
    applyTheme(savedTheme);
}

function toggleTheme() {
    const isDark = document.documentElement.classList.contains('dark');
    const newTheme = isDark ? 'light' : 'dark';
    applyTheme(newTheme);
    localStorage.setItem(CONFIG.STORAGE_KEYS.THEME, newTheme);
    showToast(`Switched to ${newTheme === 'light' ? 'Light' : 'Dark'} mode.`, 'info');
}

function applyTheme(theme) {
    const html = document.documentElement;
    const icon = document.getElementById('themeToggleIcon');
    const label = document.getElementById('themeToggleLabel');

    if (theme === 'dark') {
        html.classList.remove('light');
        html.classList.add('dark');
        if (icon) icon.className = 'fa-solid fa-sun text-amber-400';
        if (label) label.textContent = 'Light';
    } else {
        html.classList.remove('dark');
        html.classList.add('light');
        if (icon) icon.className = 'fa-solid fa-moon text-[var(--sp-primary)]';
        if (label) label.textContent = 'Dark';
    }
}

/* Scroll Reveal Animations (Respects prefers-reduced-motion) */
function initScrollReveal() {
    const elements = document.querySelectorAll('.scroll-reveal');
    if (!elements.length) return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
        elements.forEach(el => el.classList.add('revealed'));
        return;
    }

    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const delay = parseInt(entry.target.dataset.revealDelay || '0', 10);
                setTimeout(() => entry.target.classList.add('revealed'), delay);
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.08, rootMargin: '0px 0px -36px 0px' });

    elements.forEach((el, idx) => {
        if (!el.dataset.revealDelay && el.parentElement?.classList.contains('grid')) {
            el.dataset.revealDelay = String((idx % 4) * 80);
        }
        observer.observe(el);
    });
}

/* Stat Count-Up Animation on Viewport Entry */
function initStatCounters() {
    const counters = document.querySelectorAll('[data-count]');
    if (!counters.length) return;

    const setImmediate = () => {
        counters.forEach(el => {
            const val = parseInt(el.dataset.count, 10);
            el.textContent = val.toLocaleString('en-US') + (el.dataset.suffix || '');
        });
    };

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
        setImmediate();
        return;
    }

    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            const el = entry.target;
            const target = parseInt(el.dataset.count, 10);
            const suffix = el.dataset.suffix || '';
            const duration = 700;
            const start = performance.now();

            const step = (now) => {
                const progress = Math.min((now - start) / duration, 1);
                const eased = 1 - Math.pow(1 - progress, 3);
                el.textContent = Math.round(target * eased).toLocaleString('en-US') + suffix;
                if (progress < 1) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
            observer.unobserve(el);
        });
    }, { threshold: 0.4 });

    counters.forEach(el => observer.observe(el));
}

/* Hero Circular Progress Ring Entrance Animation */
function initProgressRings() {
    const heroRing = document.getElementById('heroProgressCircle');
    if (!heroRing) return;
    const pct = parseFloat(heroRing.dataset.percent || '72');
    animateSingleProgressRing(heroRing, 0);
    setTimeout(() => animateSingleProgressRing(heroRing, pct), 280);
}

/* Input Listeners for Live Gap Matrix Synchronization */
function bindPlannerInputListeners() {
    const targetRoleInput = document.getElementById('targetRole');
    if (targetRoleInput) {
        targetRoleInput.addEventListener('input', () => {
            const role = targetRoleInput.value.trim();
            if (role && extractedResumeSkills.length > 0) {
                const existingEl = document.getElementById('existingSkills');
                const missingEl = document.getElementById('missingSkills');
                const existingNames = extractedResumeSkills.map(s => typeof s === 'string' ? s : s.name).filter(Boolean);
                if (existingEl) existingEl.value = existingNames.join(', ');
                const gaps = computeSkillGapsForRole(role, extractedResumeSkills);
                if (missingEl) missingEl.value = gaps.join(', ');
                if (typeof syncManualChipsFromInputs === 'function') syncManualChipsFromInputs();
                renderMissingGapsBadges(gaps);
            }
            renderGapAnalysisPanel();
        });
    }

    ['existingSkills', 'missingSkills'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('input', () => {
                if (typeof syncManualChipsFromInputs === 'function') syncManualChipsFromInputs();
                renderGapAnalysisPanel();
            });
            el.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && el.value.trim()) {
                    e.preventDefault();
                    if (!el.value.trim().endsWith(',')) {
                        el.value = el.value.trim() + ', ';
                    }
                    if (typeof syncManualChipsFromInputs === 'function') syncManualChipsFromInputs();
                    renderGapAnalysisPanel();
                }
            });
        }
    });
}

/* Global Exports for Inline Event Handlers */
function registerGlobalHandlers() {
    Object.assign(window, {
        toggleTheme,
        applyTheme,
        initTheme,
        toggleMobileMenu,
        toggleNavPopover,
        focusPlannerSearch,
        scrollToSection,
        scrollToPlanner,
        selectPlannerTab,
        saveStudyNotes,
        switchInputTab,
        applyRolePreset,
        selectRolePreset,
        selectTargetRole,
        handleFormSubmit,
        handleDragOver,
        handleDragLeave,
        handleFileDrop,
        handleResumeFileUpload,
        removeUploadedFile,
        toggleExtractedTextPreview,
        analyzeResumeWithAI,
        addExtractedResumeSkill,
        removeExtractedResumeSkill,
        renderLearningPathsSection,
        selectLearningPath,
        scrollLearningPaths,
        addExploredSkillToPlanner,
        startProjectTrack,
        filterResourcesByCategory,
        toggleHideKnown,
        addSkillWeekToPlan,
        selectWeekResource,
        toggleResourceCompleted,
        retryWeekResources,
        retryWeekQuiz,
        retryLastRoadmapGeneration,
        removeManualSkillChip,
        syncManualChipsFromInputs,
        canonicalizeSkillsOnBackend,
        prepareWeekQuizIfNeeded,
        streamResourcesForPlan,
        submitMiniProjectProof,
        submitProjectForAudit,
        toggleAuditDetails,
        openResubmitProjectForm,
        openReportIssueModal,
        toggleReportIssueModal,
        submitReviewIssueReport,
        recordUserAnswer,
        handleQuizSubmit,
        regenerateWeekAdaptive,
        toggleWeekExpand,
        toggleExpandAll,
        toggleObjectiveCompletion,
        saveCurrentPlanToLocal,
        exportPlanMarkdown,
        toggleHowToUseModal,
        toggleSavedPlansModal,
        loadSavedPlanById,
        deleteSavedPlanById
    });
}

document.addEventListener('DOMContentLoaded', async () => {
    registerGlobalHandlers();
    initTheme();
    initNavbarInteractions();

    // Render data-driven sections
    renderPlannerSidebar();
    renderRolePresets();
    renderLearningPathsSection();
    renderSkillExplorationSection();
    renderProjectsSection();
    renderResourcesGrid();

    // Initialize signed learner session and restore authoritative roadmap state
    try {
        await ensureLearnerSession(false);
    } catch (err) {
        console.warn('Backend session init deferred:', err);
    }
    updateSavedCountBadge();
    await loadActivePlanFromStorage();
    renderGapAnalysisPanel();
    updateLearningMotivationUI();

    // Wire forms & motion observers
    bindPlannerInputListeners();
    initProgressRings();
    initStatCounters();
    initScrollReveal();
});
