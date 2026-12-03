/**
 * Client-side PDF/TXT resume parsing, AI career matching, and editable skill chips.
 */

if (typeof pdfjsLib !== 'undefined' && pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

function handleDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    const zone = document.getElementById('resumeDropzone');
    if (zone) zone.classList.add('drag-over');
}

function handleDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    const zone = document.getElementById('resumeDropzone');
    if (zone) zone.classList.remove('drag-over');
}

function handleFileDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    const zone = document.getElementById('resumeDropzone');
    if (zone) zone.classList.remove('drag-over');

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        processUploadedFile(e.dataTransfer.files[0]);
    }
}

async function handleResumeFileUpload(event) {
    const file = event.target.files?.[0];
    if (file) processUploadedFile(file);
}

async function processUploadedFile(file) {
    if (!file) return;

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isTxt = file.type === 'text/plain' || file.name.toLowerCase().endsWith('.txt');

    if (!isPdf && !isTxt) {
        showToast('Please upload a valid PDF (.pdf) or Text (.txt) file.', 'error');
        return;
    }

    currentUploadedFile = file;

    const fileNameEl = document.getElementById('attachedFileName');
    const fileSizeEl = document.getElementById('attachedFileSize');
    if (fileNameEl) fileNameEl.innerText = file.name;
    if (fileSizeEl) fileSizeEl.innerText = `${(file.size / 1024).toFixed(1)} KB`;

    const iconContainer = document.getElementById('fileTypeIconContainer');
    if (iconContainer) {
        if (isPdf) {
            iconContainer.className = 'w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-300 flex items-center justify-center text-lg flex-shrink-0';
            iconContainer.innerHTML = '<i class="fa-solid fa-file-pdf"></i>';
        } else {
            iconContainer.className = 'w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-600 dark:text-amber-300 flex items-center justify-center text-lg flex-shrink-0';
            iconContainer.innerHTML = '<i class="fa-solid fa-file-lines"></i>';
        }
    }

    const statusEl = document.getElementById('pdfExtractStatus');
    const badgeEl = document.getElementById('extractionStatusBadge');
    const errorEl = document.getElementById('resumeErrorBanner');
    if (errorEl) errorEl.classList.add('hidden');
    if (statusEl) {
        statusEl.classList.remove('hidden');
        statusEl.innerHTML = `<i class="fa-solid fa-spinner animate-spin"></i> Extracting text from ${isPdf ? 'PDF' : 'file'}...`;
    }

    try {
        let fullText = '';
        if (isPdf) {
            const arrayBuffer = await file.arrayBuffer();
            const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
            const pageIndices = Array.from({ length: pdf.numPages }, (_, i) => i + 1);
            const pagesText = await Promise.all(
                pageIndices.map(async (pageNum) => {
                    const page = await pdf.getPage(pageNum);
                    const textContent = await page.getTextContent();
                    return textContent.items.map(item => item.str).join(' ');
                })
            );
            fullText = pagesText.join('\n');
            if (typeof pdf.destroy === 'function') pdf.destroy();
        } else {
            fullText = await file.text();
        }

        const resumeTextarea = document.getElementById('resumeText');
        if (resumeTextarea) resumeTextarea.value = fullText.trim();
        document.getElementById('resumeDropzone')?.classList.add('hidden');
        document.getElementById('attachedFileCard')?.classList.remove('hidden');
        if (badgeEl) {
            badgeEl.innerHTML = '<i class="fa-solid fa-circle-check"></i> Text Extracted';
            badgeEl.className = 'text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 flex items-center gap-1';
        }

        showToast(`Extracted resume text from ${file.name}!`, 'success');
        analyzeResumeWithAI();
    } catch (err) {
        console.warn('File parsing error:', err);
        if (errorEl) {
            errorEl.textContent = 'Could not extract text automatically. You can paste your resume text below and analyze it.';
            errorEl.classList.remove('hidden');
        }
        document.getElementById('attachedFileCard')?.classList.remove('hidden');
        document.getElementById('extractedTextContainer')?.classList.remove('hidden');
        showToast('Could not parse file automatically. Please paste raw text instead.', 'error');
    } finally {
        if (statusEl) statusEl.classList.add('hidden');
    }
}

