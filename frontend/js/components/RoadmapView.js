/**
 * Renders the generated Study Roadmap, progressive 3-step Week Cards,
 * Automated GitHub Project Audit workflow (Pending / Auditing / Accepted /
 * Changes Required / Audit Failed), 10-question Checkpoint Quiz + Adaptive Retry,
 * and Live Skill Gap Matrix.
 */

function validateGitHubUrlClient(rawUrl) {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) {
        return { valid: false, message: 'Please enter your public GitHub repository URL.' };
    }
    if (/\s/.test(trimmed)) {
        return { valid: false, message: 'GitHub repository URL cannot contain spaces.' };
    }
    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        return { valid: false, message: 'Enter a valid URL starting with https://github.com/username/repository.' };
    }
    if (!['https:', 'http:'].includes(parsed.protocol)) {
        return { valid: false, message: 'Only https://github.com repository URLs are supported.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
        return { valid: false, message: 'Only GitHub repositories (https://github.com/owner/repo) are supported.' };
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
        return { valid: false, message: 'URL must include both owner and repository name (https://github.com/owner/repo).' };
    }
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === '.' || repo === '..') {
        return { valid: false, message: 'Invalid GitHub owner or repository name.' };
    }
    return { valid: true, canonicalUrl: `https://github.com/${owner}/${repo}` };
}

function formatAuditTimestamp(isoString) {
    if (!isoString) return '';
    try {
        const d = new Date(isoString);
        return d.toLocaleString('en-US', {
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit'
        });
    } catch {
        return isoString;
    }
}

function renderStudyPlan(plan) {
    if (!plan) return;

    const roleTitle = document.getElementById('planRoleTitle');
    const summaryText = document.getElementById('planSummaryText');
    if (roleTitle) roleTitle.innerText = plan.targetRole;
    if (summaryText) summaryText.innerText = plan.summary;

    const trackBadge = document.getElementById('planTrackBadge');
    if (trackBadge) {
        trackBadge.innerText = plan.planTrack || 'Personalized Skill-Gap Track';
        trackBadge.classList.remove('hidden');
    }

    const scopeBanner = document.getElementById('planScopeBanner');
    const budgetBadge = document.getElementById('planBudgetBadge');
    const outcomeText = document.getElementById('planOutcomeText');
    const deferredText = document.getElementById('planDeferredText');
    const outcome = String(plan.scopePlan?.achievableOutcome || '').trim();
    const deferred = Array.isArray(plan.scopePlan?.deferredTopics)
        ? plan.scopePlan.deferredTopics.filter(Boolean)
        : [];
    const weeksLen = plan.weeks?.length || plan.totalWeeks || 0;
    const totalHours = plan.totalBudgetHours ?? plan.scopePlan?.totalBudgetHours;
    const hrsPerDay = plan.hoursPerDay ?? plan.scopePlan?.hoursPerDay;

    if (scopeBanner) {
        if (outcome || (hrsPerDay && totalHours)) {
            if (budgetBadge) {
                if (hrsPerDay && totalHours) {
                    budgetBadge.innerText = `${weeksLen} Weeks · ${hrsPerDay} hrs/day · ~${totalHours}h budget`;
                    budgetBadge.classList.remove('hidden');
                } else {
                    budgetBadge.classList.add('hidden');
                }
            }
            if (outcomeText) {
                outcomeText.innerText = outcome || plan.summary || '';
            }
            if (deferredText) {
                if (deferred.length > 0) {
                    deferredText.innerText = `Deferred beyond this ${weeksLen}-week scope: ${deferred.join(', ')}`;
                    deferredText.classList.remove('hidden');
                } else {
                    deferredText.classList.add('hidden');
                }
            }
            scopeBanner.classList.remove('hidden');
        } else {
            scopeBanner.classList.add('hidden');
        }
    }

    document.getElementById('planOutputContainer')?.classList.remove('hidden');
    const exportBtn = document.getElementById('exportPlanBtn');
    if (exportBtn) {
        exportBtn.classList.remove('hidden');
        exportBtn.classList.add('inline-flex');
    }

    renderWeekCards();
    renderGapAnalysisPanel();
    updateProgressMetrics();
    if (typeof updateLearningMotivationUI === 'function') updateLearningMotivationUI();
}

let _hideKnownToggleSeq = 0;

function getEffectiveHideKnownState() {
    if (currentPlan && typeof currentPlan.hideKnown === 'boolean') {
        return currentPlan.hideKnown;
    }
    return typeof getHideKnownPreference === 'function' ? getHideKnownPreference() : false;
}

