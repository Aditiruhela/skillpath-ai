/**
 * Study roadmap generation service (Gemini AI),
 * server-authoritative roadmap state syncing, cached AI skill canonicalization,
 * GitHub audit API wrappers, and localStorage caching.
 */

async function canonicalizeSkillsOnBackend(rawSkills, targetSkills = [], targetRole = '', requestOptions = {}) {
    try {
        return await apiRequest('/api/skills/canonicalize', {
            method: 'POST',
            timeoutMs: requestOptions.timeoutMs ?? 22000,
            body: JSON.stringify({
                rawSkills: Array.isArray(rawSkills) ? rawSkills : [],
                targetSkills: Array.isArray(targetSkills) ? targetSkills : [],
                targetRole: targetRole || ''
            })
        });
    } catch (err) {
        console.warn('Skill canonicalization deferred:', err);
        return {
            skills: typeof parseSkillList === 'function' ? parseSkillList(rawSkills) : [],
            aliasGroups: {},
            aiResolved: false
        };
    }
}

function computeClientLearningBudget(durationWeeks, hoursPerDay = 2) {
    const weeks = Math.max(1, Math.min(24, Number(durationWeeks) || 6));
    const daily = Math.max(0.5, Math.min(16, Number(hoursPerDay) || 2));
    const weeklyHoursBudget = Math.round(daily * 7 * 10) / 10;
    const totalBudgetHours = Math.round(weeklyHoursBudget * weeks * 10) / 10;
    return {
        durationWeeks: weeks,
        hoursPerDay: Math.round(daily * 100) / 100,
        weeklyHoursBudget,
        totalBudgetHours
    };
}

function validateClientRoadmapStructure(plan, expectedWeeks) {
    const weeks = Array.isArray(plan?.weeks) ? plan.weeks : [];
    if (weeks.length === 0 || (expectedWeeks && weeks.length !== expectedWeeks)) {
        const err = new Error(`Expected a ${expectedWeeks}-week roadmap, but received ${weeks.length} weeks. Please Retry.`);
        err.retryable = true;
        throw err;
    }

    const seenSignatures = new Set();
    weeks.forEach((w, idx) => {
        const title = String(w?.title || '').trim();
        const miniProject = String(w?.miniProject || '').trim();
        const focusSkills = Array.isArray(w?.focusSkills) ? w.focusSkills : [];
        if (!title || !miniProject || focusSkills.length === 0) {
            const err = new Error(`Week ${idx + 1} of generated roadmap is incomplete. Please Retry.`);
            err.retryable = true;
            throw err;
        }
        const focusSig = focusSkills
            .map(s => String(s?.normalizedKey || s?.id || s?.name || s || '').trim().toLowerCase())
            .filter(Boolean)
            .sort()
            .join('|');
        const sig = `${title.toLowerCase()}::${focusSig}`;
        if (seenSignatures.has(sig)) {
            const err = new Error(`Generated roadmap duplicated topic "${title}". Please Retry.`);
            err.retryable = true;
            throw err;
        }
        seenSignatures.add(sig);
    });
}