function removeUploadedFile() {
    currentUploadedFile = null;
    extractedResumeSkills = [];
    const resumeText = document.getElementById('resumeText');
    const fileInput = document.getElementById('resumeFileInput');
    if (resumeText) resumeText.value = '';
    if (fileInput) fileInput.value = '';
    document.getElementById('attachedFileCard')?.classList.add('hidden');
    document.getElementById('resumeDropzone')?.classList.remove('hidden');
    document.getElementById('resumeInsightsCard')?.classList.add('hidden');
    document.getElementById('resumeErrorBanner')?.classList.add('hidden');

    const existingInput = document.getElementById('existingSkills');
    const missingInput = document.getElementById('missingSkills');
    if (existingInput) existingInput.value = '';
    if (missingInput) missingInput.value = '';

    if (typeof renderGapAnalysisPanel === 'function') renderGapAnalysisPanel();
    showToast('Resume file removed.', 'info');
}

function toggleExtractedTextPreview() {
    const container = document.getElementById('extractedTextContainer');
    const label = document.getElementById('previewTextBtnLabel');
    if (!container || !label) return;
    const isHidden = container.classList.contains('hidden');

    if (isHidden) {
        container.classList.remove('hidden');
        label.innerText = 'Hide Extracted Text';
    } else {
        container.classList.add('hidden');
        label.innerText = 'View Extracted Text';
    }
}

async function analyzeResumeWithAI() {
    const text = document.getElementById('resumeText')?.value.trim() || '';
    if (!text) {
        showToast('Please upload a resume file or paste text first.', 'error');
        return;
    }

    const btn = document.getElementById('analyzeResumeBtn');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner animate-spin"></i> <span>Analyzing Experience...</span>';
    }

    try {
        const systemPrompt = `You are a Principal AI Career Strategist and Senior Technical Recruiter.
Analyze the provided resume text thoroughly:
1. Determine the single HIGHEST matching job role for this candidate based on their demonstrated skills, projects, and work experience.
2. Estimate the match confidence percentage (e.g. "88%").
3. Provide 2-3 alternative job roles that closely match their background, along with structured missing skills for each alternative.
4. Extract all verified explicit skills they currently possess as separate structured items ({ "id": "normalized-slug", "name": "Readable Display Name", "aliases": [] }).
   CRITICAL RULE: NEVER combine separate skills into one item (never output "HTML/CSS" or "html css"—output two distinct items). Always preserve multi-word skill names intact.
5. Identify critical missing skill gaps as separate structured { "id": "...", "name": "..." } items.
6. Provide a concise 1-2 sentence explanation of why this role is their best match.`;

        const payload = {
            contents: [{ role: 'user', parts: [{ text: `Resume Text:\n${text}` }] }],
            generationConfig: {
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingLevel: 'minimal' },
                temperature: 0.1,
                responseSchema: {
                    type: 'OBJECT',
                    properties: {
                        topMatchingRole: { type: 'STRING' },
                        matchConfidence: { type: 'STRING' },
                        explanation: { type: 'STRING' },
                        alternativeRoles: {
                            type: 'ARRAY',
                            items: {
                                type: 'OBJECT',
                                properties: {
                                    roleName: { type: 'STRING' },
                                    matchPct: { type: 'STRING' },
                                    missingSkills: {
                                        type: 'ARRAY',
                                        items: {
                                            type: 'OBJECT',
                                            properties: {
                                                id: { type: 'STRING' },
                                                name: { type: 'STRING' }
                                            },
                                            required: ['id', 'name']
                                        }
                                    }
                                },
                                required: ['roleName', 'matchPct']
                            }
                        },
                        extractedSkills: {
                            type: 'ARRAY',
                            items: {
                                type: 'OBJECT',
                                properties: {
                                    id: { type: 'STRING' },
                                    name: { type: 'STRING' },
                                    aliases: { type: 'ARRAY', items: { type: 'STRING' } }
                                },
                                required: ['id', 'name']
                            }
                        },
                        missingSkills: {
                            type: 'ARRAY',
                            items: {
                                type: 'OBJECT',
                                properties: {
                                    id: { type: 'STRING' },
                                    name: { type: 'STRING' },
                                    aliases: { type: 'ARRAY', items: { type: 'STRING' } }
                                },
                                required: ['id', 'name']
                            }
                        }
                    },
                    required: ['topMatchingRole', 'matchConfidence', 'explanation', 'alternativeRoles', 'extractedSkills', 'missingSkills']
                }
            }
        };

        const parsed = await callGeminiApi(payload, systemPrompt, { timeoutMs: 45000 });
        applyResumeAnalysisResults(parsed);
        showToast('Resume analyzed and skills synced!', 'success');
    } catch (err) {
        console.warn('AI resume analysis failed:', err);
        const errorEl = document.getElementById('resumeErrorBanner');
        if (errorEl) {
            errorEl.innerHTML = `
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span><i class="fa-solid fa-circle-exclamation mr-1"></i> AI resume analysis unavailable (${escapeHtml(err?.message || 'service error')}). Please retry or enter skills manually below.</span>
                    <button type="button" onclick="analyzeResumeWithAI()" class="px-3 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer self-start sm:self-auto">Retry Analysis</button>
                </div>
            `;
            errorEl.classList.remove('hidden');
        }
        showToast('AI resume analysis unavailable. Click Retry or enter skills manually.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> <span>Analyze Resume</span>';
        }
    }
}

