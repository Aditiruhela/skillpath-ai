/**
 * Progressive Resource Streaming, Client Cache, Request Deduplication,
 * Per-Week Retry, and Lazy Quiz Preparation Client Service.
 */

const _clientResourceCache = new Map();
const _inflightResourceStreams = new Map();
const _inflightWeekResourceRetries = new Map();
const _inflightQuizPrepMap = new Map();

function _compactScopeForRequest(plan) {
    if (!plan || !plan.scopePlan || typeof plan.scopePlan !== 'object') return null;
    const deferredTopics = Array.isArray(plan.scopePlan.deferredTopics) ? plan.scopePlan.deferredTopics : [];
    const includedScope = Array.isArray(plan.scopePlan.includedScope) ? plan.scopePlan.includedScope : [];
    const achievableOutcome = String(plan.scopePlan.achievableOutcome || '').trim();
    const depthStrategy = String(plan.scopePlan.depthStrategy || '').trim();
    if (!deferredTopics.length && !includedScope.length && !achievableOutcome && !depthStrategy) {
        return null;
    }
    return {
        achievableOutcome,
        depthStrategy,
        includedScope,
        deferredTopics
    };
}

function buildClientResourceKey(targetRole, week, planContext = null) {
    const normRole = String(targetRole || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const normTitle = String(week?.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const normSkills = (week?.focusSkills || [])
        .map(s => String(typeof s === 'string' ? s : (s?.name || s?.label || s?.id || '')).trim().toLowerCase().replace(/\s+/g, ' '))
        .filter(Boolean)
        .sort()
        .join('|');
    const diff = String(week?.difficulty || 'Intermediate').trim().toLowerCase();
    const baseKey = `${normRole}::${normSkills}::${normTitle}::${diff}`;
    const hours = planContext?.hoursPerDay;
    const deferred = Array.isArray(planContext?.scopePlan?.deferredTopics)
        ? planContext.scopePlan.deferredTopics.map(d => String(d || '').trim().toLowerCase()).filter(Boolean).sort().join('|')
        : '';
    if (!hours && !deferred) {
        return baseKey;
    }
    return `${baseKey}::${hours || ''}::${deferred}`;
}

function _applyWeekResourceResult(planId, result) {
    if (!currentPlan || currentPlan.id !== planId || !Array.isArray(currentPlan.weeks)) return false;
    const week = currentPlan.weeks.find(w => w.weekNumber === result.weekNumber);
    if (!week) return false;

    week.resourceLoading = false;
    if (result.status === 'ready' && Array.isArray(result.resources) && result.resources.length > 0) {
        week.resources = result.resources;
        week.resourceError = null;
        _clientResourceCache.set(buildClientResourceKey(currentPlan.targetRole, week, currentPlan), result.resources);
    } else {
        week.resourceError = result.error || 'Could not load curated resources for this week.';
    }
    return true;
}

async function _fetchResourceBatchFallback(requestBody, planId, onWeekUpdate) {
    const data = await apiRequest('/api/resources/batch', {
        method: 'POST',
        timeoutMs: 45000,
        body: JSON.stringify(requestBody)
    });
    (data.results || []).forEach(resItem => {
        if (_applyWeekResourceResult(planId, resItem) && typeof onWeekUpdate === 'function') {
            onWeekUpdate(resItem.weekNumber);
        }
    });
    saveActivePlanToStorage();
}

/**
 * Progressively load resources for unlocked weeks lacking curated resources.
 * Deduplicates simultaneous streams for the same plan, serves instant client-cache hits,
 * and streams each week's resources as soon as completed on the server.
 */
async function streamResourcesForPlan(plan, { onWeekUpdate, unlockedOnly = true } = {}) {
    if (!plan || !plan.id || !Array.isArray(plan.weeks)) return;

    if (_inflightResourceStreams.has(plan.id)) {
        return _inflightResourceStreams.get(plan.id);
    }

    const pendingTasks = [];
    let clientHits = 0;

    plan.weeks.forEach(week => {
        if (Array.isArray(week.resources) && week.resources.length > 0) {
            week.resourceLoading = false;
            week.resourceError = null;
            return;
        }

        const cKey = buildClientResourceKey(plan.targetRole, week, plan);
        const cached = _clientResourceCache.get(cKey);
        if (cached && cached.length > 0) {
            week.resources = cached.map(r => ({ ...r }));
            week.resourceLoading = false;
            week.resourceError = null;
            clientHits++;
            return;
        }

        if (unlockedOnly && !week.unlocked) {
            week.resourceLoading = false;
            week.resourceError = null;
            return;
        }

        week.resourceLoading = true;
        week.resourceError = null;
        pendingTasks.push({
            weekNumber: week.weekNumber,
            title: week.title,
            focusSkills: week.focusSkills || [],
            difficulty: week.difficulty || 'Intermediate',
            learningObjectives: week.learningObjectives || []
        });
    });

    if (clientHits > 0 && typeof onWeekUpdate === 'function') {
        saveActivePlanToStorage();
        onWeekUpdate();
    }

    if (pendingTasks.length === 0) return;

    if (typeof onWeekUpdate === 'function') {
        onWeekUpdate();
    }

    const requestBody = {
        planId: plan.id,
        targetRole: plan.targetRole,
        existingSkills: plan.existingSkills || [],
        hoursPerDay: plan.hoursPerDay ?? null,
        scopePlan: _compactScopeForRequest(plan),
        tasks: pendingTasks
    };

    const runPromise = (async () => {
        try {
            let token = await ensureLearnerSession(false, { timeoutMs: 30000 });
            let res = await fetchOnce(`${BACKEND_URL}/api/resources/stream`, {
                method: 'POST',
                timeoutMs: 45000,
                headers: {
                    'Content-Type': 'application/json',
                    'X-Learner-Token': token
                },
                body: JSON.stringify(requestBody)
            });

            if (res.status === 401) {
                token = await ensureLearnerSession(true, { timeoutMs: 30000 });
                res = await fetchOnce(`${BACKEND_URL}/api/resources/stream`, {
                    method: 'POST',
                    timeoutMs: 45000,
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Learner-Token': token
                    },
                    body: JSON.stringify(requestBody)
                });
            }

            if (!res.ok) {
                let errPayload = null;
                try { errPayload = await res.json(); } catch { errPayload = null; }
                throw _buildHttpApiError(res.status, errPayload);
            }

            if (res.body && typeof res.body.getReader === 'function') {
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';

                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });

                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';
                    for (const line of lines) {
                        const trimmed = line.trim();
                        if (!trimmed) continue;
                        try {
                            const chunk = JSON.parse(trimmed);
                            _applyWeekResourceResult(plan.id, chunk);
                            saveActivePlanToStorage();
                            if (typeof onWeekUpdate === 'function') onWeekUpdate(chunk.weekNumber);
                        } catch (parseErr) {
                            console.warn('Skipping malformed stream chunk:', parseErr);
                        }
                    }
                }

                if (buffer.trim()) {
                    try {
                        const tailChunk = JSON.parse(buffer.trim());
                        _applyWeekResourceResult(plan.id, tailChunk);
                        saveActivePlanToStorage();
                        if (typeof onWeekUpdate === 'function') onWeekUpdate(tailChunk.weekNumber);
                    } catch {
                        // Ignore incomplete trailing buffer
                    }
                }
            } else {
                await _fetchResourceBatchFallback(requestBody, plan.id, onWeekUpdate);
            }
        } catch (err) {
            console.warn('Stream resource error, isolating unfinished weeks:', err);
            if (currentPlan && currentPlan.id === plan.id) {
                currentPlan.weeks.forEach(w => {
                    if (w.resourceLoading) {
                        w.resourceLoading = false;
                        w.resourceError = err?.message || 'Unable to load resources right now. Retry this week.';
                    }
                });
                saveActivePlanToStorage();
                if (typeof onWeekUpdate === 'function') onWeekUpdate();
            }
        } finally {
            _inflightResourceStreams.delete(plan.id);
        }
    })();

    _inflightResourceStreams.set(plan.id, runPromise);
    return runPromise;
}

