/**
 * Study Planner dashboard component:
 * - Planner Sidebar tabs (Study Planner, Roadmaps, Skill Library, Projects, Resources, Progress, My Notes)
 * - Manual vs Resume mode tabs & preset selection
 * - Form submission with multi-step animated progress UI & skeleton cards
 */

let loadingStepTimers = [];

function renderPlannerSidebar() {
    const container = document.getElementById('plannerSidebarNav');
    if (!container || typeof SIDEBAR_TABS === 'undefined') return;

    container.innerHTML = SIDEBAR_TABS.map(tab => {
        const isActive = tab.id === activeSidebarTab;
        return `
            <button
                type="button"
                data-tab="${tab.id}"
                onclick="selectPlannerTab('${tab.id}')"
                class="planner-sidebar-item ${isActive ? 'planner-sidebar-active' : ''} touch-target lg:w-full text-left">
                <i class="fa-solid ${tab.icon}"></i>
                <span>${escapeHtml(tab.label)}</span>
            </button>
        `;
    }).join('');
}

function selectPlannerTab(tabId) {
    activeSidebarTab = tabId;
    renderPlannerSidebar();

    const mainPlannerView = document.getElementById('plannerFormPanel');
    const dynamicWorkspace = document.getElementById('plannerDynamicPanel');
    if (!mainPlannerView || !dynamicWorkspace) return;

    if (tabId === 'planner') {
        mainPlannerView.classList.remove('hidden');
        dynamicWorkspace.classList.add('hidden');
        return;
    }

    mainPlannerView.classList.add('hidden');
    dynamicWorkspace.classList.remove('hidden');
    dynamicWorkspace.classList.remove('page-transition-in');
    void dynamicWorkspace.offsetWidth; // Restart subtle reveal animation
    dynamicWorkspace.classList.add('page-transition-in');

    renderPlannerDynamicTab(tabId, dynamicWorkspace);
}

