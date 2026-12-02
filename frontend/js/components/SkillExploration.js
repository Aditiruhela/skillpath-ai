/**
 * Renders Skill Exploration cards, "Learn by Building" project cards,
 * filterable Curated Resources, and real local Learning Progress / Motivation stats.
 */

function renderSkillExplorationSection() {
    const container = document.getElementById('skillExplorationGrid');
    if (!container || typeof SKILL_EXPLORATION_CATEGORIES === 'undefined') return;

    container.innerHTML = SKILL_EXPLORATION_CATEGORIES.map(group => `
        <div class="sp-card sp-card-hover p-5 flex flex-col justify-between gap-4">
            <div>
                <div class="flex items-center gap-3 mb-3">
                    <div class="w-10 h-10 rounded-xl ${group.accent} flex items-center justify-center text-base card-icon-shift">
                        <i class="fa-solid ${group.icon}"></i>
                    </div>
                    <div>
                        <h3 class="text-base font-bold text-[var(--sp-text-primary)]">${escapeHtml(group.category)}</h3>
                        <p class="text-[11px] text-[var(--sp-text-muted)] font-medium">Click a skill to add to your plan</p>
                    </div>
                </div>
                <div class="flex flex-wrap gap-2">
                    ${group.skills.map(skill => `
                        <button
                            type="button"
                            onclick="addExploredSkillToPlanner('${escapeHtml(skill)}', '${escapeHtml(group.roleTarget)}')"
                            class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--sp-surface-muted)] hover:bg-[var(--sp-primary-light)] text-[var(--sp-text-secondary)] hover:text-[var(--sp-primary)] border border-[var(--sp-border)] hover:border-[var(--sp-border-hover)] transition cursor-pointer flex items-center gap-1">
                            <i class="fa-solid fa-plus text-[9px] opacity-70"></i>
                            <span>${escapeHtml(skill)}</span>
                        </button>
                    `).join('')}
                </div>
            </div>
            <button
                type="button"
                onclick="selectLearningPath('${escapeHtml(group.roleTarget)}', '', '${escapeHtml(group.skills.slice(0, 5).join(', '))}', '${escapeHtml(group.category)}')"
                class="text-xs font-semibold text-[var(--sp-primary)] hover:underline flex items-center gap-1.5 self-start cursor-pointer pt-1">
                <span>Build ${escapeHtml(group.category)} Roadmap</span>
                <i class="fa-solid fa-arrow-right text-[10px]"></i>
            </button>
        </div>
    `).join('');
}

function addExploredSkillToPlanner(skill, suggestedRole) {
    if (typeof selectPlannerTab === 'function') selectPlannerTab('planner');
    if (typeof switchInputTab === 'function') switchInputTab('manual');

    const roleInput = document.getElementById('targetRole');
    const missingInput = document.getElementById('missingSkills');

    if (roleInput && !roleInput.value.trim() && suggestedRole) {
        roleInput.value = suggestedRole;
    }

    if (missingInput) {
        const current = typeof parseSkillList === 'function' ? parseSkillList(missingInput.value || '') : [];
        if (typeof skillsMatch !== 'function' || !skillsMatch(skill, current)) {
            current.push(typeof toStructuredSkill === 'function' ? toStructuredSkill(skill) : { id: skill.toLowerCase(), name: skill });
            missingInput.value = current.map(s => s.name || s).join(', ');
            if (typeof syncManualChipsFromInputs === 'function') syncManualChipsFromInputs();
        }
    }

    if (typeof renderGapAnalysisPanel === 'function') renderGapAnalysisPanel();
    scrollToPlanner();
    showToast(`Added "${skill}" to Skills To Learn.`, 'info');
}