async function fetchStudyPlanFromGemini(targetRole, existingSkillsInput, missingSkillsInput, durationWeeks, canonicalAliasMap = null, requestOptions = {}) {
    const existingStructured = typeof parseSkillList === 'function'
        ? parseSkillList(existingSkillsInput || [], canonicalAliasMap)
        : [];
    const missingStructured = typeof parseSkillList === 'function'
        ? parseSkillList(missingSkillsInput || [], canonicalAliasMap)
            .filter(item => typeof skillsMatch !== 'function' || !skillsMatch(item, existingStructured, canonicalAliasMap))
        : [];

    const existingNames = existingStructured.map(s => s.name);
    const budget = computeClientLearningBudget(durationWeeks, requestOptions.hoursPerDay);

    const systemPrompt = `You are a Principal Engineering Career Strategist and Curriculum Architect.
Design a dynamic, budget-aware ${budget.durationWeeks}-week study roadmap strictly calibrated to target "${targetRole}" within ~${budget.weeklyHoursBudget} hours/week (~${budget.totalBudgetHours} total study hours across ${budget.durationWeeks} weeks).

CRITICAL RULES:
1. CANDIDATE'S ALREADY-KNOWN SKILLS: ${JSON.stringify(existingNames)}
   - NEVER schedule weeks teaching skills the candidate already knows or their basics.
   - Reallocate saved budget toward prerequisites, missing gaps, or deeper practical application.
2. DYNAMIC SCOPE PLANNING BEFORE WEEKLY MODULES (populate scopePlan FIRST):
   - Assess target breadth against the ~${budget.totalBudgetHours}h study budget without relying on fixed topic templates.
   - Determine prerequisite dependencies dynamically (dependencyOrder) so foundations precede dependent topics.
   - If the requested goal is broader than the time budget allows, prioritize prerequisites -> core high-leverage foundations -> practical milestone (includedScope), explicitly deferring lower-priority or advanced concepts into deferredTopics.
   - Do NOT squeeze an entire multi-month/year field into unrealistic mastery; set achievableOutcome to start with "By the end of this roadmap, you should be able to ..." describing realistic capabilities achievable within ${budget.totalBudgetHours}h.
   - Shorter vs longer durations or higher vs lower daily study hours must adapt scope breadth, topic depth, reinforcement, and project sophistication—never copy, pad, truncate, or lower quality.
3. STRUCTURED SKILL OBJECTS:
   - Return skills strictly as separate structured objects { "id": "normalized-id", "name": "Human-Readable Name" }.
   - ONE logical skill = ONE object. NEVER merge distinct skills into one string (never "html css" or combined names unless one true concept).
4. WEEKLY PROGRESSION & ALIGNMENT:
   - Output EXACTLY ${budget.durationWeeks} sequential weeks (1..${budget.durationWeeks}) with distinct non-empty titles, realistic depthLevel progression labels, explicit prerequisiteSkills covered earlier or already known, estimatedHours calibrated near ~${budget.weeklyHoursBudget} hrs/week, and concrete miniProject specifications (2-3 sentences) using ONLY skills taught up through that week (never reference deferredTopics).
5. OUTPUT EFFICIENCY:
   - Keep descriptions crisp and concise. Do NOT include learning resources or checkpoint quizzes here; those load lazily after roadmap creation.`;

    const userPrompt = `Target Career Role / Learning Goal: "${targetRole}"
Duration: ${budget.durationWeeks} Weeks
Daily Study Time: ${budget.hoursPerDay} hours/day (~${budget.weeklyHoursBudget} hrs/week, ~${budget.totalBudgetHours} total hours budget)
Already Known Skills: ${JSON.stringify(existingStructured.map(s => ({ id: s.id, name: s.name })))}
Skill Gaps To Bridge: ${JSON.stringify(missingStructured.map(s => ({ id: s.id, name: s.name })))}

First compute scopePlan (realistic scope boundary, dependencyOrder, includedScope, deferredTopics, achievableOutcome), then generate the exact ${budget.durationWeeks}-week roadmap skeleton.`;

    const skillObjectSchema = {
        type: 'OBJECT',
        properties: {
            id: { type: 'STRING' },
            name: { type: 'STRING' }
        },
        required: ['id', 'name']
    };

    const scopePlanSchema = {
        type: 'OBJECT',
        properties: {
            startingContext: { type: 'STRING' },
            breadthAssessment: { type: 'STRING' },
            depthStrategy: { type: 'STRING' },
            dependencyOrder: { type: 'ARRAY', items: { type: 'STRING' } },
            includedScope: { type: 'ARRAY', items: { type: 'STRING' } },
            deferredTopics: { type: 'ARRAY', items: { type: 'STRING' } },
            achievableOutcome: { type: 'STRING' },
            assumptions: { type: 'ARRAY', items: { type: 'STRING' } }
        },
        required: [
            'startingContext',
            'breadthAssessment',
            'depthStrategy',
            'dependencyOrder',
            'includedScope',
            'deferredTopics',
            'achievableOutcome'
        ]
    };

    const payload = {
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: 'minimal' },
            temperature: 0.2,
            responseSchema: {
                type: 'OBJECT',
                properties: {
                    targetRole: { type: 'STRING' },
                    planTrack: { type: 'STRING' },
                    scopePlan: scopePlanSchema,
                    summary: { type: 'STRING' },
                    existingSkills: { type: 'ARRAY', items: skillObjectSchema },
                    missingSkills: { type: 'ARRAY', items: skillObjectSchema },
                    totalWeeks: { type: 'NUMBER' },
                    weeks: {
                        type: 'ARRAY',
                        items: {
                            type: 'OBJECT',
                            properties: {
                                weekNumber: { type: 'NUMBER' },
                                focusSkills: { type: 'ARRAY', items: skillObjectSchema },
                                depthLevel: { type: 'STRING' },
                                prerequisiteSkills: { type: 'ARRAY', items: { type: 'STRING' } },
                                title: { type: 'STRING' },
                                description: { type: 'STRING' },
                                learningObjectives: { type: 'ARRAY', items: { type: 'STRING' } },
                                estimatedHours: { type: 'STRING' },
                                miniProject: { type: 'STRING' }
                            },
                            required: [
                                'weekNumber',
                                'focusSkills',
                                'depthLevel',
                                'prerequisiteSkills',
                                'title',
                                'description',
                                'learningObjectives',
                                'estimatedHours',
                                'miniProject'
                            ]
                        }
                    }
                },
                required: ['targetRole', 'scopePlan', 'summary', 'weeks']
            }
        }
    };

    const parsed = await callGeminiApi(payload, systemPrompt, {
        timeoutMs: requestOptions.timeoutMs ?? (typeof CONFIG !== 'undefined' ? CONFIG.TIMEOUT_MS : 90000),
        signal: requestOptions.signal
    });
    const savedHideKnown = typeof getHideKnownPreference === 'function' ? getHideKnownPreference() : false;

    const finalExisting = typeof parseSkillList === 'function'
        ? parseSkillList(existingStructured.length ? existingStructured : (parsed.existingSkills || []), canonicalAliasMap)
        : (parsed.existingSkills || []);

    const finalMissingRaw = (Array.isArray(parsed.missingSkills) && parsed.missingSkills.length > 0)
        ? parsed.missingSkills
        : missingStructured;
    const finalMissing = typeof parseSkillList === 'function'
        ? parseSkillList(finalMissingRaw, canonicalAliasMap)
            .filter(item => typeof skillsMatch !== 'function' || !skillsMatch(item, finalExisting, canonicalAliasMap))
        : finalMissingRaw;

    parsed.createdAt = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    parsed.id = 'plan_' + Date.now();
    parsed.targetRole = targetRole;
    parsed.planTrack = parsed.planTrack || (finalMissing.length > 0 ? 'Personalized Skill-Gap Track' : 'Advanced Specialization Track');
    parsed.requestedDurationWeeks = budget.durationWeeks;
    parsed.hoursPerDay = budget.hoursPerDay;
    parsed.totalBudgetHours = budget.totalBudgetHours;
    parsed.learningBudget = budget;
    parsed.scopePlan = {
        targetGoal: targetRole,
        startingContext: parsed.scopePlan?.startingContext || '',
        requestedDurationWeeks: budget.durationWeeks,
        hoursPerDay: budget.hoursPerDay,
        totalBudgetHours: budget.totalBudgetHours,
        breadthAssessment: parsed.scopePlan?.breadthAssessment || '',
        depthStrategy: parsed.scopePlan?.depthStrategy || '',
        dependencyOrder: Array.isArray(parsed.scopePlan?.dependencyOrder) ? parsed.scopePlan.dependencyOrder : [],
        includedScope: Array.isArray(parsed.scopePlan?.includedScope) ? parsed.scopePlan.includedScope : [],
        deferredTopics: Array.isArray(parsed.scopePlan?.deferredTopics) ? parsed.scopePlan.deferredTopics : [],
        achievableOutcome: parsed.scopePlan?.achievableOutcome || parsed.summary || '',
        assumptions: Array.isArray(parsed.scopePlan?.assumptions) ? parsed.scopePlan.assumptions : []
    };
    parsed.existingSkills = finalExisting;
    parsed.missingSkills = finalMissing;
    parsed.canonicalAliasMap = canonicalAliasMap || {};
    parsed.hideKnown = savedHideKnown;
    parsed.weeks = (parsed.weeks || []).map((w, idx) => ({
        ...w,
        weekNumber: idx + 1,
        depthLevel: w.depthLevel || '',
        prerequisiteSkills: Array.isArray(w.prerequisiteSkills) ? w.prerequisiteSkills : [],
        focusSkills: typeof parseSkillList === 'function' ? parseSkillList(w.focusSkills || [], canonicalAliasMap) : (w.focusSkills || []),
        resources: [],
        resourceLoading: idx === 0,
        resourceError: null,
        quiz: { questions: [] },
        unlocked: idx === 0,
        selectedResourceIndex: 0,
        resourceCompleted: false,
        projectStatus: 'NOT_SUBMITTED',
        projectVerified: false,
        miniProjectSubmission: '',
        miniProjectSubmitted: false,
        quizPassed: false,
        quizScore: null,
        userAnswers: new Array(10).fill(-1),
        expanded: idx === 0,
        objectivesCompleted: new Array(w.learningObjectives ? w.learningObjectives.length : 3).fill(false)
    }));

    validateClientRoadmapStructure(parsed, budget.durationWeeks);
    return parsed;
}