function renderPlannerDynamicTab(tabId, container) {
    if (tabId === 'roadmaps') {
        const saved = typeof getSavedPlansList === 'function' ? getSavedPlansList() : [];
        container.innerHTML = `
            <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h3 class="text-xl font-bold text-[var(--sp-text-primary)]">Your Roadmaps</h3>
                        <p class="text-xs sm:text-sm text-[var(--sp-text-secondary)]">Resume an active roadmap or load a saved study plan.</p>
                    </div>
                    <button type="button" onclick="selectPlannerTab('planner')" class="sp-btn-primary px-4 py-2 text-xs font-semibold cursor-pointer">
                        <i class="fa-solid fa-plus mr-1"></i> New Study Plan
                    </button>
                </div>
                ${saved.length === 0 ? `
                    <div class="p-8 rounded-2xl border border-dashed border-[var(--sp-border-strong)] bg-[var(--sp-surface-muted)] text-center space-y-3">
                        <div class="w-12 h-12 rounded-2xl bg-[var(--sp-primary-light)] text-[var(--sp-primary)] mx-auto flex items-center justify-center text-xl">
                            <i class="fa-solid fa-route"></i>
                        </div>
                        <h4 class="text-sm font-bold text-[var(--sp-text-primary)]">No saved learning plans yet.</h4>
                        <p class="text-xs text-[var(--sp-text-secondary)] max-w-sm mx-auto">Create your first roadmap and continue learning anytime.</p>
                        <button type="button" onclick="selectPlannerTab('planner')" class="sp-btn-primary px-4 py-2 text-xs font-semibold cursor-pointer">Create Study Plan</button>
                    </div>
                ` : `
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                        ${saved.map(p => {
                            const passed = p.weeks ? p.weeks.filter(w => w.quizPassed).length : 0;
                            const total = p.weeks ? p.weeks.length : 0;
                            const pct = total > 0 ? Math.round((passed / total) * 100) : 0;
                            return `
                                <div class="p-4 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)] flex items-center justify-between gap-3">
                                    <div class="min-w-0">
                                        <h4 class="text-sm font-bold text-[var(--sp-text-primary)] truncate">${escapeHtml(p.targetRole)}</h4>
                                        <p class="text-xs text-[var(--sp-text-muted)] mt-0.5">${p.totalWeeks} Weeks • ${pct}% verified</p>
                                    </div>
                                    <button type="button" onclick="loadSavedPlanById('${p.id}'); scrollToSection('planOutputContainer');" class="px-3 py-1.5 rounded-lg bg-[var(--sp-primary)] text-white text-xs font-semibold cursor-pointer flex-shrink-0">
                                        Open
                                    </button>
                                </div>
                            `;
                        }).join('')}
                    </div>
                `}
            </div>
        `;
        return;
    }

    if (tabId === 'skills') {
        container.innerHTML = `
            <div class="space-y-4">
                <div>
                    <h3 class="text-xl font-bold text-[var(--sp-text-primary)]">Skill Library</h3>
                    <p class="text-xs sm:text-sm text-[var(--sp-text-secondary)]">Click any competency below to add it directly to your Study Planner.</p>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    ${SKILL_EXPLORATION_CATEGORIES.map(group => `
                        <div class="p-4 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)] space-y-2.5">
                            <h4 class="text-xs font-bold uppercase tracking-wider text-[var(--sp-primary)] flex items-center gap-1.5">
                                <i class="fa-solid ${group.icon}"></i> ${escapeHtml(group.category)}
                            </h4>
                            <div class="flex flex-wrap gap-1.5">
                                ${group.skills.map(sk => `
                                    <button type="button" onclick="addExploredSkillToPlanner('${escapeHtml(sk)}', '${escapeHtml(group.roleTarget)}')"
                                        class="px-2.5 py-1 rounded-lg bg-[var(--sp-surface)] border border-[var(--sp-border)] hover:border-[var(--sp-border-hover)] text-xs font-medium text-[var(--sp-text-primary)] cursor-pointer transition">
                                        + ${escapeHtml(sk)}
                                    </button>
                                `).join('')}
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
        return;
    }

    if (tabId === 'projects') {
        const activeProjects = currentPlan?.weeks || [];
        container.innerHTML = `
            <div class="space-y-4">
                <div>
                    <h3 class="text-xl font-bold text-[var(--sp-text-primary)]">Project Workspace</h3>
                    <p class="text-xs sm:text-sm text-[var(--sp-text-secondary)]">Hands-on mini-projects from your roadmap or starter builds.</p>
                </div>
                ${activeProjects.length > 0 ? `
                    <div class="space-y-2.5">
                        ${activeProjects.map(w => `
                            <div class="p-4 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div>
                                    <span class="text-[11px] font-bold text-[var(--sp-primary)]">Week ${w.weekNumber} • ${escapeHtml(w.title)}</span>
                                    <p class="text-xs text-[var(--sp-text-secondary)] mt-0.5">${escapeHtml(w.miniProject)}</p>
                                </div>
                                <span class="text-[11px] font-bold px-2.5 py-1 rounded-full self-start sm:self-center flex-shrink-0 ${w.miniProjectSubmitted ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'}">
                                    ${w.miniProjectSubmitted ? 'Verified' : 'Pending'}
                                </span>
                            </div>
                        `).join('')}
                    </div>
                ` : `
                    <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                        ${SAMPLE_PROJECTS.map(p => `
                            <div class="p-4 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)] space-y-2">
                                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${p.badgeColor}">${escapeHtml(p.difficulty)}</span>
                                <h4 class="text-sm font-bold text-[var(--sp-text-primary)]">${escapeHtml(p.title)}</h4>
                                <p class="text-xs text-[var(--sp-text-secondary)]">${escapeHtml(p.duration)}</p>
                                <button type="button" onclick="startProjectTrack('${escapeHtml(p.roleTarget)}', '${escapeHtml(p.skills.join(', '))}', '${escapeHtml(p.title)}')" class="text-xs font-bold text-[var(--sp-primary)] cursor-pointer">Load in Planner →</button>
                            </div>
                        `).join('')}
                    </div>
                `}
            </div>
        `;
        return;
    }

    if (tabId === 'resources') {
        container.innerHTML = `
            <div class="space-y-4">
                <div class="flex items-center justify-between">
                    <div>
                        <h3 class="text-xl font-bold text-[var(--sp-text-primary)]">Curated Resources</h3>
                        <p class="text-xs sm:text-sm text-[var(--sp-text-secondary)]">High-signal videos, documentation, and interactive courses.</p>
                    </div>
                    <button type="button" onclick="scrollToSection('resourcesSection')" class="text-xs font-semibold text-[var(--sp-primary)] hover:underline cursor-pointer">View All ↓</button>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    ${CURATED_RESOURCES.slice(0, 4).map(r => `
                        <a href="https://www.google.com/search?q=${encodeURIComponent(r.topicQuery)}" target="_blank" rel="noopener noreferrer"
                           class="p-4 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)] hover:border-[var(--sp-border-hover)] flex items-center justify-between gap-3 transition">
                            <div>
                                <span class="text-[10px] font-bold uppercase text-[var(--sp-primary)]">${escapeHtml(r.type)}</span>
                                <h4 class="text-sm font-bold text-[var(--sp-text-primary)]">${escapeHtml(r.title)}</h4>
                                <p class="text-xs text-[var(--sp-text-muted)]">${escapeHtml(r.provider)} • ${escapeHtml(r.duration)}</p>
                            </div>
                            <i class="fa-solid fa-arrow-up-right-from-square text-xs text-[var(--sp-text-muted)]"></i>
                        </a>
                    `).join('')}
                </div>
            </div>
        `;
        return;
    }

    if (tabId === 'progress') {
        const totalWeeks = currentPlan?.weeks?.length || 0;
        const passed = currentPlan?.weeks?.filter(w => w.quizPassed).length || 0;
        const pct = totalWeeks > 0 ? Math.round((passed / totalWeeks) * 100) : 0;
        const streakData = ActivityTracker.getStreakData();

        container.innerHTML = `
            <div class="space-y-4">
                <h3 class="text-xl font-bold text-[var(--sp-text-primary)]">Learning Progress</h3>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div class="p-4 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)]">
                        <p class="text-xs text-[var(--sp-text-muted)] font-medium">Current Streak</p>
                        <p class="text-2xl font-extrabold text-[var(--sp-primary)] mt-1">${streakData.streakDays || 0} Days</p>
                    </div>
                    <div class="p-4 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)]">
                        <p class="text-xs text-[var(--sp-text-muted)] font-medium">Active Roadmap</p>
                        <p class="text-2xl font-extrabold text-[var(--sp-text-primary)] mt-1">${pct}%</p>
                    </div>
                    <div class="p-4 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)]">
                        <p class="text-xs text-[var(--sp-text-muted)] font-medium">Quizzes Verified</p>
                        <p class="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">${passed} / ${totalWeeks}</p>
                    </div>
                </div>
                ${totalWeeks === 0 ? `
                    <p class="text-xs text-[var(--sp-text-secondary)]">Generate a study roadmap to begin tracking quiz-verified milestones.</p>
                ` : ''}
            </div>
        `;
        return;
    }

    if (tabId === 'notes') {
        const savedNotes = Storage.get(CONFIG.STORAGE_KEYS.NOTES, '');
        container.innerHTML = `
            <div class="space-y-3">
                <div class="flex items-center justify-between">
                    <div>
                        <h3 class="text-xl font-bold text-[var(--sp-text-primary)]">My Study Notes</h3>
                        <p class="text-xs sm:text-sm text-[var(--sp-text-secondary)]">Personal scratchpad saved automatically in your browser.</p>
                    </div>
                    <button type="button" onclick="saveStudyNotes(true)" class="sp-btn-primary px-4 py-2 text-xs font-semibold cursor-pointer">
                        <i class="fa-solid fa-floppy-disk mr-1"></i> Save Notes
                    </button>
                </div>
                <textarea id="studyNotesTextarea" rows="7" oninput="saveStudyNotes(false)"
                    placeholder="Jot down key concepts, interview takeaways, or questions while studying..."
                    class="sp-input w-full p-4 text-sm leading-relaxed">${escapeHtml(savedNotes)}</textarea>
            </div>
        `;
    }
}

