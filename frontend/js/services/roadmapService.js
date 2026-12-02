/**
 * Study roadmap generation service (Gemini AI),
 * server-authoritative roadmap state syncing, cached AI skill canonicalization,
 * GitHub audit API wrappers, and localStorage caching.
 */

async function canonicalizeSkillsOnBackend(rawSkills, targetSkills = [], targetRole = '') {
    try {
        return await apiRequest('/api/skills/canonicalize', {
            method: 'POST',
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

async function fetchStudyPlanFromGemini(targetRole, existingSkillsInput, missingSkillsInput, durationWeeks, canonicalAliasMap = null) {
    const existingStructured = typeof parseSkillList === 'function'
        ? parseSkillList(existingSkillsInput || [], canonicalAliasMap)
        : [];
    const missingStructured = typeof parseSkillList === 'function'
        ? parseSkillList(missingSkillsInput || [], canonicalAliasMap)
            .filter(item => typeof skillsMatch !== 'function' || !skillsMatch(item, existingStructured, canonicalAliasMap))
        : [];

    const existingNames = existingStructured.map(s => s.name);

    const systemPrompt = `You are a Principal Engineering Career Strategist and Curriculum Architect.
Generate a focused, personalized ${durationWeeks}-week study roadmap strictly aligned with the target role "${targetRole}".

CRITICAL RULES:
1. CANDIDATE'S ALREADY-KNOWN SKILLS: ${JSON.stringify(existingNames)}
   - NEVER include weeks teaching skills the candidate already knows or their basics.
2. STRUCTURED SKILL OBJECTS:
   - Return skills strictly as separate structured objects { "id": "normalized-id", "name": "Human-Readable Name", "aliases": [] }.
   - ONE logical skill = ONE object. NEVER merge distinct skills into one string (never "html css" or combined names unless one true concept).
   - Assign matching canonical \`id\` values when a skill corresponds to an existing/missing skill above.
3. PERSISTED PROJECT SPECIFICATION:
   - Each week must define \`miniProject\` (summary string) AND structured \`projectSpec\` with concrete \`title\`, \`description\`, \`objectives\`, \`technicalRequirements\`, \`expectedFilePatterns\`, \`requiredFeatures\` (each with \`id\`, \`title\`, \`description\`, \`category\`, realistic code \`signals\`, \`critical\`), and \`acceptanceCriteria\`.
   - Project audit checks evaluate the submitted repository directly against THIS persisted \`projectSpec\`.
4. OUTPUT EFFICIENCY:
   - Do NOT include learning resources or checkpoint quizzes here; those load asynchronously in parallel after roadmap creation.`;

    const userPrompt = `Target Career Role: "${targetRole}"
Duration: ${durationWeeks} Weeks
Already Known Skills: ${JSON.stringify(existingStructured.map(s => ({ id: s.id, name: s.name })))}
Skill Gaps To Bridge: ${JSON.stringify(missingStructured.map(s => ({ id: s.id, name: s.name })))}

Generate the ${durationWeeks}-week roadmap skeleton with structured skills and projectSpec acceptance criteria.`;

    const skillObjectSchema = {
        type: 'OBJECT',
        properties: {
            id: { type: 'STRING' },
            name: { type: 'STRING' },
            aliases: { type: 'ARRAY', items: { type: 'STRING' } }
        },
        required: ['id', 'name']
    };

    const payload = {
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: {
                type: 'OBJECT',
                properties: {
                    targetRole: { type: 'STRING' },
                    planTrack: { type: 'STRING' },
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
                                title: { type: 'STRING' },
                                description: { type: 'STRING' },
                                learningObjectives: { type: 'ARRAY', items: { type: 'STRING' } },
                                estimatedHours: { type: 'STRING' },
                                miniProject: { type: 'STRING' },
                                projectSpec: {
                                    type: 'OBJECT',
                                    properties: {
                                        title: { type: 'STRING' },
                                        description: { type: 'STRING' },
                                        objectives: { type: 'ARRAY', items: { type: 'STRING' } },
                                        technicalRequirements: { type: 'ARRAY', items: { type: 'STRING' } },
                                        expectedFilePatterns: { type: 'ARRAY', items: { type: 'STRING' } },
                                        acceptanceCriteria: { type: 'ARRAY', items: { type: 'STRING' } },
                                        requiredFeatures: {
                                            type: 'ARRAY',
                                            items: {
                                                type: 'OBJECT',
                                                properties: {
                                                    id: { type: 'STRING' },
                                                    title: { type: 'STRING' },
                                                    description: { type: 'STRING' },
                                                    category: { type: 'STRING' },
                                                    signals: { type: 'ARRAY', items: { type: 'STRING' } },
                                                    critical: { type: 'BOOLEAN' }
                                                },
                                                required: ['id', 'title', 'description', 'signals', 'critical']
                                            }
                                        }
                                    },
                                    required: ['title', 'description', 'technicalRequirements', 'acceptanceCriteria', 'requiredFeatures']
                                }
                            },
                            required: ['weekNumber', 'focusSkills', 'title', 'description', 'learningObjectives', 'estimatedHours', 'miniProject']
                        }
                    }
                },
                required: ['targetRole', 'summary', 'weeks']
            }
        }
    };

    const parsed = await callGeminiApi(payload, systemPrompt);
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
    parsed.existingSkills = finalExisting;
    parsed.missingSkills = finalMissing;
    parsed.canonicalAliasMap = canonicalAliasMap || {};
    parsed.hideKnown = savedHideKnown;
    parsed.weeks = (parsed.weeks || []).map((w, idx) => ({
        ...w,
        focusSkills: typeof parseSkillList === 'function' ? parseSkillList(w.focusSkills || [], canonicalAliasMap) : (w.focusSkills || []),
        resources: [],
        resourceLoading: true,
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
        createdAt: plan.createdAt,
        weeks: (plan.weeks || []).map(w => ({
            weekNumber: w.weekNumber,
            focusSkills: w.focusSkills || [],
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
            const hasEmptyResources = (currentPlan.weeks || []).some(
                w => !Array.isArray(w.resources) || w.resources.length === 0
            );
            if (hasEmptyResources) {
                streamResourcesForPlan(currentPlan, {
                    onWeekUpdate: () => {
                        if (typeof renderWeekCards === 'function') renderWeekCards();
                    }
                });
            }
        }
        if (typeof prepareWeekQuizIfNeeded === 'function') {
            const firstUnlockedNeedingQuiz = (currentPlan.weeks || []).find(
                w => w.unlocked && (!Array.isArray(w.quiz?.questions) || w.quiz.questions.length === 0)
            );
            if (firstUnlockedNeedingQuiz) {
                prepareWeekQuizIfNeeded(currentPlan.id, firstUnlockedNeedingQuiz.weekNumber);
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
    currentPlan.weeks.forEach(w => {
        md += `### Week ${w.weekNumber}: ${w.title}\n`;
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