/* ==========================================================================
   Server-Authoritative Plan & Audit API Helpers
   ========================================================================== */

function mergeAuthoritativeServerPlan(serverPlan, localPlan = null) {
    if (!serverPlan) return localPlan;
    const localWeekByNum = new Map();
    if (localPlan && Array.isArray(localPlan.weeks)) {
        localPlan.weeks.forEach(w => {
            localWeekByNum.set(w.weekNumber, w);
        });
    }

    const merged = {
        ...serverPlan,
        canonicalAliasMap: localPlan?.canonicalAliasMap || serverPlan?.canonicalAliasMap || {},
        weeks: (serverPlan.weeks || []).map((w, idx) => {
            const localWeek = localWeekByNum.get(w.weekNumber);
            const wasExpanded = localWeek !== undefined
                ? !!localWeek.expanded
                : (idx === 0 || (w.unlocked && !w.quizPassed));
            const resources = (Array.isArray(w.resources) && w.resources.length > 0)
                ? w.resources
                : (localWeek?.resources || []);
            return {
                ...w,
                resources,
                resourceLoading: Boolean(localWeek?.resourceLoading && resources.length === 0),
                resourceError: resources.length > 0 ? null : (localWeek?.resourceError || null),
                quizLoading: Boolean(localWeek?.quizLoading && !(w.quiz?.questions?.length)),
                expanded: w.unlocked ? wasExpanded : false
            };
        })
    };
    return merged;
}