function saveStudyNotes(showFeedback = false) {
    const textarea = document.getElementById('studyNotesTextarea');
    if (!textarea) return;
    Storage.set(CONFIG.STORAGE_KEYS.NOTES, textarea.value);
    if (showFeedback) showToast('Study notes saved locally!', 'success');
}

function renderRolePresets() {
    const container = document.getElementById('rolePresetsContainer');
    if (!container || typeof ROLE_PRESETS === 'undefined') return;

    container.innerHTML = `
        <span class="text-xs font-semibold text-[var(--sp-text-muted)] mr-1">Quick Presets:</span>
        ${ROLE_PRESETS.map(p => `
            <button
                type="button"
                onclick="applyRolePreset('${escapeHtml(p.role)}', '${escapeHtml(p.existing)}', '${escapeHtml(p.missing)}')"
                class="preset-btn px-3 py-1.5 text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
                <span>${p.icon}</span>
                <span>${escapeHtml(p.label)}</span>
            </button>
        `).join('')}
    `;
}

function switchInputTab(tab) {
    activeInputTab = tab;
    const manualBtn = document.getElementById('tabManualBtn');
    const resumeBtn = document.getElementById('tabResumeBtn');
    const panel = document.getElementById('resumeInputPanel');
    if (!manualBtn || !resumeBtn || !panel) return;

    if (tab === 'resume') {
        resumeBtn.className = 'px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-2 bg-[var(--sp-primary)] text-white shadow-sm cursor-pointer';
        manualBtn.className = 'px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center gap-2 bg-[var(--sp-surface-muted)] text-[var(--sp-text-secondary)] hover:text-[var(--sp-text-primary)] border border-[var(--sp-border)] cursor-pointer';
        panel.classList.remove('hidden');
    } else {
        manualBtn.className = 'px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-2 bg-[var(--sp-primary)] text-white shadow-sm cursor-pointer';
        resumeBtn.className = 'px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center gap-2 bg-[var(--sp-surface-muted)] text-[var(--sp-text-secondary)] hover:text-[var(--sp-text-primary)] border border-[var(--sp-border)] cursor-pointer';
        panel.classList.add('hidden');
    }
}