function renderProjectsSection() {
    const container = document.getElementById('projectsGrid');
    if (!container || typeof SAMPLE_PROJECTS === 'undefined') return;

    container.innerHTML = SAMPLE_PROJECTS.map(proj => `
        <article class="sp-card sp-card-hover overflow-hidden flex flex-col justify-between">
            <div>
                <div class="h-1.5 w-full bg-gradient-to-r ${proj.accentTop}"></div>
                <div class="p-6 space-y-4">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-[11px] font-bold px-2.5 py-1 rounded-full border ${proj.badgeColor}">
                            ${escapeHtml(proj.difficulty)}
                        </span>
                        <span class="text-xs font-medium text-[var(--sp-text-muted)] flex items-center gap-1.5">
                            <i class="fa-regular fa-clock text-[var(--sp-primary)]"></i>
                            ${escapeHtml(proj.duration)}
                        </span>
                    </div>
                    <div>
                        <h3 class="text-lg font-bold text-[var(--sp-text-primary)] mb-1.5">${escapeHtml(proj.title)}</h3>
                        <p class="text-xs sm:text-sm text-[var(--sp-text-secondary)] leading-relaxed">${escapeHtml(proj.description)}</p>
                    </div>
                    <div class="flex flex-wrap gap-1.5">
                        ${proj.skills.map(skill => `
                            <span class="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[var(--sp-surface-muted)] text-[var(--sp-text-secondary)] border border-[var(--sp-border)]">
                                ${escapeHtml(skill)}
                            </span>
                        `).join('')}
                    </div>
                </div>
            </div>
            <div class="px-6 pb-6 pt-2 flex items-center justify-between border-t border-[var(--sp-border)] mt-2">
                <span class="text-xs font-medium text-[var(--sp-text-muted)]">Hands-on Lab</span>
                <button
                    type="button"
                    onclick="startProjectTrack('${escapeHtml(proj.roleTarget)}', '${escapeHtml(proj.skills.join(', '))}', '${escapeHtml(proj.title)}')"
                    class="text-xs font-bold text-[var(--sp-primary)] hover:text-[var(--sp-primary-hover)] flex items-center gap-1.5 cursor-pointer group">
                    <span>Start Project</span>
                    <i class="fa-solid fa-arrow-right transition-transform group-hover:translate-x-1"></i>
                </button>
            </div>
        </article>
    `).join('');
}

function startProjectTrack(roleTarget, skillsCsv, projectTitle) {
    if (typeof selectPlannerTab === 'function') selectPlannerTab('planner');
    if (typeof switchInputTab === 'function') switchInputTab('manual');
    const roleInput = document.getElementById('targetRole');
    const missingInput = document.getElementById('missingSkills');

    if (roleInput) roleInput.value = roleTarget;
    if (missingInput) missingInput.value = skillsCsv;
    if (typeof syncManualChipsFromInputs === 'function') syncManualChipsFromInputs();
    if (typeof renderGapAnalysisPanel === 'function') renderGapAnalysisPanel();

    scrollToPlanner();
    showToast(`Loaded skills for "${projectTitle}" — generate a roadmap to build it!`, 'info');
}

function filterResourcesByCategory(category) {
    activeResourceCategory = category;

    document.querySelectorAll('.resource-filter-tab').forEach(btn => {
        const isActive = btn.dataset.category === category;
        btn.className = isActive
            ? 'resource-filter-tab px-3.5 py-2 rounded-xl text-xs font-semibold bg-[var(--sp-primary)] text-white shadow-sm transition cursor-pointer flex items-center gap-1.5'
            : 'resource-filter-tab px-3.5 py-2 rounded-xl text-xs font-semibold bg-[var(--sp-surface)] text-[var(--sp-text-secondary)] hover:bg-[var(--sp-surface-hover)] border border-[var(--sp-border)] transition cursor-pointer flex items-center gap-1.5';
    });

    renderResourcesGrid();
}

function renderResourcesGrid() {
    const container = document.getElementById('resourcesGrid');
    if (!container || typeof CURATED_RESOURCES === 'undefined') return;

    const filtered = activeResourceCategory === 'All'
        ? CURATED_RESOURCES
        : CURATED_RESOURCES.filter(r => r.type === activeResourceCategory);

    container.innerHTML = filtered.map(res => {
        const url = `https://www.google.com/search?q=${encodeURIComponent(res.topicQuery)}`;
        return `
            <article class="sp-card sp-card-hover p-5 flex flex-col justify-between gap-4">
                <div class="space-y-3">
                    <div class="flex items-center justify-between gap-2">
                        <span class="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg ${res.iconColor}">
                            <i class="fa-solid ${res.icon}"></i>
                            ${escapeHtml(res.type)}
                        </span>
                        <span class="text-[11px] font-medium text-[var(--sp-text-muted)]">${escapeHtml(res.duration)}</span>
                    </div>
                    <div>
                        <h3 class="text-sm sm:text-base font-bold text-[var(--sp-text-primary)] leading-snug">${escapeHtml(res.title)}</h3>
                        <p class="text-xs text-[var(--sp-text-secondary)] mt-1">${escapeHtml(res.provider)} • ${escapeHtml(res.difficulty)}</p>
                    </div>
                </div>
                <a
                    href="${url}"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center justify-between px-3.5 py-2 rounded-xl bg-[var(--sp-surface-muted)] hover:bg-[var(--sp-primary-light)] text-xs font-semibold text-[var(--sp-text-primary)] hover:text-[var(--sp-primary)] border border-[var(--sp-border)] transition">
                    <span>Open Resource</span>
                    <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                </a>
            </article>
        `;
    }).join('');
}

/**
 * Syncs streak, weekly sessions, hero progress card, and achievements section
 * with genuine localStorage & currentPlan progress (no fabricated user metrics).
 */