function renderGapAnalysisPanel() {
    const panel = document.getElementById('sideGapAnalysisPanel');
    if (!panel) return;

    const targetRoleInput = document.getElementById('targetRole')?.value.trim() || '';
    const isPlanRoleMatching = Boolean(
        currentPlan &&
        currentPlan.targetRole &&
        (!targetRoleInput || currentPlan.targetRole.toLowerCase() === targetRoleInput.toLowerCase())
    );

    let existingRaw = [];
    let missingRaw = [];
    let weeks = [];

    if (isPlanRoleMatching) {
        existingRaw = currentPlan.existingSkills || [];
        missingRaw = currentPlan.missingSkills || [];
        weeks = currentPlan.weeks || [];
    } else {
        if (extractedResumeSkills && extractedResumeSkills.length > 0) {
            existingRaw = extractedResumeSkills;
        } else {
            existingRaw = document.getElementById('existingSkills')?.value || '';
        }
        missingRaw = document.getElementById('missingSkills')?.value || '';
        if (!String(missingRaw || '').trim() && targetRoleInput && typeof computeSkillGapsForRole === 'function') {
            missingRaw = computeSkillGapsForRole(targetRoleInput, typeof parseSkillList === 'function' ? parseSkillList(existingRaw).map(s => s.label) : []);
        }
    }

    const isHideKnownChecked = getEffectiveHideKnownState();
    const aliasMap = currentPlan?.canonicalAliasMap || null;
    const matrix = typeof analyzeSkillMatrix === 'function'
        ? analyzeSkillMatrix({ existingRaw, missingRaw, weeks, hideKnown: isHideKnownChecked, canonicalAliasMap: aliasMap })
        : {
            hideKnown: isHideKnownChecked,
            coveredSkills: [],
            visibleCoveredSkills: [],
            hiddenKnownCount: 0,
            missingSkills: [],
            coveredTotalCount: 0,
            visibleCoveredCount: 0,
            missingCount: 0
        };

    const visibleGlanceWeeks = isHideKnownChecked
        ? weeks.filter(w => !isWeekCovered(w))
        : weeks;

    const html = `
        <div class="flex items-center justify-between border-b border-[var(--sp-border)] pb-3">
            <h3 class="text-sm font-bold text-[var(--sp-text-primary)] flex items-center gap-2">
                <i class="fa-solid fa-chart-pie text-[var(--sp-primary)]"></i> Skill Gap Analysis
            </h3>
            <span class="text-[10px] px-2.5 py-0.5 rounded-full bg-[var(--sp-primary-light)] text-[var(--sp-primary)] font-bold uppercase tracking-wide">Live Matrix</span>
        </div>

        <label for="hideKnownSkillsCheckbox" class="flex items-center gap-2.5 p-3 rounded-xl bg-[var(--sp-surface-muted)] border border-[var(--sp-border)] cursor-pointer select-none">
            <input id="hideKnownSkillsCheckbox" type="checkbox" ${isHideKnownChecked ? 'checked' : ''} onchange="toggleHideKnown(this.checked)" class="w-4 h-4 rounded border-slate-300 text-violet-600 focus:ring-violet-500">
            <span class="text-xs font-semibold text-[var(--sp-text-primary)]">Hide skills I already know</span>
        </label>

        ${!isHideKnownChecked ? `
        <div id="coveredSkillsSection" class="space-y-2">
            <h4 class="text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                <i class="fa-solid fa-circle-check"></i> Covered Skills (<span id="coveredSkillsCount">${matrix.visibleCoveredSkills.length}</span>)
            </h4>
            <div id="coveredSkillsList" class="flex flex-wrap gap-1.5">
                ${matrix.visibleCoveredSkills.length > 0 ? matrix.visibleCoveredSkills.map(s => `
                    <span data-skill-id="${escapeHtml(s.id)}" class="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 flex items-center gap-1 font-medium">
                        <i class="fa-solid fa-check text-[9px]"></i> ${escapeHtml(s.label)}
                    </span>
                `).join('') : '<span class="text-xs text-[var(--sp-text-muted)] italic">None specified</span>'}
            </div>
        </div>
        ` : `
        <div id="hiddenCoveredBanner" class="p-3 rounded-xl bg-[var(--sp-surface-muted)] border border-dashed border-[var(--sp-border-strong)] flex items-center justify-between gap-2 text-xs text-[var(--sp-text-secondary)]">
            <span class="flex items-center gap-1.5 font-medium">
                <i class="fa-solid fa-eye-slash text-[var(--sp-primary)]"></i>
                ${matrix.hiddenKnownCount > 0 ? `${matrix.hiddenKnownCount} covered ${matrix.hiddenKnownCount === 1 ? 'skill' : 'skills'} hidden` : 'Known skills filter active'}
            </span>
            <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--sp-surface)] border border-[var(--sp-border)] text-[var(--sp-text-muted)]">Filtered</span>
        </div>
        `}

        <div id="requiredSkillGapsSection" class="space-y-2">
            <h4 class="text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                <i class="fa-solid fa-triangle-exclamation"></i> Required Skill Gaps (<span id="missingSkillsCount">${matrix.missingSkills.length}</span>)
            </h4>
            <div id="requiredSkillGapsList" class="space-y-2">
                ${matrix.missingSkills.length > 0 ? matrix.missingSkills.map(s => {
                    const matchingWeek = weeks.find(w =>
                        typeof isSkillInPlanWeeks === 'function'
                            ? isSkillInPlanWeeks(s, [w], aliasMap)
                            : (w.focusSkills || []).some(fs => String(fs?.name || fs).toLowerCase() === s.name.toLowerCase())
                    );
                    const inPlan = !!matchingWeek;
                    const encodedSkill = encodeURIComponent(s.name);

                    return `
                        <div data-gap-skill-id="${escapeHtml(s.id)}" class="p-2.5 rounded-xl bg-[var(--sp-surface-muted)] border border-[var(--sp-border)] flex items-center justify-between gap-2">
                            <div class="min-w-0 flex-1">
                                <p class="text-xs font-bold text-[var(--sp-text-primary)] truncate">${escapeHtml(s.name)}</p>
                                <span class="text-[10px] text-[var(--sp-text-muted)] font-medium">${inPlan ? 'Mapped to Week ' + matchingWeek.weekNumber : (weeks.length > 0 ? 'Skill gap detected' : 'Target competency')}</span>
                            </div>
                            ${inPlan ? `
                                <span class="text-[10px] px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 flex-shrink-0 font-semibold">
                                    <i class="fa-solid fa-check mr-1"></i>In Plan
                                </span>
                            ` : weeks.length > 0 ? `
                                <button type="button" onclick="addSkillWeekToPlan(decodeURIComponent('${encodedSkill}'))" class="px-2.5 py-1 rounded-lg bg-[var(--sp-primary)] hover:bg-[var(--sp-primary-hover)] text-white text-[11px] font-bold transition flex items-center gap-1 flex-shrink-0 cursor-pointer">
                                    <i class="fa-solid fa-plus text-[9px]"></i> Add
                                </button>
                            ` : `
                                <span class="text-[10px] px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 flex-shrink-0 font-medium">
                                    Required
                                </span>
                            `}
                        </div>
                    `;
                }).join('') : '<p class="text-xs text-[var(--sp-text-muted)] italic">No missing skills detected</p>'}
            </div>
        </div>

        ${weeks.length > 0 ? `
        <div class="space-y-2 border-t border-[var(--sp-border)] pt-3">
            <h4 class="text-xs font-bold text-[var(--sp-primary)] uppercase tracking-wider flex items-center gap-1.5">
                <i class="fa-solid fa-list-ul"></i> Plan At A Glance
            </h4>
            <div class="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                ${visibleGlanceWeeks.length > 0 ? visibleGlanceWeeks.map((w) => {
                    const st = w.projectStatus || 'NOT_SUBMITTED';
                    let statusTag = '<span class="text-[10px] text-[var(--sp-text-muted)] italic flex items-center gap-1 flex-shrink-0"><i class="fa-solid fa-lock"></i> Locked</span>';
                    if (w.quizPassed) {
                        statusTag = '<span class="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1 flex-shrink-0"><i class="fa-solid fa-circle-check"></i> Mastered</span>';
                    } else if (w.unlocked) {
                        if (w.projectVerified) {
                            statusTag = '<span class="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1 flex-shrink-0"><i class="fa-solid fa-check-double"></i> Verified</span>';
                        } else if (st === 'PENDING' || st === 'AUDITING') {
                            statusTag = '<span class="text-[10px] text-[var(--sp-primary)] font-bold flex items-center gap-1 flex-shrink-0"><i class="fa-solid fa-spinner animate-spin"></i> Auditing</span>';
                        } else if (st === 'CHANGES_REQUIRED') {
                            statusTag = '<span class="text-[10px] text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1 flex-shrink-0"><i class="fa-solid fa-triangle-exclamation"></i> Changes Req.</span>';
                        } else {
                            statusTag = '<span class="text-[10px] text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1 flex-shrink-0"><i class="fa-solid fa-hourglass-half"></i> In Progress</span>';
                        }
                    }
                    return `
                        <div class="p-2.5 rounded-xl bg-[var(--sp-surface-muted)] border border-[var(--sp-border)] flex items-center justify-between text-xs gap-2">
                            <span class="font-medium text-[var(--sp-text-primary)] truncate">W${w.weekNumber}: ${escapeHtml(w.title)}</span>
                            ${statusTag}
                        </div>
                    `;
                }).join('') : '<p class="text-[11px] text-[var(--sp-text-muted)] italic p-2">All weeks match known skills and are hidden.</p>'}
            </div>
        </div>
        ` : ''}
    `;

    panel.innerHTML = html;
}

function isWeekCovered(week) {
    if (!currentPlan || !week) return false;
    if (typeof isWeekCoveredBySkills === 'function') {
        return isWeekCoveredBySkills(week, currentPlan.existingSkills || [], currentPlan.canonicalAliasMap || null);
    }
    const known = (currentPlan.existingSkills || [])
        .map(s => String(typeof s === 'string' ? s : s?.name || '').toLowerCase().trim())
        .filter(Boolean);
    return (week.focusSkills || []).some(fs => known.includes(String(typeof fs === 'string' ? fs : fs?.name || '').toLowerCase().trim()));
}

async function toggleHideKnown(checked) {
    const nextState = Boolean(checked);
    const seq = ++_hideKnownToggleSeq;

    if (typeof setHideKnownPreference === 'function') {
        setHideKnownPreference(nextState);
    }

    if (!currentPlan) {
        renderGapAnalysisPanel();
        return;
    }

    currentPlan.hideKnown = nextState;
    saveActivePlanToStorage();
    renderWeekCards();
    renderGapAnalysisPanel();

    try {
        const updated = await syncHideKnownOnBackend(currentPlan.id, nextState);
        // Ignore stale server responses if learner toggled again while request was in flight
        if (seq === _hideKnownToggleSeq && currentPlan && currentPlan.id === updated.id) {
            currentPlan = mergeAuthoritativeServerPlan(updated, { ...currentPlan, hideKnown: nextState });
            currentPlan.hideKnown = nextState;
            saveActivePlanToStorage();
            renderWeekCards();
            renderGapAnalysisPanel();
        }
    } catch (err) {
        console.warn('Hide known sync failed:', err);
    }
}

async function addSkillWeekToPlan(skillName) {
    if (!currentPlan || !currentPlan.weeks) return;

    try {
        const updated = await addSkillWeekOnBackend(currentPlan.id, skillName, null);
        currentPlan = mergeAuthoritativeServerPlan(updated, currentPlan);
        const lastWeek = currentPlan.weeks[currentPlan.weeks.length - 1];
        if (lastWeek && lastWeek.unlocked) lastWeek.expanded = true;

        saveActivePlanToStorage();
        renderWeekCards();
        renderGapAnalysisPanel();
        updateProgressMetrics();
        showToast(`Added Week ${currentPlan.weeks.length} (${skillName}) — loading resources...`, 'success');

        if (lastWeek && typeof streamResourcesForPlan === 'function') {
            streamResourcesForPlan(currentPlan, {
                onWeekUpdate: () => renderWeekCards()
            });
        }
    } catch (err) {
        showToast(err.message || 'Could not add skill week right now.', 'error');
    }
}

