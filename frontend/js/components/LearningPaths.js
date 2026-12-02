/**
 * Renders the "Explore Popular Learning Paths" horizontal card carousel
 * from catalog data and connects path selection directly to the Study Planner.
 */

function renderLearningPathsSection() {
    const container = document.getElementById('learningPathsScroll');
    if (!container || typeof LEARNING_PATHS === 'undefined') return;

    container.innerHTML = LEARNING_PATHS.map((path, index) => `
        <article
            onclick="selectLearningPath('${escapeHtml(path.roleName)}', '${escapeHtml(path.existing)}', '${escapeHtml(path.missing)}', '${escapeHtml(path.title)}')"
            onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}"
            tabindex="0"
            role="button"
            aria-label="Explore ${escapeHtml(path.title)} learning path"
            class="sp-card sp-card-hover ${path.accentClass} w-[250px] sm:w-[260px] p-5 cursor-pointer flex items-start gap-3.5 group select-none"
            style="transition-delay: ${Math.min(index * 40, 200)}ms">
            <div class="w-11 h-11 rounded-xl ${path.iconBg} ${path.iconColor} flex items-center justify-center text-lg flex-shrink-0 card-icon-shift">
                <i class="fa-solid ${path.icon}"></i>
            </div>
            <div class="min-w-0 flex-1">
                <h3 class="text-[15px] font-bold text-[var(--sp-text-primary)] group-hover:text-[var(--sp-primary)] transition-colors truncate">
                    ${escapeHtml(path.title)}
                </h3>
                <p class="text-xs text-[var(--sp-text-secondary)] mt-0.5 truncate">
                    ${escapeHtml(path.subtitle)}
                </p>
                <p class="text-[11px] font-medium text-[var(--sp-text-muted)] mt-2 flex items-center gap-1.5">
                    <span>${escapeHtml(path.duration)}</span>
                    <span aria-hidden="true">•</span>
                    <span>${path.projects} Projects</span>
                </p>
            </div>
        </article>
    `).join('');
}

function selectLearningPath(roleName, existingSkills, missingSkills, displayLabel) {
    if (typeof selectPlannerTab === 'function') selectPlannerTab('planner');
    if (typeof switchInputTab === 'function') switchInputTab('manual');
    if (typeof applyRolePreset === 'function') {
        applyRolePreset(roleName, existingSkills, missingSkills);
    }
    scrollToPlanner();
    showToast(`Selected "${displayLabel}" path — customize or generate your roadmap!`, 'info');
}

function scrollLearningPaths(direction) {
    const container = document.getElementById('learningPathsScroll');
    if (!container) return;
    const step = Math.min(container.clientWidth * 0.75, 560);
    container.scrollBy({ left: direction * step, behavior: 'smooth' });
}