/**
 * Retry resource generation ONLY for one failed week without regenerating sibling weeks.
 */
async function retryWeekResources(weekIdx) {
    if (!currentPlan || !currentPlan.weeks?.[weekIdx]) return;
    const week = currentPlan.weeks[weekIdx];
    const inflightKey = `${currentPlan.id}:${week.weekNumber}`;
    if (_inflightWeekResourceRetries.has(inflightKey)) {
        return _inflightWeekResourceRetries.get(inflightKey);
    }

    week.resourceLoading = true;
    week.resourceError = null;
    if (typeof renderWeekCards === 'function') renderWeekCards();

    const planId = currentPlan.id;
    const promise = (async () => {
        try {
            const result = await apiRequest('/api/resources/single', {
                method: 'POST',
                timeoutMs: 40000,
                body: JSON.stringify({
                    planId,
                    targetRole: currentPlan.targetRole,
                    existingSkills: currentPlan.existingSkills || [],
                    hoursPerDay: currentPlan.hoursPerDay ?? null,
                    scopePlan: _compactScopeForRequest(currentPlan),
                    bypassCache: true,
                    task: {
                        weekNumber: week.weekNumber,
                        title: week.title,
                        focusSkills: week.focusSkills || [],
                        difficulty: week.difficulty || 'Intermediate',
                        learningObjectives: week.learningObjectives || []
                    }
                })
            });

            _applyWeekResourceResult(planId, result);
            saveActivePlanToStorage();
            if (typeof renderWeekCards === 'function') renderWeekCards();

            if (result.status === 'ready') {
                showToast(`Resources loaded for Week ${week.weekNumber}!`, 'success');
            } else {
                showToast(result.error || `Retry failed for Week ${week.weekNumber}.`, 'error');
            }
        } catch (err) {
            if (currentPlan && currentPlan.id === planId) {
                week.resourceLoading = false;
                week.resourceError = err.message || 'Retry failed. Please check backend connection.';
                saveActivePlanToStorage();
                if (typeof renderWeekCards === 'function') renderWeekCards();
            }
            showToast(err.message || 'Could not retry week resources.', 'error');
        } finally {
            _inflightWeekResourceRetries.delete(inflightKey);
        }
    })();

    _inflightWeekResourceRetries.set(inflightKey, promise);
    return promise;
}