function renderAuditStatusSection(week, weekIdx) {
    const isResourceDone = !!week.resourceCompleted;
    const status = week.projectStatus || (week.projectVerified ? 'ACCEPTED' : 'NOT_SUBMITTED');
    const sub = week.latestSubmission || null;
    const history = week.submissionHistory || [];
    const rubric = week.rubricSummary || {};
    const detailsOpen = expandedAuditDetails.has(week.weekNumber);
    const showResubmitInput = resubmitFormOpenWeeks.has(week.weekNumber);
    const isLockedByPending = status === 'PENDING' || status === 'AUDITING';
    const isSubmitting = pendingAuditSubmitLocks.has(week.weekNumber);

    const rubricBadges = [
        ...(rubric.requiredTechnologies || []),
        ...(rubric.requiredFeatures || [])
    ].slice(0, 5);

    const renderAuditDetailsMarkup = () => {
        if (!sub || !Array.isArray(sub.checks) || sub.checks.length === 0) return '';
        return `
            <div id="auditDetails_${weekIdx}" class="${detailsOpen ? 'block' : 'hidden'} mt-3 p-4 rounded-xl bg-[var(--sp-surface)] border border-[var(--sp-border)] space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sp-border)] pb-2.5">
                    <div>
                        <h5 class="text-xs font-bold uppercase tracking-wider text-[var(--sp-text-primary)]">Project Audit Report</h5>
                        <p class="text-[11px] text-[var(--sp-text-muted)]">
                            Overall Result: <strong class="text-[var(--sp-text-primary)]">${status === 'ACCEPTED' ? 'Project Verified' : status === 'CHANGES_REQUIRED' ? 'Changes Required' : 'Audit Incomplete'}</strong>
                            ${typeof sub.score === 'number' ? ` • Score: ${sub.score}%` : ''}
                            ${sub.commitSha ? ` • Commit: <code class="px-1 py-0.5 rounded bg-[var(--sp-surface-muted)]">${escapeHtml(sub.commitSha.slice(0, 7))}</code>` : ''}
                        </p>
                    </div>
                    <span class="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-[var(--sp-surface-muted)] border border-[var(--sp-border)] text-[var(--sp-text-muted)]">
                        Attempt #${sub.attemptNumber || 1}${sub.confidence ? ` • ${escapeHtml(sub.confidence)}` : ''}
                    </span>
                </div>

                <div class="space-y-2">
                    <h6 class="text-[11px] font-bold uppercase tracking-wider text-[var(--sp-text-muted)]">Requirements</h6>
                    <div class="space-y-2">
                        ${sub.checks.map(chk => {
                            const pass = chk.status === 'PASS';
                            return `
                                <div class="p-3 rounded-xl border ${pass ? 'border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/60 dark:bg-emerald-500/10' : 'border-rose-200 dark:border-rose-500/25 bg-rose-50/60 dark:bg-rose-500/10'} space-y-1">
                                    <div class="flex items-center justify-between gap-2">
                                        <span class="text-xs font-bold ${pass ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'} flex items-center gap-1.5">
                                            <i class="fa-solid ${pass ? 'fa-check' : 'fa-xmark'}"></i>
                                            ${escapeHtml(chk.name)}
                                        </span>
                                        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${pass ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300'}">
                                            ${pass ? 'PASS' : 'FAIL'}
                                        </span>
                                    </div>
                                    <p class="text-[11px] text-[var(--sp-text-secondary)] leading-relaxed">${escapeHtml(chk.evidence)}</p>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>

                ${!week.projectVerified && Array.isArray(sub.recommendedFixes) && sub.recommendedFixes.length > 0 ? `
                    <div class="space-y-1.5 border-t border-[var(--sp-border)] pt-3">
                        <h6 class="text-[11px] font-bold uppercase tracking-wider text-[var(--sp-text-primary)]">Recommended Fixes</h6>
                        <ol class="list-decimal list-inside space-y-1 text-xs text-[var(--sp-text-secondary)]">
                            ${sub.recommendedFixes.map(fix => `<li>${escapeHtml(fix)}</li>`).join('')}
                            <li>Push your updates to GitHub and click <strong>Fix &amp; Resubmit</strong>.</li>
                        </ol>
                    </div>
                ` : ''}

                ${history.length > 1 ? `
                    <div class="space-y-1.5 border-t border-[var(--sp-border)] pt-3">
                        <h6 class="text-[11px] font-bold uppercase tracking-wider text-[var(--sp-text-muted)]">Previous Audit Attempts (${history.length})</h6>
                        <div class="space-y-1">
                            ${history.map(item => `
                                <div class="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-[var(--sp-surface-muted)] text-[var(--sp-text-secondary)]">
                                    <span>Attempt #${item.attemptNumber} ${item.commitSha ? `(${escapeHtml(item.commitSha.slice(0, 7))})` : ''} • ${escapeHtml(formatAuditTimestamp(item.submittedAt))}</span>
                                    <span class="font-bold">${escapeHtml(item.status)}${typeof item.score === 'number' ? ` (${item.score}%)` : ''}</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                ` : ''}
            </div>
        `;
    };

    const showInputForm = status === 'NOT_SUBMITTED' || status === 'AUDIT_FAILED' || showResubmitInput;

    return `
        <div class="p-5 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)] space-y-3.5 transition ${!isResourceDone ? 'opacity-55 pointer-events-none' : ''}">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sp-border)] pb-2.5">
                <span class="text-xs font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider flex items-center gap-1.5">
                    <i class="fa-solid fa-laptop-code"></i> 2. GitHub Project Submission &amp; Verification
                </span>
                ${!isResourceDone
                    ? '<span class="text-xs text-[var(--sp-text-muted)] font-medium"><i class="fa-solid fa-lock text-[10px] mr-1"></i> Complete Step 1 First</span>'
                    : status === 'ACCEPTED'
                        ? '<span class="text-xs text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1"><i class="fa-solid fa-circle-check"></i> Project Verified ✓</span>'
                        : isLockedByPending
                            ? `<span class="text-xs text-[var(--sp-primary)] font-bold flex items-center gap-1.5"><i class="fa-solid fa-spinner animate-spin"></i> ${status === 'PENDING' ? 'Pending Review' : 'Auditing Repository...'}</span>`
                            : status === 'CHANGES_REQUIRED'
                                ? '<span class="text-xs text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1"><i class="fa-solid fa-triangle-exclamation"></i> Changes Required</span>'
                                : status === 'AUDIT_FAILED'
                                    ? '<span class="text-xs text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1"><i class="fa-solid fa-circle-exclamation"></i> Verification Incomplete</span>'
                                    : '<span class="text-xs text-amber-600 dark:text-amber-400 font-semibold">GitHub URL Required</span>'}
            </div>

            <div class="bg-[var(--sp-surface)] p-3.5 rounded-xl border border-[var(--sp-border)] space-y-2">
                <p class="text-xs text-[var(--sp-text-secondary)] leading-relaxed">
                    <strong class="text-[var(--sp-text-primary)] block mb-0.5 font-bold">Project Assignment:</strong>
                    ${escapeHtml(week.miniProject)}
                </p>
                ${rubricBadges.length > 0 ? `
                    <div class="flex flex-wrap items-center gap-1.5 pt-1">
                        <span class="text-[10px] font-bold uppercase text-[var(--sp-text-muted)] mr-1">Audit Criteria:</span>
                        ${rubricBadges.map(item => `
                            <span class="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[var(--sp-surface-muted)] border border-[var(--sp-border)] text-[var(--sp-text-secondary)]">${escapeHtml(item)}</span>
                        `).join('')}
                    </div>
                ` : ''}
            </div>

            ${sub ? `
                <div class="p-4 rounded-xl border ${
                    status === 'ACCEPTED' ? 'border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/60 dark:bg-emerald-500/10' :
                    isLockedByPending ? 'border-[var(--sp-border-hover)] bg-[var(--sp-primary-soft)]' :
                    status === 'AUDIT_FAILED' ? 'border-slate-300 dark:border-slate-600 bg-[var(--sp-surface)]' :
                    'border-amber-200 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10'
                } space-y-2.5">
                    <div class="flex flex-wrap items-start justify-between gap-2">
                        <div class="space-y-0.5 min-w-0">
                            <p class="text-xs font-bold text-[var(--sp-text-primary)] flex items-center gap-1.5">
                                ${status === 'ACCEPTED'
                                    ? '<i class="fa-solid fa-circle-check text-emerald-500"></i> Project Verified — Next Task Unlocked'
                                    : status === 'PENDING'
                                        ? '<span class="w-2 h-2 rounded-full bg-[var(--sp-primary)] animate-pulse inline-block"></span> Status: Pending Review'
                                        : status === 'AUDITING'
                                            ? '<i class="fa-solid fa-spinner animate-spin text-[var(--sp-primary)]"></i> Auditing Repository...'
                                            : status === 'AUDIT_FAILED'
                                                ? '<i class="fa-solid fa-rotate-right text-amber-500"></i> Verification could not be completed. Please retry.'
                                                : `<i class="fa-solid fa-triangle-exclamation text-amber-500"></i> Changes Required${sub.failedChecks?.length ? ` (${sub.failedChecks.length} check${sub.failedChecks.length === 1 ? '' : 's'} need attention)` : ''}`}
                            </p>
                            <p class="text-[11px] text-[var(--sp-text-secondary)] truncate">
                                Repository: <a href="${escapeHtml(sub.repoUrl)}" target="_blank" rel="noopener noreferrer" class="font-semibold text-[var(--sp-primary)] hover:underline">${escapeHtml(sub.repoUrl)}</a>
                                ${sub.submittedAt ? ` • Submitted ${escapeHtml(formatAuditTimestamp(sub.submittedAt))}` : ''}
                            </p>
                        </div>
                        ${typeof sub.score === 'number' && !isLockedByPending && status !== 'AUDIT_FAILED' ? `
                            <span class="text-[11px] font-extrabold px-2.5 py-1 rounded-full bg-[var(--sp-surface)] border border-[var(--sp-border)] text-[var(--sp-text-primary)]">
                                Score: ${sub.score}%
                            </span>
                        ` : ''}
                    </div>

                    <p class="text-xs text-[var(--sp-text-secondary)] leading-relaxed">${escapeHtml(sub.feedback || '')}</p>

                    ${status === 'CHANGES_REQUIRED' && Array.isArray(sub.checks) && sub.checks.length > 0 ? `
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                            ${sub.checks.slice(0, 6).map(chk => `
                                <div class="text-[11px] flex items-center gap-1.5 ${chk.status === 'PASS' ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300 font-semibold'}">
                                    <i class="fa-solid ${chk.status === 'PASS' ? 'fa-check' : 'fa-xmark'} w-3"></i>
                                    <span class="truncate">${escapeHtml(chk.name)}</span>
                                </div>
                            `).join('')}
                        </div>
                    ` : ''}

                    <div class="flex flex-wrap items-center gap-2 pt-1">
                        ${!isLockedByPending && status !== 'AUDIT_FAILED' ? `
                            <button type="button" onclick="toggleAuditDetails(${week.weekNumber})" class="sp-btn-secondary px-3 py-1.5 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer">
                                <i class="fa-solid fa-magnifying-glass-chart text-[var(--sp-primary)]"></i>
                                <span>${detailsOpen ? 'Hide Audit Details' : 'View Audit Details'}</span>
                            </button>
                        ` : ''}

                        ${!isLockedByPending ? `
                            <button type="button" onclick="openResubmitProjectForm(${week.weekNumber})" class="${status === 'ACCEPTED' ? 'sp-btn-secondary' : 'sp-btn-primary'} px-3 py-1.5 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer">
                                <i class="fa-solid fa-rotate"></i>
                                <span>${status === 'AUDIT_FAILED' ? 'Retry Audit' : 'Fix & Resubmit'}</span>
                            </button>
                        ` : ''}

                        ${!isLockedByPending && status !== 'ACCEPTED' ? `
                            <button type="button" onclick="openReportIssueModal(${weekIdx})" class="px-3 py-1.5 rounded-xl text-[11px] font-semibold text-[var(--sp-text-secondary)] hover:text-[var(--sp-primary)] hover:bg-[var(--sp-surface)] border border-transparent hover:border-[var(--sp-border)] transition flex items-center gap-1.5 cursor-pointer">
                                <i class="fa-regular fa-flag"></i>
                                <span>Need Help? / Report Review Issue</span>
                            </button>
                        ` : status === 'ACCEPTED' ? `
                            <button type="button" onclick="openReportIssueModal(${weekIdx})" class="px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-[var(--sp-text-muted)] hover:text-[var(--sp-primary)] transition cursor-pointer">
                                Need Help?
                            </button>
                        ` : ''}
                    </div>
                </div>
            ` : ''}

            ${renderAuditDetailsMarkup()}

            ${showInputForm && !isLockedByPending ? `
                <div class="space-y-2 pt-1">
                    <label for="projInput_${weekIdx}" class="text-[11px] font-bold text-[var(--sp-text-secondary)] block">
                        GitHub Repository URL (Public repository with your working code):
                    </label>
                    <div class="flex flex-col sm:flex-row gap-2">
                        <input type="url" id="projInput_${weekIdx}"
                            ${!isResourceDone ? 'disabled' : ''}
                            value="${escapeHtml(sub?.repoUrl || week.miniProjectSubmission || '')}"
                            placeholder="https://github.com/username/project-repository"
                            class="sp-input flex-1 px-3.5 py-2.5 text-xs">

                        <button type="button" id="submitAuditBtn_${weekIdx}"
                            onclick="submitProjectForAudit(${weekIdx})"
                            ${!isResourceDone || isSubmitting ? 'disabled' : ''}
                            class="sp-btn-primary px-4 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed">
                            <i class="fa-solid ${isSubmitting ? 'fa-spinner animate-spin' : 'fa-code-branch'}"></i>
                            <span>${isSubmitting ? 'Submitting...' : (sub ? 'Resubmit for Audit' : 'Submit for Review')}</span>
                        </button>
                    </div>
                    <p id="projUrlError_${weekIdx}" class="hidden text-[11px] font-semibold text-rose-600 dark:text-rose-400"></p>
                </div>
            ` : ''}
        </div>
    `;
}

function renderWeekCards() {
    const container = document.getElementById('weekCardsContainer');
    if (!container) return;

    const unsavedRepoInputs = new Map();
    if (currentPlan && Array.isArray(currentPlan.weeks)) {
        currentPlan.weeks.forEach((w, idx) => {
            const el = document.getElementById(`projInput_${idx}`);
            if (el && el.value) {
                unsavedRepoInputs.set(w.weekNumber, el.value);
            }
        });
    }

    container.innerHTML = '';

    if (!currentPlan || !currentPlan.weeks) return;

    let renderedCount = 0;

    currentPlan.weeks.forEach((week, weekIdx) => {
        if (currentPlan.hideKnown && isWeekCovered(week)) return;
        renderedCount++;

        const card = document.createElement('div');
        const isLocked = !week.unlocked;
        const isExpanded = week.expanded === true && !isLocked;

        const isResourceDone = !!week.resourceCompleted;
        const isProjectVerified = !!week.projectVerified && week.projectStatus === 'ACCEPTED';
        const isQuizUnlocked = isResourceDone && isProjectVerified;

        card.className = `sp-card overflow-hidden transition-all duration-300 ${
            isLocked ? 'week-card-locked' :
            week.quizPassed ? 'week-card-mastered' : 'week-card-active'
        }`;

        const resources = Array.isArray(week.resources) ? week.resources : [];
        const isResourceLoading = Boolean(week.resourceLoading && resources.length === 0);
        const resourceError = !isResourceLoading && resources.length === 0 ? week.resourceError : null;
        const selectedIdx = week.selectedResourceIndex || 0;
        const activeRes = resources[selectedIdx] || resources[0] || { platform: 'Search', recommendedTopic: week.title };
        const platformSearchUrl = resources.length ? getValidResourceUrl(activeRes, week.title) : '#';

        const auditStatus = week.projectStatus || 'NOT_SUBMITTED';

        card.innerHTML = `
            <div onclick="${isLocked ? '' : `toggleWeekExpand(${weekIdx})`}"
                 class="p-5 flex items-center justify-between ${isLocked ? 'cursor-not-allowed' : 'cursor-pointer'} select-none bg-[var(--sp-surface-muted)] hover:bg-[var(--sp-surface-hover)] transition group">
                <div class="flex items-center gap-3.5 flex-1 min-w-0 pr-3">
                    <div class="w-10 h-10 rounded-xl border flex items-center justify-center flex-shrink-0 ${
                        isLocked ? 'bg-slate-100 dark:bg-slate-800 border-[var(--sp-border)] text-[var(--sp-text-muted)]' :
                        week.quizPassed ? 'bg-emerald-500 border-emerald-400 text-white shadow-sm' :
                        'bg-[var(--sp-primary-light)] border-[var(--sp-border-hover)] text-[var(--sp-primary)]'
                    }">
                        <i class="fa-solid ${isLocked ? 'fa-lock text-xs' : week.quizPassed ? 'fa-circle-check text-sm' : 'fa-graduation-cap text-sm'}"></i>
                    </div>

                    <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-2 mb-1">
                            <span class="text-xs font-bold px-2.5 py-0.5 rounded-full ${
                                isLocked ? 'bg-slate-100 dark:bg-slate-800 text-[var(--sp-text-muted)]' :
                                week.quizPassed ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30' :
                                'bg-[var(--sp-primary-light)] text-[var(--sp-primary)]'
                            }">
                                Week ${week.weekNumber} ${isLocked ? '(Locked)' : ''}
                            </span>
                            ${week.depthLevel ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 font-semibold">${escapeHtml(week.depthLevel)}</span>` : ''}
                            ${(week.focusSkills || []).map(s => `<span class="text-[11px] px-2 py-0.5 rounded-lg bg-[var(--sp-surface)] text-[var(--sp-text-secondary)] border border-[var(--sp-border)] truncate font-medium">${escapeHtml(typeof s === 'string' ? s : (s?.name || s?.label || ''))}</span>`).join('')}
                            <span class="text-[11px] text-[var(--sp-text-muted)] ml-auto sm:ml-0 font-medium"><i class="fa-regular fa-clock text-[var(--sp-primary)] mr-1"></i>${escapeHtml(week.estimatedHours)}</span>
                        </div>
                        <h3 class="text-base sm:text-lg font-bold text-[var(--sp-text-primary)] truncate">
                            ${escapeHtml(week.title)}
                        </h3>
                    </div>
                </div>

                <div class="flex items-center gap-3 flex-shrink-0">
                    ${week.quizPassed ? `<span class="text-xs px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 font-bold"><i class="fa-solid fa-award mr-1"></i> Passed (${week.quizScore}/10)</span>` :
                     isLocked ? `<span class="text-xs text-[var(--sp-text-muted)] italic font-medium hidden sm:inline"><i class="fa-solid fa-lock text-[10px] mr-1"></i> Complete W${week.weekNumber - 1}</span>` :
                     isQuizUnlocked ? '<span class="text-xs px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 font-bold"><i class="fa-solid fa-lock-open mr-1"></i> Quiz Ready</span>' :
                     (auditStatus === 'PENDING' || auditStatus === 'AUDITING') ? '<span class="text-xs px-3 py-1 rounded-full bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300 font-bold"><i class="fa-solid fa-spinner animate-spin mr-1"></i> Auditing</span>' :
                     auditStatus === 'CHANGES_REQUIRED' ? '<span class="text-xs px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 font-semibold"><i class="fa-solid fa-triangle-exclamation mr-1"></i> Changes Required</span>' :
                     '<span class="text-xs px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 font-semibold"><i class="fa-solid fa-hourglass-half mr-1"></i> In Progress</span>'}

                    ${!isLocked ? `<div class="w-8 h-8 rounded-xl bg-[var(--sp-surface)] border border-[var(--sp-border)] group-hover:bg-[var(--sp-primary)] text-[var(--sp-text-secondary)] group-hover:text-white flex items-center justify-center transition" aria-label="Toggle week">
                        <i class="fa-solid ${isExpanded ? 'fa-chevron-up' : 'fa-chevron-down'} text-xs"></i>
                    </div>` : ''}
                </div>
            </div>

            <div class="accordion-content ${isExpanded ? 'block p-6 border-t border-[var(--sp-border)]' : 'hidden'} space-y-6 bg-[var(--sp-surface)]">
                <p class="text-sm text-[var(--sp-text-secondary)] leading-relaxed">${escapeHtml(week.description)}</p>

                <div class="bg-[var(--sp-surface-muted)] rounded-xl p-4 border border-[var(--sp-border)]">
                    <h4 class="text-xs font-bold text-[var(--sp-text-muted)] uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                        <i class="fa-solid fa-list-check text-[var(--sp-primary)]"></i> Core Learning Objectives
                    </h4>
                    <ul class="space-y-2">
                        ${(week.learningObjectives || []).map((obj, objIdx) => {
                            const isSubDone = week.objectivesCompleted && week.objectivesCompleted[objIdx];
                            return `
                                <li class="flex items-center gap-2.5 text-xs sm:text-sm text-[var(--sp-text-primary)] cursor-pointer select-none" onclick="toggleObjectiveCompletion(${weekIdx}, ${objIdx})">
                                    <input type="checkbox" ${isSubDone ? 'checked' : ''} class="w-4 h-4 rounded border-slate-300 text-violet-600 focus:ring-violet-500">
                                    <span class="${isSubDone ? 'line-through text-[var(--sp-text-muted)]' : 'font-medium'}">${escapeHtml(obj)}</span>
                                </li>
                            `;
                        }).join('')}
                    </ul>
                </div>

                <!-- STEP 1: Resource Picker -->
                <div class="p-5 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-muted)] space-y-4">
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--sp-border)] pb-3">
                        <div>
                            <span class="text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                                <i class="fa-solid fa-photo-film"></i> 1. Flexible Learning Resource
                            </span>
                            <p class="text-xs text-[var(--sp-text-secondary)] mt-0.5">
                                ${isResourceLoading
                                    ? '<span class="inline-flex items-center gap-1.5 text-[var(--sp-primary)] font-semibold"><i class="fa-solid fa-spinner animate-spin text-[11px]"></i> Finding the best resources...</span>'
                                    : 'Select your preferred learning platform for this topic:'}
                            </p>
                        </div>

                        <button type="button" onclick="toggleResourceCompleted(${weekIdx})"
                            ${isResourceLoading ? 'disabled' : ''}
                            class="px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 self-start sm:self-auto cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                isResourceDone ? 'bg-emerald-600 text-white shadow-sm' : 'bg-[var(--sp-surface)] hover:bg-[var(--sp-surface-hover)] text-[var(--sp-text-primary)] border border-[var(--sp-border)]'
                            }">
                            <i class="fa-solid ${isResourceDone ? 'fa-circle-check' : 'fa-circle text-[var(--sp-text-muted)]'}"></i>
                            <span>${isResourceDone ? 'Resource Completed' : 'Mark Resource Done'}</span>
                        </button>
                    </div>

                    ${isResourceLoading ? `
                        <div id="resourceSkeleton_${weekIdx}" class="grid grid-cols-1 sm:grid-cols-3 gap-2.5" aria-label="Finding the best resources">
                            <div class="p-3.5 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] space-y-2">
                                <div class="skeleton h-4 w-14 rounded"></div>
                                <div class="skeleton h-4 w-28 rounded"></div>
                                <div class="skeleton h-3 w-full rounded"></div>
                            </div>
                            <div class="p-3.5 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] space-y-2">
                                <div class="skeleton h-4 w-14 rounded"></div>
                                <div class="skeleton h-4 w-28 rounded"></div>
                                <div class="skeleton h-3 w-full rounded"></div>
                            </div>
                            <div class="p-3.5 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] space-y-2">
                                <div class="skeleton h-4 w-14 rounded"></div>
                                <div class="skeleton h-4 w-28 rounded"></div>
                                <div class="skeleton h-3 w-full rounded"></div>
                            </div>
                        </div>
                    ` : resourceError ? `
                        <div id="resourceErrorBox_${weekIdx}" class="p-4 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div class="text-xs text-rose-700 dark:text-rose-300 space-y-0.5">
                                <p class="font-bold flex items-center gap-1.5"><i class="fa-solid fa-circle-exclamation"></i> Could not load resources for Week ${week.weekNumber}</p>
                                <p>${escapeHtml(resourceError)}</p>
                            </div>
                            <button type="button" id="retryResourcesBtn_${weekIdx}" onclick="retryWeekResources(${weekIdx})" class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 flex-shrink-0 cursor-pointer shadow-sm">
                                <i class="fa-solid fa-rotate-right"></i> Retry Resources
                            </button>
                        </div>
                    ` : resources.length > 0 ? `
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            ${resources.map((res, rIdx) => {
                                const isSelected = selectedIdx === rIdx;
                                return `
                                    <div onclick="selectWeekResource(${weekIdx}, ${rIdx})"
                                         class="p-3.5 rounded-xl border cursor-pointer transition flex flex-col justify-between ${
                                             isSelected ? 'bg-[var(--sp-primary-light)] border-[var(--sp-primary)] ring-1 ring-[var(--sp-primary)]' : 'bg-[var(--sp-surface)] border-[var(--sp-border)] hover:border-[var(--sp-border-hover)]'
                                         }">
                                        <div>
                                            <div class="flex items-center justify-between gap-1 mb-1.5">
                                                <span class="text-[10px] font-bold px-2 py-0.5 rounded-md ${res.isPaid ? 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300' : 'bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'}">
                                                    ${res.isPaid ? 'Paid' : 'Free'}
                                                </span>
                                                ${isSelected ? '<i class="fa-solid fa-circle-dot text-[var(--sp-primary)] text-xs"></i>' : ''}
                                            </div>
                                            <p class="text-xs font-bold text-[var(--sp-text-primary)] truncate">${escapeHtml(res.platform)}</p>
                                            <p class="text-[11px] text-[var(--sp-text-secondary)] line-clamp-2 mt-0.5">${escapeHtml(res.recommendedTopic)}</p>
                                        </div>
                                        <span class="text-[10px] text-[var(--sp-text-muted)] mt-2 block font-medium">
                                            <i class="fa-solid fa-tag text-[9px] mr-1"></i>${escapeHtml(res.type || 'Course')}${res.estimatedDuration ? ` • ${escapeHtml(res.estimatedDuration)}` : ''}
                                        </span>
                                    </div>
                                `;
                            }).join('')}
                        </div>

                        <div class="flex items-center justify-between gap-3 pt-1">
                            <p class="text-xs text-[var(--sp-text-secondary)] font-medium truncate">
                                <span>Selected:</span> <strong class="text-[var(--sp-text-primary)]">${escapeHtml(activeRes.platform)}</strong> — ${escapeHtml(activeRes.recommendedTopic)}
                            </p>
                            <a href="${platformSearchUrl}" target="_blank" rel="noopener noreferrer" class="px-3.5 py-1.5 rounded-xl bg-[var(--sp-surface)] hover:bg-[var(--sp-primary)] border border-[var(--sp-border)] text-[var(--sp-primary)] hover:text-white text-xs font-semibold transition flex items-center gap-1.5 flex-shrink-0">
                                <span>Launch</span> <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                            </a>
                        </div>
                    ` : `
                        <div class="p-4 rounded-xl bg-[var(--sp-surface)] border border-[var(--sp-border)] flex items-center justify-between gap-3">
                            <span class="text-xs text-[var(--sp-text-secondary)]">No resources loaded yet for this module.</span>
                            <button type="button" onclick="retryWeekResources(${weekIdx})" class="px-3.5 py-1.5 rounded-xl bg-[var(--sp-primary)] text-white text-xs font-bold cursor-pointer">Load Resources</button>
                        </div>
                    `}
                </div>

                <!-- STEP 2: GitHub Project Submission & Automated Audit -->
                ${renderAuditStatusSection(week, weekIdx)}

                <!-- STEP 3: Checkpoint Quiz (Server-Gated Behind GitHub Project Verification) -->
                ${!isQuizUnlocked ? `
                    <div class="p-5 rounded-xl border border-dashed border-[var(--sp-border-strong)] bg-[var(--sp-surface-muted)] text-center space-y-1.5">
                        <div class="flex items-center justify-center gap-2 text-[var(--sp-text-muted)] text-xs font-bold uppercase tracking-wider">
                            <i class="fa-solid fa-lock text-[var(--sp-primary)]"></i> Step 3: Checkpoint Quiz Locked
                        </div>
                        <p class="text-xs text-[var(--sp-text-secondary)] max-w-md mx-auto">
                            Complete <strong>Step 1 (Resource)</strong> and pass automated <strong>Step 2 (GitHub Project Verification)</strong> above to unlock the 10-question evaluation quiz.
                        </p>
                    </div>
                ` : `
                    <div class="rounded-xl p-5 border border-[var(--sp-border-hover)] bg-[var(--sp-primary-soft)] space-y-4">
                        <div class="flex items-center justify-between border-b border-[var(--sp-border)] pb-3">
                            <div>
                                <h4 class="text-sm font-bold text-[var(--sp-text-primary)] flex items-center gap-2">
                                    <i class="fa-solid fa-clipboard-question text-[var(--sp-primary)]"></i> 3. Week ${week.weekNumber} Checkpoint Quiz
                                </h4>
                                <p class="text-[11px] text-[var(--sp-text-secondary)] font-medium">Technical interview-grade evaluation (10 Questions). Score ≥ 8/10 to unlock Week ${week.weekNumber + 1}.</p>
                            </div>
                            ${week.quizPassed ? '<span class="text-xs bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 px-3 py-1 rounded-full border border-emerald-200 dark:border-emerald-500/30 font-bold"><i class="fa-solid fa-circle-check mr-1"></i> Passed</span>' : ''}
                        </div>

                        ${renderQuizQuestionsUI(week, weekIdx)}
                    </div>
                `}
            </div>
        `;

        container.appendChild(card);
        const restoredRepoUrl = unsavedRepoInputs.get(week.weekNumber);
        if (restoredRepoUrl) {
            const inputEl = document.getElementById(`projInput_${weekIdx}`);
            if (inputEl && !inputEl.value) {
                inputEl.value = restoredRepoUrl;
            }
        }
    });

    if (renderedCount === 0 && currentPlan.weeks.length > 0 && currentPlan.hideKnown) {
        container.innerHTML = `
            <div class="sp-card p-6 text-center space-y-3">
                <div class="w-10 h-10 rounded-xl bg-[var(--sp-primary-light)] text-[var(--sp-primary)] mx-auto flex items-center justify-center">
                    <i class="fa-solid fa-eye-slash"></i>
                </div>
                <h3 class="text-sm font-bold text-[var(--sp-text-primary)]">All Roadmap Weeks Match Already-Known Skills</h3>
                <p class="text-xs text-[var(--sp-text-secondary)] max-w-md mx-auto">
                    Uncheck "Hide skills I already know" in Skill Gap Analysis to view covered modules or add new skill gaps.
                </p>
                <button type="button" onclick="toggleHideKnown(false)" class="sp-btn-secondary px-4 py-2 text-xs font-bold cursor-pointer">
                    Show All Weeks
                </button>
            </div>
        `;
    }
}

async function _syncResourceWithAutoRegister(week, payload) {
    try {
        return await syncWeekResourceOnBackend(currentPlan.id, week.weekNumber, payload);
    } catch (err) {
        if (err.status === 404) {
            const registered = await registerPlanOnBackend(currentPlan);
            currentPlan = mergeAuthoritativeServerPlan(registered, currentPlan);
            return await syncWeekResourceOnBackend(currentPlan.id, week.weekNumber, payload);
        }
        throw err;
    }
}

async function selectWeekResource(weekIdx, resourceIdx) {
    if (!currentPlan || !currentPlan.weeks?.[weekIdx]) return;
    const week = currentPlan.weeks[weekIdx];
    week.selectedResourceIndex = resourceIdx;
    try {
        const updated = await _syncResourceWithAutoRegister(week, {
            selectedResourceIndex: resourceIdx
        });
        currentPlan = mergeAuthoritativeServerPlan(updated, currentPlan);
    } catch (err) {
        console.warn('Could not sync resource selection:', err);
    }
    saveActivePlanToStorage();
    renderWeekCards();
}

async function toggleResourceCompleted(weekIdx) {
    if (!currentPlan || !currentPlan.weeks?.[weekIdx]) return;
    const week = currentPlan.weeks[weekIdx];
    if (!week.unlocked) {
        showToast('This week is locked until the previous week is completed.', 'error');
        return;
    }

    const nextState = !week.resourceCompleted;
    try {
        const updated = await _syncResourceWithAutoRegister(week, {
            completed: nextState
        });
        currentPlan = mergeAuthoritativeServerPlan(updated, currentPlan);
    } catch (err) {
        if (err.isNetworkError) {
            week.resourceCompleted = nextState;
            saveActivePlanToStorage();
            renderWeekCards();
            showToast(
                nextState
                    ? 'Resource marked done locally. Ensure the backend server is reachable before GitHub audit.'
                    : 'Resource status reset locally.',
                'info'
            );
            return;
        }
        showToast(err.message || 'Could not update resource completion.', 'error');
        return;
    }

    if (nextState) ActivityTracker.recordActivity();
    saveActivePlanToStorage();
    renderWeekCards();
    if (typeof updateLearningMotivationUI === 'function') updateLearningMotivationUI();
    showToast(nextState ? 'Resource completed! Submit your GitHub repository in Step 2.' : 'Resource status reset.', 'info');
}

function toggleAuditDetails(weekNumber) {
    if (expandedAuditDetails.has(weekNumber)) expandedAuditDetails.delete(weekNumber);
    else expandedAuditDetails.add(weekNumber);
    renderWeekCards();
}

function openResubmitProjectForm(weekNumber) {
    resubmitFormOpenWeeks.add(weekNumber);
    renderWeekCards();
    const weekIdx = currentPlan?.weeks?.findIndex(w => w.weekNumber === weekNumber);
    if (weekIdx >= 0) {
        setTimeout(() => {
            const input = document.getElementById(`projInput_${weekIdx}`);
            if (input) {
                input.focus();
                input.select();
            }
        }, 40);
    }
}

async function submitProjectForAudit(weekIdx) {
    if (!currentPlan || !currentPlan.weeks?.[weekIdx]) return;
    const week = currentPlan.weeks[weekIdx];
    if (!week.unlocked || !week.resourceCompleted) {
        showToast('Complete Step 1 (Learning Resource) first.', 'error');
        return;
    }
    if (pendingAuditSubmitLocks.has(week.weekNumber)) {
        showToast('Submission already in progress. Please wait.', 'info');
        return;
    }

    const input = document.getElementById(`projInput_${weekIdx}`);
    const errEl = document.getElementById(`projUrlError_${weekIdx}`);
    const rawUrl = input ? input.value.trim() : '';

    const validation = validateGitHubUrlClient(rawUrl);
    if (!validation.valid) {
        if (errEl) {
            errEl.textContent = validation.message;
            errEl.classList.remove('hidden');
        }
        showToast(validation.message, 'error');
        return;
    }
    if (errEl) errEl.classList.add('hidden');

    pendingAuditSubmitLocks.add(week.weekNumber);
    renderWeekCards();

    try {
        // Ensure plan & Step 1 completion exist on server before submitting
        let res;
        try {
            if (!currentPlan.progress) {
                currentPlan = await registerPlanOnBackend(currentPlan);
                await syncWeekResourceOnBackend(currentPlan.id, week.weekNumber, {
                    completed: !!week.resourceCompleted,
                    selectedResourceIndex: week.selectedResourceIndex || 0
                });
            }
            res = await submitProjectForAuditApi(currentPlan.id, week.weekNumber, validation.canonicalUrl);
        } catch (submitErr) {
            if (submitErr.status === 404 || (submitErr.status === 400 && week.resourceCompleted && /step 1/i.test(submitErr.message || ''))) {
                const registered = await registerPlanOnBackend(currentPlan);
                currentPlan = mergeAuthoritativeServerPlan(registered, currentPlan);
                if (week.resourceCompleted) {
                    await syncWeekResourceOnBackend(currentPlan.id, week.weekNumber, {
                        completed: true,
                        selectedResourceIndex: week.selectedResourceIndex || 0
                    });
                }
                res = await submitProjectForAuditApi(currentPlan.id, week.weekNumber, validation.canonicalUrl);
            } else {
                throw submitErr;
            }
        }
        const submission = res.submission;

        resubmitFormOpenWeeks.delete(week.weekNumber);
        week.projectStatus = submission.status;
        week.projectVerified = false;
        week.miniProjectSubmitted = false;
        week.latestSubmission = submission;

        saveActivePlanToStorage();
        renderWeekCards();
        renderGapAnalysisPanel();
        showToast('Repository submitted! Automated audit in progress...', 'info');

        pollSubmissionUntilComplete(week.weekNumber, submission.submissionId);
    } catch (err) {
        showToast(err.message || 'Could not submit GitHub repository.', 'error');
        if (errEl) {
            errEl.textContent = err.message || 'Submission failed.';
            errEl.classList.remove('hidden');
        }
    } finally {
        pendingAuditSubmitLocks.delete(week.weekNumber);
        renderWeekCards();
    }
}

function submitMiniProjectProof(weekIdx) {
    return submitProjectForAudit(weekIdx);
}

function pollSubmissionUntilComplete(weekNumber, submissionId) {
    if (!submissionId || !currentPlan) return;
    if (activeAuditPollers.has(weekNumber)) {
        clearTimeout(activeAuditPollers.get(weekNumber));
        activeAuditPollers.delete(weekNumber);
    }

    const planId = currentPlan.id;
    let attempts = 0;
    const maxAttempts = 60;

    const tick = async () => {
        attempts++;
        try {
            const data = await fetchSubmissionStatusApi(submissionId);
            const sub = data.submission;
            if (!sub) return;

            if (currentPlan && currentPlan.id === planId) {
                const w = currentPlan.weeks?.find(item => item.weekNumber === weekNumber);
                if (w) {
                    w.projectStatus = sub.status;
                    w.latestSubmission = sub;
                }
            }

            if (sub.status === 'PENDING' || sub.status === 'AUDITING') {
                renderWeekCards();
                renderGapAnalysisPanel();
                if (attempts < maxAttempts) {
                    const t = setTimeout(tick, 1400);
                    activeAuditPollers.set(weekNumber, t);
                }
                return;
            }

            // Audit completed — fetch authoritative server plan state
            activeAuditPollers.delete(weekNumber);
            const freshPlan = await fetchAuthoritativePlan(planId, currentPlan);
            currentPlan = freshPlan;
            saveActivePlanToStorage();
            renderStudyPlan(currentPlan);

            if (sub.status === 'ACCEPTED') {
                ActivityTracker.recordActivity();
                expandedAuditDetails.add(weekNumber);
                const acceptedWeek = currentPlan?.weeks?.find(item => item.weekNumber === weekNumber);
                if (acceptedWeek && (!acceptedWeek.quiz?.questions || acceptedWeek.quiz.questions.length === 0) && typeof prepareWeekQuizIfNeeded === 'function') {
                    prepareWeekQuizIfNeeded(planId, weekNumber);
                }
                renderWeekCards();
                showToast(`Week ${weekNumber} Project Verified! Checkpoint Quiz is now unlocked.`, 'success');
            } else if (sub.status === 'CHANGES_REQUIRED') {
                expandedAuditDetails.add(weekNumber);
                renderWeekCards();
                showToast(`Week ${weekNumber} needs changes. Review audit feedback and resubmit.`, 'error');
            } else if (sub.status === 'AUDIT_FAILED') {
                renderWeekCards();
                showToast('Verification could not be completed. Please retry.', 'error');
            }
        } catch (err) {
            console.warn('Audit polling error:', err);
            if (attempts < maxAttempts) {
                const t = setTimeout(tick, 2200);
                activeAuditPollers.set(weekNumber, t);
            } else {
                activeAuditPollers.delete(weekNumber);
            }
        }
    };

    const initialTimer = setTimeout(tick, 900);
    activeAuditPollers.set(weekNumber, initialTimer);
}

function resumeActiveAuditPollers() {
    if (!currentPlan || !Array.isArray(currentPlan.weeks)) return;
    currentPlan.weeks.forEach(w => {
        if ((w.projectStatus === 'PENDING' || w.projectStatus === 'AUDITING') && w.latestSubmission?.submissionId) {
            pollSubmissionUntilComplete(w.weekNumber, w.latestSubmission.submissionId);
        }
    });
}

function renderQuizQuestionsUI(week, weekIdx) {
    if (!week.quiz || !Array.isArray(week.quiz.questions) || week.quiz.questions.length === 0) {
        if (week.quizError) {
            return `
                <div class="p-4 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="text-xs text-rose-700 dark:text-rose-300 space-y-0.5">
                        <p class="font-bold"><i class="fa-solid fa-circle-exclamation mr-1"></i> Could not load evaluation quiz</p>
                        <p>${escapeHtml(week.quizError)}</p>
                    </div>
                    <button type="button" onclick="retryWeekQuiz(${weekIdx})" class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 flex-shrink-0 cursor-pointer">
                        <i class="fa-solid fa-rotate-right"></i> Retry Quiz
                    </button>
                </div>
            `;
        }
        if (currentPlan?.id && typeof prepareWeekQuizIfNeeded === 'function' && !week.quizLoading) {
            setTimeout(() => prepareWeekQuizIfNeeded(currentPlan.id, week.weekNumber), 10);
        }
        return `
            <div class="p-4 rounded-xl bg-[var(--sp-surface)] border border-[var(--sp-border)] flex items-center justify-between gap-3">
                <span class="text-xs text-[var(--sp-text-secondary)] flex items-center gap-2 font-medium">
                    <i class="fa-solid fa-spinner animate-spin text-[var(--sp-primary)]"></i>
                    Preparing your 10-question technical evaluation quiz...
                </span>
            </div>
        `;
    }

    let html = `<form onsubmit="handleQuizSubmit(event, ${weekIdx})" class="space-y-4">`;

    week.quiz.questions.forEach((q, qIdx) => {
        const selectedAns = week.userAnswers ? week.userAnswers[qIdx] : -1;
        const isSubmitted = week.quizScore !== null;
        const isCorrect = q.wasCorrect === true;

        html += `
            <div class="bg-[var(--sp-surface)] p-4 sm:p-5 rounded-xl border ${isSubmitted ? (isCorrect ? 'border-emerald-400' : 'border-rose-400') : 'border-[var(--sp-border)]'} space-y-3 shadow-sm">
                <div class="flex items-start justify-between gap-2">
                    <p class="text-xs sm:text-sm font-bold text-[var(--sp-text-primary)]">${qIdx + 1}. ${escapeHtml(q.question)}</p>
                    ${isSubmitted ? (isCorrect ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 flex-shrink-0"><i class="fa-solid fa-check mr-1"></i>Correct</span>' : '<span class="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 flex-shrink-0"><i class="fa-solid fa-xmark mr-1"></i>Incorrect</span>') : ''}
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    ${q.options.map((opt, optIdx) => {
                        const checked = selectedAns === optIdx ? 'checked' : '';
                        const isThisCorrect = isSubmitted && q.correctAnswerIndex === optIdx;
                        let borderStyle = 'border-[var(--sp-border)] bg-[var(--sp-surface-muted)] text-[var(--sp-text-secondary)]';
                        if (selectedAns === optIdx) borderStyle = 'border-[var(--sp-primary)] bg-[var(--sp-primary-light)] text-[var(--sp-text-primary)] font-semibold';
                        if (isSubmitted && isThisCorrect) borderStyle = 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 font-bold';
                        if (isSubmitted && selectedAns === optIdx && !isThisCorrect) borderStyle = 'border-rose-500 bg-rose-50 dark:bg-rose-500/20 text-rose-800 dark:text-rose-200';

                        return `
                            <label class="p-3.5 rounded-xl border hover:border-[var(--sp-border-hover)] cursor-pointer flex items-center gap-2.5 transition duration-150 ${borderStyle}">
                                <input type="radio" name="quiz_q_${weekIdx}_${qIdx}" value="${optIdx}" ${checked} ${isSubmitted ? 'disabled' : ''} onchange="recordUserAnswer(${weekIdx}, ${qIdx}, ${optIdx})" class="w-4 h-4 text-violet-600 focus:ring-violet-500 cursor-pointer">
                                <span class="leading-snug select-none">${escapeHtml(opt)}</span>
                            </label>
                        `;
                    }).join('')}
                </div>
                ${isSubmitted && q.explanation ? `<p class="text-[11px] text-[var(--sp-text-secondary)] italic pt-1"><i class="fa-solid fa-circle-info text-[var(--sp-primary)] mr-1"></i> ${escapeHtml(q.explanation)}</p>` : ''}
            </div>
        `;
    });

    if (week.quizScore !== null) {
        if (week.quizScore >= 8) {
            html += `
                <div class="p-4 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 rounded-xl text-center space-y-1">
                    <p class="text-xs font-bold text-emerald-700 dark:text-emerald-300"><i class="fa-solid fa-award mr-1.5"></i> Checkpoint Passed! Score: ${week.quizScore}/10 (${Math.round((week.quizScore / 10) * 100)}%)</p>
                    <p class="text-[11px] text-emerald-600 dark:text-emerald-200/80 font-medium">Great job! Week ${week.weekNumber + 1} has been unlocked.</p>
                </div>
            `;
        } else {
            const wrongCount = week.quiz.questions.length - week.quizScore;
            html += `
                <div class="p-4 bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 rounded-xl space-y-3">
                    <div class="text-center">
                        <p class="text-xs font-bold text-rose-700 dark:text-rose-300"><i class="fa-solid fa-triangle-exclamation mr-1.5"></i> Quiz Failed (Score: ${week.quizScore}/10)</p>
                        <p class="text-[11px] text-rose-600 dark:text-rose-200/80 mt-1 font-medium">You scored ${week.quizScore}/10 (${wrongCount} wrong). You need at least 8/10 to unlock Week ${week.weekNumber + 1}.</p>
                        <p class="text-[10px] text-rose-500 dark:text-rose-300/80 mt-0.5 italic">On retry, correct questions are replaced with fresh questions, and failed questions are re-tested with shuffled options.</p>
                    </div>
                    <button type="button" onclick="regenerateWeekAdaptive(${weekIdx})" class="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition flex items-center justify-center gap-2 shadow-sm cursor-pointer">
                        <i class="fa-solid fa-rotate" id="regenSpin_${weekIdx}"></i>
                        <span>Adapt &amp; Retry Quiz (${wrongCount} Shuffled + Fresh Replacements)</span>
                    </button>
                </div>
            `;
        }
    } else {
        html += `
            <div class="flex justify-end pt-1">
                <button type="submit" class="sp-btn-primary px-5 py-2.5 text-xs font-bold flex items-center gap-2 cursor-pointer">
                    <i class="fa-solid fa-paper-plane"></i> Submit Quiz &amp; Unlock Next Week
                </button>
            </div>
        `;
    }

    html += '</form>';
    return html;
}

function recordUserAnswer(weekIdx, qIdx, optIdx) {
    if (!currentPlan || !currentPlan.weeks?.[weekIdx]) return;
    if (!currentPlan.weeks[weekIdx].userAnswers) currentPlan.weeks[weekIdx].userAnswers = new Array(10).fill(-1);
    currentPlan.weeks[weekIdx].userAnswers[qIdx] = optIdx;
}

async function handleQuizSubmit(event, weekIdx) {
    event.preventDefault();
    const week = currentPlan?.weeks?.[weekIdx];
    if (!week) return;

    const qCount = week.quiz.questions.length;
    if (!week.userAnswers || week.userAnswers.length < qCount || week.userAnswers.slice(0, qCount).includes(-1)) {
        showToast(`Please answer all ${qCount} questions before submitting.`, 'error');
        return;
    }

    try {
        const updatedPlan = await submitWeekQuizApi(
            currentPlan.id,
            week.weekNumber,
            week.userAnswers.slice(0, qCount)
        );
        currentPlan = mergeAuthoritativeServerPlan(updatedPlan, currentPlan);
        const updatedWeek = currentPlan.weeks[weekIdx];

        if (updatedWeek.quizPassed) {
            ActivityTracker.recordActivity();
            if (weekIdx + 1 < currentPlan.weeks.length) {
                currentPlan.weeks[weekIdx + 1].expanded = true;
                showToast(`Week ${updatedWeek.weekNumber} passed (${updatedWeek.quizScore}/10)! Week ${updatedWeek.weekNumber + 1} unlocked!`, 'success');
            } else {
                showToast('Final Week Quiz Passed! You completed the entire roadmap!', 'success');
            }
        } else {
            showToast(`Quiz score: ${updatedWeek.quizScore}/10. Score ≥ 8 required to pass.`, 'error');
        }

        saveActivePlanToStorage();
        renderWeekCards();
        renderGapAnalysisPanel();
        updateProgressMetrics();
        if (typeof updateLearningMotivationUI === 'function') updateLearningMotivationUI();

        if (updatedWeek.quizPassed && typeof streamResourcesForPlan === 'function') {
            streamResourcesForPlan(currentPlan, {
                unlockedOnly: true,
                onWeekUpdate: () => renderWeekCards()
            });
        }
    } catch (err) {
        showToast(err.message || 'Could not submit quiz.', 'error');
    }
}

async function regenerateWeekAdaptive(weekIdx) {
    const week = currentPlan.weeks[weekIdx];
    const icon = document.getElementById(`regenSpin_${weekIdx}`);
    if (icon) icon.classList.add('animate-spin');

    showToast(`Retrying Week ${week.weekNumber} quiz — shuffling failed questions & fetching fresh replacements...`, 'info');

    const existingQuestions = week.quiz?.questions || [];
    const wrongQuestions = existingQuestions.filter(q => q.wasCorrect === false);
    const numNewNeeded = 10 - wrongQuestions.length;

    const shuffledWrongQuestions = wrongQuestions.map(q => shuffleQuestionOptions(q));
    let replacementQuestions = [];

    if (numNewNeeded > 0) {
        try {
            const firstSkill = week.focusSkills?.[0];
            const topicName = typeof firstSkill === 'string' ? firstSkill : (firstSkill?.name || week.title);
            const deferredTopics = Array.isArray(currentPlan.scopePlan?.deferredTopics)
                ? currentPlan.scopePlan.deferredTopics.filter(Boolean)
                : [];
            const deferredClause = deferredTopics.length > 0
                ? `\nDeferred / Out-of-Scope Topics (DO NOT test these): ${deferredTopics.slice(0, 10).join(', ')}.`
                : '';
            const objectivesClause = Array.isArray(week.learningObjectives) && week.learningObjectives.length > 0
                ? `\nObjectives: ${week.learningObjectives.slice(0, 3).join('; ')}.`
                : '';
            const prompt = `Generate exactly ${numNewNeeded} NEW, distinct technical interview multiple-choice questions for role "${currentPlan.targetRole}" focusing on "${topicName}" (Week ${week.weekNumber}: "${week.title}").${objectivesClause}${deferredClause}
Ensure each question is scenario-based with 4 options, a 0-based correctAnswerIndex, and an explanation. DO NOT duplicate existing questions.`;

            const payload = {
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: {
                    responseMimeType: 'application/json',
                    thinkingConfig: { thinkingLevel: 'minimal' },
                    temperature: 0.2,
                    responseSchema: {
                        type: 'OBJECT',
                        properties: {
                            questions: {
                                type: 'ARRAY',
                                items: {
                                    type: 'OBJECT',
                                    properties: {
                                        question: { type: 'STRING' },
                                        options: { type: 'ARRAY', items: { type: 'STRING' } },
                                        correctAnswerIndex: { type: 'NUMBER' },
                                        explanation: { type: 'STRING' }
                                    },
                                    required: ['question', 'options', 'correctAnswerIndex', 'explanation']
                                }
                            }
                        },
                        required: ['questions']
                    }
                }
            };

            const parsedData = await callGeminiApi(payload, null, { timeoutMs: 45000 });
            replacementQuestions = parsedData.questions || [];
            if (replacementQuestions.length < numNewNeeded) {
                throw new Error('Insufficient replacement questions returned.');
            }
        } catch (err) {
            console.warn('Replacement quiz generation failed:', err);
            if (icon) icon.classList.remove('animate-spin');
            showToast('Could not generate fresh replacement quiz questions. Please retry.', 'error');
            return;
        }
    }

    const refreshedQuestions = shuffleArray([...shuffledWrongQuestions, ...replacementQuestions]);

    try {
        const updatedPlan = await refreshWeekQuizApi(currentPlan.id, week.weekNumber, refreshedQuestions);
        currentPlan = mergeAuthoritativeServerPlan(updatedPlan, currentPlan);
        saveActivePlanToStorage();
        renderWeekCards();
        renderGapAnalysisPanel();
        updateProgressMetrics();
        showToast(`Quiz refreshed for Week ${week.weekNumber}!`, 'success');
    } catch (err) {
        showToast(err.message || 'Could not refresh quiz.', 'error');
    }
}

function toggleWeekExpand(weekIdx) {
    const week = currentPlan?.weeks?.[weekIdx];
    if (!week?.unlocked) return;
    week.expanded = !week.expanded;
    renderWeekCards();
    if (
        week.expanded
        && (!Array.isArray(week.resources) || week.resources.length === 0)
        && !week.resourceLoading
        && !week.resourceError
        && typeof streamResourcesForPlan === 'function'
    ) {
        streamResourcesForPlan(currentPlan, {
            unlockedOnly: true,
            onWeekUpdate: () => renderWeekCards()
        });
    }
}

function toggleExpandAll(shouldExpand) {
    if (!currentPlan?.weeks) return;
    currentPlan.weeks.forEach(w => {
        if (w.unlocked) w.expanded = shouldExpand;
    });
    renderWeekCards();
}

async function toggleObjectiveCompletion(weekIdx, objIdx) {
    if (!currentPlan?.weeks?.[weekIdx]) return;
    const week = currentPlan.weeks[weekIdx];
    if (!week.unlocked) return;
    if (!week.objectivesCompleted) {
        week.objectivesCompleted = new Array(week.learningObjectives?.length || 3).fill(false);
    }
    week.objectivesCompleted[objIdx] = !week.objectivesCompleted[objIdx];
    try {
        const updated = await syncWeekResourceOnBackend(currentPlan.id, week.weekNumber, {
            objectivesCompleted: week.objectivesCompleted
        });
        currentPlan = mergeAuthoritativeServerPlan(updated, currentPlan);
    } catch (err) {
        console.warn('Objective sync failed:', err);
    }
    saveActivePlanToStorage();
    renderWeekCards();
}

function updateProgressMetrics() {
    if (!currentPlan?.weeks) return;

    const total = currentPlan.weeks.length;
    const passedQuizzes = currentPlan.weeks.filter(w => w.quizPassed).length;
    const verifiedProjects = currentPlan.weeks.filter(w => w.projectVerified).length;
    const percentage = currentPlan.progress && typeof currentPlan.progress.percent === 'number'
        ? currentPlan.progress.percent
        : (total > 0 ? Math.round((passedQuizzes / total) * 100) : 0);

    const progressBarFill = document.getElementById('progressBarFill');
    const progressText = document.getElementById('progressPercentageText');
    const completedCount = document.getElementById('completedWeeksCount');

    if (progressText) progressText.innerText = `${percentage}%`;
    if (progressBarFill) {
        progressBarFill.style.width = `${percentage}%`;
        progressBarFill.classList.add('progress-glow-pulse');
        setTimeout(() => progressBarFill.classList.remove('progress-glow-pulse'), 800);
    }
    if (completedCount) {
        completedCount.innerText = `${verifiedProjects} of ${total} Projects Verified • ${passedQuizzes} of ${total} Quizzes Passed`;
    }
}