function renderExtractedSkillChips() {
    const container = document.getElementById('aiExtractedSkillsBadges');
    if (!container) return;

    const structured = typeof parseSkillList === 'function' ? parseSkillList(extractedResumeSkills) : [];
    if (!structured.length) {
        container.innerHTML = '<span class="text-xs text-slate-400 italic">No skills detected yet — add one below.</span>';
        return;
    }

    container.innerHTML = structured
        .map((skill, idx) => `
            <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 text-[11px] font-semibold">
                <i class="fa-solid fa-check text-[9px]"></i>
                <span>${escapeHtml(skill.name)}</span>
                <button type="button" onclick="removeExtractedResumeSkill(${idx})" class="hover:text-rose-600 dark:hover:text-rose-300 ml-0.5 cursor-pointer" aria-label="Remove ${escapeHtml(skill.name)}">
                    <i class="fa-solid fa-xmark text-[10px]"></i>
                </button>
            </span>
        `)
        .join('');
}

function addExtractedResumeSkill() {
    const input = document.getElementById('addDetectedSkillInput');
    if (!input) return;
    const rawVal = input.value.trim();
    if (!rawVal) return;

    const added = typeof toStructuredSkill === 'function' ? toStructuredSkill(rawVal) : { id: rawVal.toLowerCase(), name: rawVal };
    if (added && (typeof skillsMatch !== 'function' || !skillsMatch(added, extractedResumeSkills))) {
        extractedResumeSkills.push(added);
        syncEditedResumeSkills();
        showToast(`Added "${added.name}" to your verified skills.`, 'info');
    }
    input.value = '';
}

function removeExtractedResumeSkill(idx) {
    if (idx < 0 || idx >= extractedResumeSkills.length) return;
    extractedResumeSkills.splice(idx, 1);
    syncEditedResumeSkills();
}