async function registerPlanOnBackend(plan) {
    const payload = {
        id: plan.id,
        targetRole: plan.targetRole,
        planTrack: plan.planTrack,
        summary: plan.summary,
        existingSkills: plan.existingSkills || [],
        missingSkills: plan.missingSkills || [],
        hideKnown: typeof plan.hideKnown === 'boolean'
            ? plan.hideKnown
            : (typeof getHideKnownPreference === 'function' ? getHideKnownPreference() : false),
        requestedDurationWeeks: plan.requestedDurationWeeks || (plan.weeks || []).length,
        hoursPerDay: plan.hoursPerDay ?? null,
        totalBudgetHours: plan.totalBudgetHours ?? null,
        scopePlan: plan.scopePlan || null,
        createdAt: plan.createdAt,
        weeks: (plan.weeks || []).map(w => ({
            weekNumber: w.weekNumber,
            focusSkills: w.focusSkills || [],
            depthLevel: w.depthLevel || '',
            prerequisiteSkills: Array.isArray(w.prerequisiteSkills) ? w.prerequisiteSkills : [],
            title: w.title,
            description: w.description || '',
            learningObjectives: w.learningObjectives || [],
            resources: w.resources || [],
            estimatedHours: w.estimatedHours || '6-8 hrs/week',
            miniProject: w.miniProject,
            projectSpec: w.projectSpec || null,
            quiz: w.quiz || { questions: [] }
        }))
    };

    const serverPlan = await apiRequest('/api/plans/register', {
        method: 'POST',
        timeoutMs: 25000,
        body: JSON.stringify(payload)
    });
    return mergeAuthoritativeServerPlan(serverPlan, plan);
}