function applyRolePreset(role, fallbackExisting, fallbackMissing) {
    const targetInput = document.getElementById('targetRole');
    const existingInput = document.getElementById('existingSkills');
    const missingInput = document.getElementById('missingSkills');
    if (!targetInput) return;

    targetInput.value = role;
    const roleConfig = findRoleInCatalog(role);
    const isResumeMode = activeInputTab === 'resume' && extractedResumeSkills && extractedResumeSkills.length > 0;

    if (isResumeMode) {
        const resumeNames = extractedResumeSkills.map(s => typeof s === 'string' ? s : s.name).filter(Boolean);
        if (existingInput) existingInput.value = resumeNames.join(', ');
        let gaps = computeSkillGapsForRole(role, extractedResumeSkills);
        if (!gaps.length && roleConfig) {
            gaps = roleConfig.requiredSkills.slice(-3);
        }
        if (missingInput) missingInput.value = gaps.join(', ');
        syncManualChipsFromInputs();
        renderMissingGapsBadges(gaps);
        showToast(`Matched ${role} with your resume skills!`, 'info');
    } else {
        const existingVal = fallbackExisting !== undefined && fallbackExisting !== null && fallbackExisting !== ''
            ? fallbackExisting
            : (roleConfig ? roleConfig.defaultExisting : '');
        let missingVal = '';
        if (fallbackMissing) {
            missingVal = Array.isArray(fallbackMissing) ? fallbackMissing.join(', ') : fallbackMissing;
        } else if (roleConfig) {
            const parsedKnown = typeof parseSkillList === 'function'
                ? parseSkillList(existingVal).map(s => s.name)
                : String(existingVal || '').split(',').map(s => s.trim()).filter(Boolean);
            const computedGaps = computeSkillGapsForRole(role, parsedKnown);
            missingVal = (computedGaps.length ? computedGaps : roleConfig.requiredSkills).join(', ');
        }

        if (existingInput) existingInput.value = existingVal;
        if (missingInput) missingInput.value = missingVal;
        syncManualChipsFromInputs();

        const missingArr = typeof parseSkillList === 'function'
            ? parseSkillList(missingVal).map(s => s.name)
            : (missingVal ? missingVal.split(',').map(s => s.trim()).filter(Boolean) : []);
        renderMissingGapsBadges(missingArr);
        showToast(`Loaded ${role} preset.`, 'info');
    }

    if (currentPlan && currentPlan.targetRole && currentPlan.targetRole.toLowerCase() !== role.toLowerCase()) {
        currentPlan = null;
        document.getElementById('planOutputContainer')?.classList.add('hidden');
        document.getElementById('exportPlanBtn')?.classList.add('hidden');
    }

    if (typeof renderGapAnalysisPanel === 'function') renderGapAnalysisPanel();
}

