/**
 * Modal management for Saved Study Plans, How to Use guide,
 * and Help / Report Review Issue modal.
 */

let activeReportContext = null;

function updateSavedCountBadge(cachedList = null) {
    const list = cachedList || getSavedPlansList();
    const badge = document.getElementById('savedCountBadge');
    if (badge) badge.innerText = String(list.length);
}

function toggleHowToUseModal(show) {
    const modal = document.getElementById('howToUseModal');
    if (!modal) return;
    if (show) modal.classList.remove('hidden');
    else modal.classList.add('hidden');
}

function toggleSavedPlansModal(show) {
    const modal = document.getElementById('savedPlansModal');
    if (!modal) return;
    if (show) {
        modal.classList.remove('hidden');
        renderSavedPlansListUI();
    } else {
        modal.classList.add('hidden');
    }
}

function renderSavedPlansListUI() {
    const listContainer = document.getElementById('savedPlansList');
    if (!listContainer) return;
    const plans = getSavedPlansList();

    if (plans.length === 0) {
        listContainer.innerHTML = `
            <div class="py-10 px-4 text-center space-y-3">
                <div class="w-14 h-14 rounded-2xl bg-[var(--sp-primary-light)] text-[var(--sp-primary)] mx-auto flex items-center justify-center text-2xl">
                    <i class="fa-regular fa-bookmark"></i>
                </div>
                <div class="space-y-1">
                    <h4 class="text-sm font-bold text-[var(--sp-text-primary)]">No saved learning plans yet.</h4>
                    <p class="text-xs text-[var(--sp-text-secondary)] max-w-xs mx-auto">Create your first roadmap and continue learning anytime.</p>
                </div>
                <button type="button" onclick="toggleSavedPlansModal(false); scrollToPlanner();"
                    class="sp-btn-primary px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                    <i class="fa-solid fa-plus text-[10px]"></i> Create Study Plan
                </button>
            </div>
        `;
        return;
    }

    listContainer.innerHTML = plans.map((p) => {
        const passedCount = p.weeks ? p.weeks.filter(w => w.quizPassed).length : 0;
        const total = p.weeks ? p.weeks.length : 0;
        const pct = p.progress && typeof p.progress.percent === 'number'
            ? p.progress.percent
            : (total > 0 ? Math.round((passedCount / total) * 100) : 0);

        return `
            <div class="bg-[var(--sp-surface-muted)] border border-[var(--sp-border)] p-4 rounded-xl flex items-center justify-between gap-3">
                <div class="min-w-0">
                    <h4 class="text-sm font-bold text-[var(--sp-text-primary)] truncate">${escapeHtml(p.targetRole)}</h4>
                    <p class="text-[11px] text-[var(--sp-text-muted)] font-medium">${p.totalWeeks} Weeks • ${pct}% verified • ${escapeHtml(p.createdAt || '')}</p>
                </div>
                <div class="flex items-center gap-2 flex-shrink-0">
                    <button type="button" onclick="loadSavedPlanById('${p.id}')" class="px-3.5 py-1.5 rounded-lg bg-[var(--sp-primary)] hover:bg-[var(--sp-primary-hover)] text-white text-xs font-semibold transition cursor-pointer">Load</button>
                    <button type="button" onclick="deleteSavedPlanById('${p.id}')" class="p-2 rounded-lg text-[var(--sp-text-muted)] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition cursor-pointer" aria-label="Delete saved plan">
                        <i class="fa-solid fa-trash text-xs"></i>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

async function loadSavedPlanById(id) {
    const found = getSavedPlansList().find(p => p.id === id);
    if (!found) return;

    const synced = await hydratePlanFromServer(found);
    currentPlan = synced || found;
    if (typeof setHideKnownPreference === 'function' && typeof currentPlan.hideKnown === 'boolean') {
        setHideKnownPreference(currentPlan.hideKnown);
    }
    saveActivePlanToStorage();
    renderStudyPlan(currentPlan);
    if (typeof resumeActiveAuditPollers === 'function') resumeActiveAuditPollers();
    if (typeof streamResourcesForPlan === 'function') {
        const needsResources = (currentPlan.weeks || []).some(w => !Array.isArray(w.resources) || w.resources.length === 0);
        if (needsResources) {
            streamResourcesForPlan(currentPlan, {
                onWeekUpdate: () => {
                    if (typeof renderWeekCards === 'function') renderWeekCards();
                }
            });
        }
    }
    toggleSavedPlansModal(false);
    showToast(`Loaded study plan for ${currentPlan.targetRole}.`, 'info');
}

function deleteSavedPlanById(id) {
    const plans = getSavedPlansList().filter(p => p.id !== id);
    Storage.set(CONFIG.STORAGE_KEYS.SAVED_PLANS, plans);
    updateSavedCountBadge(plans);
    renderSavedPlansListUI();
    if (typeof updateLearningMotivationUI === 'function') updateLearningMotivationUI();
    showToast('Saved plan deleted.', 'info');
}

/* ==========================================================================
   Help / Report Review Issue Modal
   ========================================================================== */

function toggleReportIssueModal(show) {
    const modal = document.getElementById('reportIssueModal');
    if (!modal) return;
    if (show) modal.classList.remove('hidden');
    else modal.classList.add('hidden');
}

async function openReportIssueModal(weekIdx) {
    const week = currentPlan?.weeks?.[weekIdx];
    const sub = week?.latestSubmission;
    if (!week || !sub) {
        showToast('Submit a GitHub repository for review before reporting an audit issue.', 'error');
        return;
    }

    activeReportContext = {
        planId: currentPlan.id,
        weekNumber: week.weekNumber,
        submissionId: sub.submissionId,
        projectTitle: week.title,
        repoUrl: sub.repoUrl,
        auditStatus: sub.status
    };

    const projEl = document.getElementById('reportProjectName');
    const repoEl = document.getElementById('reportRepoUrl');
    const auditEl = document.getElementById('reportLatestAudit');
    const textEl = document.getElementById('reportIssueTextarea');
    const errEl = document.getElementById('reportIssueError');
    const historyEl = document.getElementById('reportPreviousTickets');

    if (projEl) projEl.textContent = `Week ${week.weekNumber}: ${week.title}`;
    if (repoEl) {
        repoEl.textContent = sub.repoUrl;
        repoEl.href = sub.repoUrl;
    }
    if (auditEl) {
        auditEl.textContent = `${sub.status}${typeof sub.score === 'number' ? ` (${sub.score}%)` : ''} — ${sub.feedback || ''}`;
    }
    if (textEl) textEl.value = '';
    if (errEl) errEl.classList.add('hidden');

    if (historyEl) {
        historyEl.innerHTML = '';
        try {
            const res = await fetchReviewIssueReportsApi(currentPlan.id);
            const matching = (res.reports || []).filter(r => r.weekNumber === week.weekNumber);
            if (matching.length > 0) {
                historyEl.innerHTML = `
                    <p class="text-[11px] font-bold uppercase tracking-wider text-[var(--sp-text-muted)]">Submitted Reports (${matching.length})</p>
                    <div class="space-y-1.5 max-h-28 overflow-y-auto pr-1">
                        ${matching.map(r => `
                            <div class="p-2.5 rounded-lg bg-[var(--sp-surface-muted)] border border-[var(--sp-border)] text-[11px] flex items-center justify-between gap-2">
                                <span class="text-[var(--sp-text-secondary)] truncate">${escapeHtml(r.explanation)}</span>
                                <span class="px-2 py-0.5 rounded-full bg-[var(--sp-primary-light)] text-[var(--sp-primary)] font-bold text-[10px] flex-shrink-0">${escapeHtml(r.status)}</span>
                            </div>
                        `).join('')}
                    </div>
                `;
            }
        } catch {
            // Non-fatal if list fails to load
        }
    }

    toggleReportIssueModal(true);
    setTimeout(() => textEl?.focus(), 60);
}

async function submitReviewIssueReport(event) {
    event.preventDefault();
    if (!activeReportContext) return;

    const textEl = document.getElementById('reportIssueTextarea');
    const errEl = document.getElementById('reportIssueError');
    const btnEl = document.getElementById('submitReportBtn');
    const explanation = textEl ? textEl.value.trim() : '';

    if (explanation.length < 10) {
        if (errEl) {
            errEl.textContent = 'Please provide at least 10 characters explaining why your project meets the requirements.';
            errEl.classList.remove('hidden');
        }
        return;
    }
    if (errEl) errEl.classList.add('hidden');
    if (btnEl) {
        btnEl.disabled = true;
        btnEl.innerHTML = '<i class="fa-solid fa-spinner animate-spin"></i> Submitting...';
    }

    try {
        const res = await submitReviewIssueReportApi({
            planId: activeReportContext.planId,
            weekNumber: activeReportContext.weekNumber,
            submissionId: activeReportContext.submissionId,
            explanation
        });
        toggleReportIssueModal(false);
        showToast(`Review issue reported (${res.report.reportId}) — status: ${res.report.status}.`, 'success');
    } catch (err) {
        if (errEl) {
            errEl.textContent = err.message || 'Could not submit review issue report. Please retry.';
            errEl.classList.remove('hidden');
        }
        showToast(err.message || 'Report submission failed.', 'error');
    } finally {
        if (btnEl) {
            btnEl.disabled = false;
            btnEl.innerHTML = 'Submit Report';
        }
    }
}