/**
 * Lazily prepare the 10-question checkpoint quiz on the backend when unlocked or in background.
 * Single-flight guarded; captures explicit error state on failure for user retry instead of synthetic MCQs.
 */
async function prepareWeekQuizIfNeeded(planId, weekNumber) {
    if (!planId || !weekNumber) return null;
    const inflightKey = `${planId}:${weekNumber}`;
    if (_inflightQuizPrepMap.has(inflightKey)) {
        return _inflightQuizPrepMap.get(inflightKey);
    }

    const week = currentPlan && currentPlan.id === planId
        ? currentPlan.weeks?.find(w => w.weekNumber === weekNumber)
        : null;
    if (week && Array.isArray(week.quiz?.questions) && week.quiz.questions.length > 0) {
        return currentPlan;
    }

    if (week) {
        week.quizLoading = true;
        week.quizError = null;
    }

    const promise = (async () => {
        try {
            const updatedServerPlan = await apiRequest(
                `/api/plans/${encodeURIComponent(planId)}/weeks/${weekNumber}/quiz/prepare`,
                { method: 'POST', timeoutMs: 48000 }
            );
            if (currentPlan && currentPlan.id === planId) {
                const targetBefore = currentPlan.weeks?.find(w => w.weekNumber === weekNumber);
                const shouldRenderQuizUi = Boolean(
                    targetBefore?.unlocked && targetBefore?.resourceCompleted && targetBefore?.projectVerified
                );
                currentPlan = mergeAuthoritativeServerPlan(updatedServerPlan, currentPlan);
                const targetAfter = currentPlan.weeks?.find(w => w.weekNumber === weekNumber);
                if (targetAfter) {
                    targetAfter.quizError = null;
                    targetAfter.quizLoading = false;
                }
                saveActivePlanToStorage();
                if (shouldRenderQuizUi && typeof renderWeekCards === 'function') {
                    renderWeekCards();
                }
            }
            return updatedServerPlan;
        } catch (err) {
            if (currentPlan && currentPlan.id === planId) {
                const targetW = currentPlan.weeks?.find(w => w.weekNumber === weekNumber);
                if (targetW) {
                    targetW.quizLoading = false;
                    targetW.quizError = err.message || 'Could not generate checkpoint quiz right now.';
                    if (targetW.unlocked && targetW.resourceCompleted && targetW.projectVerified && typeof renderWeekCards === 'function') {
                        renderWeekCards();
                    }
                }
            }
            return null;
        } finally {
            _inflightQuizPrepMap.delete(inflightKey);
        }
    })();

    _inflightQuizPrepMap.set(inflightKey, promise);
    return promise;
}

function retryWeekQuiz(weekIdx) {
    if (!currentPlan || !currentPlan.weeks?.[weekIdx]) return;
    const week = currentPlan.weeks[weekIdx];
    week.quizError = null;
    week.quizLoading = true;
    if (typeof renderWeekCards === 'function') renderWeekCards();
    return prepareWeekQuizIfNeeded(currentPlan.id, week.weekNumber);
}