function selectRolePreset(role, fallbackExisting, fallbackMissing) {
    applyRolePreset(role, fallbackExisting, fallbackMissing);
}

function selectTargetRole(roleName, explicitMissing = null, fallbackExisting = null) {
    applyRolePreset(roleName, fallbackExisting, explicitMissing);
}

function renderLoadingStageProgress(steps, activeIdx) {
    const stepsContainer = document.getElementById('loadingSteps');
    if (!stepsContainer || !Array.isArray(steps)) return;

    stepsContainer.innerHTML = steps.map((step, idx) => {
        const isDone = idx < activeIdx;
        const isActive = idx === activeIdx;
        const stateClass = isDone ? 'loading-step-done' : (isActive ? 'loading-step-active' : 'opacity-50');
        const iconHtml = isDone
            ? '<i class="fa-solid fa-circle-check text-emerald-500"></i>'
            : `<i class="fa-solid ${step.icon} ${isActive ? 'animate-pulse' : ''}"></i>`;
        return `
            <div class="loading-step ${stateClass} text-xs sm:text-sm" data-loading-stage="${escapeHtml(step.id || String(idx))}">
                <span class="loading-step-icon w-7 h-7 rounded-lg bg-white dark:bg-[#181426] flex items-center justify-center flex-shrink-0 shadow-sm">
                    ${iconHtml}
                </span>
                <span>${escapeHtml(step.text)}</span>
            </div>
        `;
    }).join('');
}

function startLoadingAnimation(steps = LOADING_STEPS, activeIdx = 0) {
    loadingStepTimers.forEach(t => clearTimeout(t));
    loadingStepTimers = [];
    renderLoadingStageProgress(steps, activeIdx);
}

function stopLoadingAnimation() {
    loadingStepTimers.forEach(t => clearTimeout(t));
    loadingStepTimers = [];
    const stepsContainer = document.getElementById('loadingSteps');
    if (stepsContainer) stepsContainer.innerHTML = '';
}