async function fetchAuthoritativePlan(planId, localPlan = null) {
    const serverPlan = await apiRequest(`/api/plans/${encodeURIComponent(planId)}`, {
        method: 'GET'
    });
    return mergeAuthoritativeServerPlan(serverPlan, localPlan);
}

async function syncWeekResourceOnBackend(planId, weekNumber, payload) {
    return apiRequest(`/api/plans/${encodeURIComponent(planId)}/weeks/${weekNumber}/resource`, {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

async function syncHideKnownOnBackend(planId, hideKnown) {
    return apiRequest(`/api/plans/${encodeURIComponent(planId)}/hide-known`, {
        method: 'PATCH',
        body: JSON.stringify({ hideKnown: !!hideKnown })
    });
}

async function addSkillWeekOnBackend(planId, skillName, questions) {
    return apiRequest(`/api/plans/${encodeURIComponent(planId)}/weeks/add`, {
        method: 'POST',
        body: JSON.stringify({ skillName, questions })
    });
}

async function submitProjectForAuditApi(planId, weekNumber, repoUrl) {
    return apiRequest(`/api/plans/${encodeURIComponent(planId)}/weeks/${weekNumber}/project/submit`, {
        method: 'POST',
        body: JSON.stringify({ repoUrl })
    });
}

async function fetchSubmissionStatusApi(submissionId) {
    return apiRequest(`/api/submissions/${encodeURIComponent(submissionId)}`, {
        method: 'GET'
    });
}

async function submitWeekQuizApi(planId, weekNumber, userAnswers) {
    return apiRequest(`/api/plans/${encodeURIComponent(planId)}/weeks/${weekNumber}/quiz/submit`, {
        method: 'POST',
        body: JSON.stringify({ userAnswers })
    });
}

async function refreshWeekQuizApi(planId, weekNumber, questions) {
    return apiRequest(`/api/plans/${encodeURIComponent(planId)}/weeks/${weekNumber}/quiz/refresh`, {
        method: 'POST',
        body: JSON.stringify({ questions })
    });
}

async function submitReviewIssueReportApi(payload) {
    return apiRequest('/api/reports', {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

async function fetchReviewIssueReportsApi(planId = null) {
    const qs = planId ? `?planId=${encodeURIComponent(planId)}` : '';
    return apiRequest(`/api/reports${qs}`, { method: 'GET' });
}

/* ==========================================================================
   Persistence & Sync Helpers
   ========================================================================== */

function saveActivePlanToStorage() {
    if (!currentPlan) return;
    Storage.set(CONFIG.STORAGE_KEYS.ACTIVE_PLAN, currentPlan);
    saveCurrentPlanToLocal(true);
}

async function hydratePlanFromServer(localPlan) {
    if (!localPlan || !localPlan.id) return localPlan;
    try {
        const serverPlan = await fetchAuthoritativePlan(localPlan.id, localPlan);
        return serverPlan;
    } catch (err) {
        if (err.status === 404) {
            try {
                return await registerPlanOnBackend(localPlan);
            } catch (regErr) {
                console.warn('Could not register legacy plan on server:', regErr);
            }
        } else {
            console.warn('Server plan sync failed:', err);
        }
        return localPlan;
    }
}

async function loadActivePlanFromStorage() {
    const saved = Storage.get(CONFIG.STORAGE_KEYS.ACTIVE_PLAN);
    if (!saved) return;

    currentPlan = saved;
    if (typeof renderStudyPlan === 'function') {
        renderStudyPlan(currentPlan);
    }

    const synced = await hydratePlanFromServer(saved);
    if (synced) {
        currentPlan = synced;
        if (typeof setHideKnownPreference === 'function' && typeof currentPlan.hideKnown === 'boolean') {
            setHideKnownPreference(currentPlan.hideKnown);
        }
        saveActivePlanToStorage();
        if (typeof renderStudyPlan === 'function') {
            renderStudyPlan(currentPlan);
        }
        if (typeof resumeActiveAuditPollers === 'function') {
            resumeActiveAuditPollers();
        }
        if (typeof streamResourcesForPlan === 'function') {
            const hasEmptyUnlockedResources = (currentPlan.weeks || []).some(
                w => w.unlocked && (!Array.isArray(w.resources) || w.resources.length === 0)
            );
            if (hasEmptyUnlockedResources) {
                streamResourcesForPlan(currentPlan, {
                    unlockedOnly: true,
                    onWeekUpdate: () => {
                        if (typeof renderWeekCards === 'function') renderWeekCards();
                    }
                });
            }
        }
    }
}

function saveCurrentPlanToLocal(silent = false) {
    if (!currentPlan) return;
    const savedPlans = getSavedPlansList();
    const index = savedPlans.findIndex(p => p.id === currentPlan.id);
    if (index >= 0) savedPlans[index] = currentPlan;
    else savedPlans.unshift(currentPlan);

    Storage.set(CONFIG.STORAGE_KEYS.SAVED_PLANS, savedPlans);
    if (typeof updateSavedCountBadge === 'function') updateSavedCountBadge(savedPlans);
    if (!silent) showToast(`Saved study plan for ${currentPlan.targetRole}!`, 'success');
}

function getSavedPlansList() {
    return Storage.get(CONFIG.STORAGE_KEYS.SAVED_PLANS, []);
}

function exportPlanMarkdown() {
    if (!currentPlan) return;
    let md = `# SkillPath AI Study Plan: ${currentPlan.targetRole}\n\n`;
    md += `**Summary:** ${currentPlan.summary}\n\n`;
    if (currentPlan.hoursPerDay && currentPlan.totalBudgetHours) {
        md += `**Study Budget:** ${currentPlan.weeks?.length || currentPlan.totalWeeks} weeks · ${currentPlan.hoursPerDay} hrs/day (~${currentPlan.totalBudgetHours} total hours)\n\n`;
    }
    if (currentPlan.scopePlan?.achievableOutcome) {
        md += `**Achievable Outcome:** ${currentPlan.scopePlan.achievableOutcome}\n\n`;
    }
    if (Array.isArray(currentPlan.scopePlan?.deferredTopics) && currentPlan.scopePlan.deferredTopics.length > 0) {
        md += `**Deferred Beyond Current Scope:** ${currentPlan.scopePlan.deferredTopics.join(', ')}\n\n`;
    }
    currentPlan.weeks.forEach(w => {
        md += `### Week ${w.weekNumber}: ${w.title}${w.depthLevel ? ` (${w.depthLevel})` : ''}\n`;
        md += `- **Project Verification:** ${w.projectVerified ? 'Verified ✓' : (w.projectStatus || 'Not Submitted')}\n`;
        md += `- **Quiz Status:** ${w.quizPassed ? 'Verified Passed' : 'Pending/Locked'}\n`;
        md += `- **Description:** ${w.description}\n`;
        md += `- **Mini Project:** ${w.miniProject}\n\n`;
    });

    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentPlan.targetRole.replace(/\s+/g, '_')}_Study_Plan.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported study plan as Markdown!', 'success');
}