function updateLearningMotivationUI() {
    const streakData = ActivityTracker.getStreakData();
    const streakDays = streakData.streakDays || 0;
    const weeklySessions = Math.min(streakData.weeklySessions || 0, 5);

    const navStreakText = document.getElementById('navStreakText');
    if (navStreakText) {
        navStreakText.textContent = streakDays > 0 ? `${streakDays}-Day Streak` : 'Start Streak';
    }

    const profileStreakValue = document.getElementById('profileStreakValue');
    if (profileStreakValue) {
        profileStreakValue.textContent = `${streakDays} Day${streakDays === 1 ? '' : 's'}`;
    }

    const weeklyGoalText = document.getElementById('weeklyGoalProgressText');
    const weeklyGoalBar = document.getElementById('weeklyGoalBar');
    if (weeklyGoalText) {
        weeklyGoalText.textContent = `${weeklySessions} / 5 learning sessions completed`;
    }
    if (weeklyGoalBar) {
        weeklyGoalBar.style.width = `${Math.round((weeklySessions / 5) * 100)}%`;
    }

    // Real roadmap completion metrics
    const savedPlans = typeof getSavedPlansList === 'function' ? getSavedPlansList() : [];
    let passedQuizzes = 0;
    let totalWeeks = 0;
    let projectsDone = 0;
    let resourcesDone = 0;

    if (currentPlan && Array.isArray(currentPlan.weeks)) {
        totalWeeks = currentPlan.weeks.length;
        passedQuizzes = currentPlan.weeks.filter(w => w.quizPassed).length;
        projectsDone = currentPlan.weeks.filter(w => w.miniProjectSubmitted).length;
        resourcesDone = currentPlan.weeks.filter(w => w.resourceCompleted).length;
    }

    const achievementStreak = document.getElementById('achievementStreakCount');
    const achievementProjects = document.getElementById('achievementProjectsCount');
    const achievementSkills = document.getElementById('achievementSkillsCount');
    const achievementPlans = document.getElementById('achievementPlansCount');

    if (achievementStreak) achievementStreak.textContent = `${streakDays} Days`;
    if (achievementProjects) achievementProjects.textContent = String(projectsDone);
    if (achievementSkills) achievementSkills.textContent = String(passedQuizzes);
    if (achievementPlans) achievementPlans.textContent = String(savedPlans.length);

    // Sync Hero Floating "My Learning Path" Card if user has an active plan
    const heroRing = document.getElementById('heroProgressCircle');
    const heroPercentLabel = document.getElementById('heroProgressPercent');
    const heroSubtitle = document.getElementById('heroPathSubtitle');
    const heroStepsContainer = document.getElementById('heroPathSteps');

    if (currentPlan && totalWeeks > 0) {
        const pct = Math.round((passedQuizzes / totalWeeks) * 100);
        if (heroPercentLabel) heroPercentLabel.textContent = `${pct}%`;
        if (heroRing) {
            heroRing.dataset.percent = String(pct);
            animateSingleProgressRing(heroRing, pct);
        }
        if (heroSubtitle) heroSubtitle.textContent = currentPlan.targetRole;
        if (heroStepsContainer) {
            const step1Done = resourcesDone > 0;
            const step2Done = projectsDone > 0;
            const step3Done = passedQuizzes > 0;
            const step4Done = passedQuizzes === totalWeeks;
            heroStepsContainer.innerHTML = renderHeroChecklistMarkup([
                { label: 'Learn Basics', done: step1Done },
                { label: 'Build Projects', done: step2Done },
                { label: 'Practice & Revise', done: step3Done },
                { label: 'Get Job Ready', done: step4Done }
            ]);
        }
    }
}

function renderHeroChecklistMarkup(items) {
    return items.map(item => `
        <li class="flex items-center gap-2.5 text-xs sm:text-[13px] ${item.done ? 'font-semibold text-[var(--sp-text-primary)]' : 'text-[var(--sp-text-muted)]'}">
            ${item.done
                ? '<span class="w-4 h-4 rounded-full bg-emerald-500 text-white flex items-center justify-center text-[9px] check-pop"><i class="fa-solid fa-check"></i></span>'
                : '<span class="w-4 h-4 rounded-full border-2 border-[var(--sp-border-strong)]"></span>'
            }
            <span>${escapeHtml(item.label)}</span>
        </li>
    `).join('');
}

function animateSingleProgressRing(circle, percent) {
    if (!circle || !circle.r) return;
    const radius = circle.r.baseVal.value;
    const circumference = 2 * Math.PI * radius;
    circle.style.strokeDasharray = String(circumference);
    const offset = circumference - (Math.max(0, Math.min(100, percent)) / 100) * circumference;
    circle.style.strokeDashoffset = String(offset);
}