function syncManualChipsFromInputs() {
    _renderManualChipsForField('existingSkills', 'existingSkillsChips', 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30');
    _renderManualChipsForField('missingSkills', 'missingSkillsChips', 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30');
}

function _renderManualChipsForField(inputId, chipsId, colorClasses) {
    const inputEl = document.getElementById(inputId);
    const chipsEl = document.getElementById(chipsId);
    if (!inputEl || !chipsEl || typeof parseSkillList !== 'function') return;

    const skills = parseSkillList(inputEl.value || '');
    chipsEl.innerHTML = skills.map((s, idx) => `
        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${colorClasses}">
            <span>${escapeHtml(s.name)}</span>
            <button type="button" onclick="removeManualSkillChip('${inputId}', ${idx})" class="hover:text-rose-600 cursor-pointer" aria-label="Remove ${escapeHtml(s.name)}">
                <i class="fa-solid fa-xmark text-[9px]"></i>
            </button>
        </span>
    `).join('');
}

function removeManualSkillChip(inputId, chipIdx) {
    const inputEl = document.getElementById(inputId);
    if (!inputEl || typeof parseSkillList !== 'function') return;
    const skills = parseSkillList(inputEl.value || '');
    if (chipIdx < 0 || chipIdx >= skills.length) return;
    skills.splice(chipIdx, 1);
    inputEl.value = skills.map(s => s.name).join(', ');
    syncManualChipsFromInputs();
    if (typeof renderGapAnalysisPanel === 'function') renderGapAnalysisPanel();
}

let _activePlanSubmitPromise = null;
let _lastFailedRoadmapPayload = null;

function retryLastRoadmapGeneration() {
    if (!_lastFailedRoadmapPayload) return;
    const form = document.querySelector('#plannerFormPanel form');
    if (form) {
        handleFormSubmit({ preventDefault: () => {}, target: form });
    }
}

async function handleFormSubmit(event) {
    event.preventDefault();
    if (_activePlanSubmitPromise) {
        return _activePlanSubmitPromise;
    }

    const targetRoleInput = document.getElementById('targetRole');
    const targetRole = targetRoleInput?.value.trim() || '';
    const existingEl = document.getElementById('existingSkills');
    const missingEl = document.getElementById('missingSkills');
    const existingRaw = existingEl?.value.trim() || '';
    const missingRaw = missingEl?.value.trim() || '';
    const weeksCount = parseInt(document.getElementById('planDuration')?.value || '6', 10);
    const hoursPerDay = parseFloat(document.getElementById('dailyStudyHours')?.value || '2') || 2;

    if (!targetRole) {
        if (targetRoleInput) targetRoleInput.focus();
        showToast('Please enter a Target Job Role first.', 'error');
        return;
    }

    const submitBtn = event?.target?.querySelector('button[type="submit"]') || null;
    if (submitBtn) submitBtn.disabled = true;

    let existingStructured = typeof parseSkillList === 'function' ? parseSkillList(existingRaw) : [];
    const missingStructured = typeof parseSkillList === 'function' ? parseSkillList(missingRaw) : [];
    const targetKeySet = new Set(missingStructured.map(m => m.normalizedKey));
    const needsSkillCanonicalization = typeof canonicalizeSkillsOnBackend === 'function'
        && existingStructured.some(s => /\s/.test(s.normalizedKey || '') && !targetKeySet.has(s.normalizedKey));

    document.getElementById('planErrorContainer')?.classList.add('hidden');
    document.getElementById('planOutputContainer')?.classList.add('hidden');
    const loadingEl = document.getElementById('loadingContainer');
    const statusTextEl = document.getElementById('loadingStatusText');

    const loadingStepsForRun = [
        { id: 'connect', text: 'Connecting to server...', icon: 'fa-plug-circle-bolt' },
        ...(needsSkillCanonicalization
            ? [{ id: 'canonicalize', text: 'Analyzing your current skills...', icon: 'fa-magnifying-glass' }]
            : []),
        { id: 'generate', text: 'Generating roadmap...', icon: 'fa-road' },
        { id: 'register', text: 'Saving your study plan...', icon: 'fa-floppy-disk' }
    ];
    const setStage = (stageId, statusMessage) => {
        const idx = Math.max(0, loadingStepsForRun.findIndex(s => s.id === stageId));
        renderLoadingStageProgress(loadingStepsForRun, idx);
        if (statusTextEl && statusMessage) {
            statusTextEl.innerText = statusMessage;
        }
    };

    if (loadingEl) {
        loadingEl.classList.remove('hidden');
        loadingEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    startLoadingAnimation(loadingStepsForRun, 0);

    _activePlanSubmitPromise = (async () => {
        let succeeded = false;
        try {
            // 1. Connect / wake backend server cleanly before counting AI generation time
            const warmAlready = typeof isBackendWarmRecently === 'function' && isBackendWarmRecently();
            setStage(
                'connect',
                warmAlready
                    ? 'Connecting to server...'
                    : 'Connecting to server (waking backend if idle)...'
            );
            if (typeof ensureBackendReady === 'function') {
                await ensureBackendReady(65000);
            } else if (typeof ensureLearnerSession === 'function') {
                await ensureLearnerSession(false);
            }

            // 2. Canonicalize only space-packed/ambiguous multi-word entries when present
            let canonicalAliasMap = {};
            if (needsSkillCanonicalization) {
                setStage('canonicalize', 'Checking and normalizing skill entries...');
                const canonRes = await canonicalizeSkillsOnBackend(
                    existingStructured,
                    missingStructured,
                    targetRole,
                    { timeoutMs: 22000 }
                );
                if (Array.isArray(canonRes?.skills) && canonRes.skills.length > 0) {
                    existingStructured = typeof parseSkillList === 'function' ? parseSkillList(canonRes.skills) : canonRes.skills;
                    canonicalAliasMap = canonRes.aliasGroups || {};
                    if (existingEl) {
                        existingEl.value = existingStructured.map(s => s.name || s).join(', ');
                        syncManualChipsFromInputs();
                    }
                }
            }

            // 3. Generate AI roadmap skeleton (real AbortController timeout inside callGeminiApi)
            setStage('generate', `Generating ${hoursPerDay}h/day ${weeksCount}-week roadmap for ${targetRole}...`);
            const generated = await fetchStudyPlanFromGemini(
                targetRole,
                existingStructured,
                missingStructured,
                weeksCount,
                canonicalAliasMap,
                { timeoutMs: CONFIG.TIMEOUT_MS, hoursPerDay }
            );

            // 4. Register plan on backend SQLite (unlocking Week 1, building initial rubrics)
            setStage('register', 'Saving roadmap and unlocking Week 1...');
            try {
                currentPlan = await registerPlanOnBackend(generated, { timeoutMs: 25000 });
            } catch (regErr) {
                console.warn('Backend plan registration failed:', regErr);
                if (regErr?.status === 422 || regErr?.status === 400 || regErr?.status === 401 || regErr?.status === 403 || regErr?.status === 429) {
                    if (regErr.status === 422) {
                        regErr.retryable = true;
                    }
                    throw regErr;
                }
                currentPlan = generated;
            }
            _lastFailedRoadmapPayload = null;
            succeeded = true;
            ActivityTracker.recordActivity();
            showToast(`Your ${weeksCount}-week ${targetRole} roadmap is ready! Loading Week 1 resources...`, 'success');
        } catch (error) {
            console.error('Roadmap generation failed:', error);
            _lastFailedRoadmapPayload = { targetRole, existingRaw, missingRaw, weeksCount, hoursPerDay };
            const errBox = document.getElementById('planErrorContainer');
            const errMsg = document.getElementById('planErrorMessage');
            const retryBtn = document.getElementById('planRetryBtn');
            const canRetry = error?.retryable !== false;
            if (errMsg) {
                errMsg.textContent = error?.message || 'AI roadmap generation failed. Click Retry to try again.';
            }
            if (retryBtn) {
                retryBtn.classList.toggle('hidden', !canRetry);
            }
            if (!canRetry) {
                _lastFailedRoadmapPayload = null;
            }
            if (errBox) {
                errBox.classList.remove('hidden');
                errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            showToast(error?.message || 'Could not generate roadmap. Please retry.', 'error');
        } finally {
            stopLoadingAnimation();
            if (loadingEl) loadingEl.classList.add('hidden');
            if (submitBtn) submitBtn.disabled = false;
            _activePlanSubmitPromise = null;

            if (succeeded && currentPlan) {
                saveActivePlanToStorage();
                if (typeof renderStudyPlan === 'function') renderStudyPlan(currentPlan);
                document.getElementById('planOutputContainer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

                if (typeof streamResourcesForPlan === 'function') {
                    streamResourcesForPlan(currentPlan, {
                        unlockedOnly: true,
                        onWeekUpdate: () => {
                            if (typeof renderWeekCards === 'function') renderWeekCards();
                        }
                    });
                }
            }
        }
    })();

    return _activePlanSubmitPromise;
}