function syncEditedResumeSkills() {
    extractedResumeSkills = typeof parseSkillList === 'function' ? parseSkillList(extractedResumeSkills) : extractedResumeSkills;
    renderExtractedSkillChips();
    const existingInput = document.getElementById('existingSkills');
    const missingInput = document.getElementById('missingSkills');
    const role = document.getElementById('targetRole')?.value.trim() || '';

    const displayNames = extractedResumeSkills.map(s => typeof s === 'string' ? s : s.name);
    if (existingInput) existingInput.value = displayNames.join(', ');
    if (typeof syncManualChipsFromInputs === 'function') syncManualChipsFromInputs();

    if (role) {
        const gaps = computeSkillGapsForRole(role, extractedResumeSkills);
        if (missingInput && gaps.length) {
            missingInput.value = gaps.join(', ');
            if (typeof syncManualChipsFromInputs === 'function') syncManualChipsFromInputs();
            renderMissingGapsBadges(gaps);
        }
    }
    if (typeof renderGapAnalysisPanel === 'function') renderGapAnalysisPanel();
}

function renderMissingGapsBadges(gapList) {
    const container = document.getElementById('aiMissingSkillsBadges');
    if (!container) return;
    const structured = typeof parseSkillList === 'function' ? parseSkillList(gapList) : [];
    container.innerHTML = structured.length > 0
        ? structured.map(s => `<span class="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 text-[11px] font-semibold">${escapeHtml(s.name)}</span>`).join('')
        : '<span class="text-xs text-emerald-600 dark:text-emerald-400 font-semibold">All core requirements met (Ready for Advanced Track)</span>';
}

function applyResumeAnalysisResults(parsed) {
    const role = parsed.topMatchingRole || 'Full Stack Developer';
    const existing = typeof parseSkillList === 'function' ? parseSkillList(parsed.extractedSkills || []) : (parsed.extractedSkills || []);
    const missing = typeof parseSkillList === 'function' ? parseSkillList(parsed.missingSkills || []) : (parsed.missingSkills || []);

    extractedResumeSkills = [...existing];

    const errorEl = document.getElementById('resumeErrorBanner');
    if (errorEl) errorEl.classList.add('hidden');

    const targetInput = document.getElementById('targetRole');
    const existingInput = document.getElementById('existingSkills');
    const missingInput = document.getElementById('missingSkills');
    if (targetInput) targetInput.value = role;
    if (existingInput) existingInput.value = existing.map(s => s.name || s).join(', ');
    if (missingInput) missingInput.value = missing.map(s => s.name || s).join(', ');
    if (typeof syncManualChipsFromInputs === 'function') syncManualChipsFromInputs();

    const insightsCard = document.getElementById('resumeInsightsCard');
    if (insightsCard) insightsCard.classList.remove('hidden');

    const scoreBadge = document.getElementById('aiMatchScoreBadge');
    const roleTitle = document.getElementById('aiSuggestedRoleTitle');
    const explanation = document.getElementById('aiMatchExplanation');
    if (scoreBadge) scoreBadge.innerText = `${parsed.matchConfidence || '85%'} Match`;
    if (roleTitle) roleTitle.innerText = role;
    if (explanation) explanation.innerText = parsed.explanation || 'Based on the skills and projects highlighted in your resume.';

    renderExtractedSkillChips();
    renderMissingGapsBadges(missing);

    const altContainer = document.getElementById('aiAltRolesContainer');
    if (altContainer) {
        altContainer.innerHTML = '';
        (parsed.alternativeRoles || []).forEach(alt => {
            const altMissing = typeof parseSkillList === 'function'
                ? parseSkillList(alt.missingSkills || []).map(s => s.name)
                : (alt.missingSkills || []);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'preset-btn px-3 py-1.5 text-xs flex items-center gap-1.5 font-medium cursor-pointer';
            button.innerHTML = `<span>${escapeHtml(alt.roleName)}</span> <span class="text-[11px] text-violet-600 dark:text-violet-300 font-bold">(${escapeHtml(alt.matchPct)})</span>`;
            button.onclick = () => selectTargetRole(alt.roleName, altMissing);
            altContainer.appendChild(button);
        });
    }

    if (typeof renderGapAnalysisPanel === 'function') renderGapAnalysisPanel();
}
