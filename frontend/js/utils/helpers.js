/**
 * Shared utility functions: sanitization, URL builders, shuffling, and theme-aware toasts.
 */

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function findRoleInCatalog(roleName) {
    if (!roleName) return null;
    const clean = roleName.toLowerCase().trim();
    const exactKey = Object.keys(ROLE_CATALOG).find(k => k.toLowerCase() === clean);
    if (exactKey) return ROLE_CATALOG[exactKey];

    const subKey = Object.keys(ROLE_CATALOG).find(
        k => clean.includes(k.toLowerCase()) || k.toLowerCase().includes(clean)
    );
    if (subKey) return ROLE_CATALOG[subKey];

    if (clean.includes('chemical') || clean.includes('process') || clean.includes('chemistry')) {
        return ROLE_CATALOG['Chemical Engineer'];
    }
    if (clean.includes('aero') || clean.includes('flight') || clean.includes('propulsion')) {
        return ROLE_CATALOG['Aerospace Engineer'];
    }
    if (clean.includes('ai') || clean.includes('llm') || clean.includes('prompt') || clean.includes('agent')) {
        return ROLE_CATALOG['AI Engineer'];
    }
    if (clean.includes('data sci') || clean.includes('machine learning')) {
        return ROLE_CATALOG['Data Scientist'];
    }
    if (clean.includes('data analyst') || clean.includes('analytics')) {
        return ROLE_CATALOG['Data Analyst'];
    }
    if (clean.includes('devops') || clean.includes('cloud') || clean.includes('sre')) {
        return ROLE_CATALOG['DevOps & Cloud Engineer'];
    }
    if (clean.includes('cyber') || clean.includes('security')) {
        return ROLE_CATALOG['Cybersecurity Engineer'];
    }
    if (clean.includes('ui') || clean.includes('ux') || clean.includes('design')) {
        return ROLE_CATALOG['UI/UX Designer'];
    }
    if (clean.includes('frontend')) return ROLE_CATALOG['Frontend Developer'];
    if (clean.includes('backend') || clean.includes('api') || clean.includes('server')) {
        return ROLE_CATALOG['Backend Developer'];
    }
    if (clean.includes('full stack') || clean.includes('fullstack')) {
        return ROLE_CATALOG['Full Stack Developer'];
    }
    return null;
}

function computeSkillGapsForRole(roleName, currentSkillsList) {
    const roleConfig = findRoleInCatalog(roleName);
    const required = roleConfig ? roleConfig.requiredSkills : [];
    if (!required.length) return [];

    if (typeof parseSkillList === 'function' && typeof skillsMatch === 'function') {
        const known = parseSkillList(currentSkillsList || []);
        const gaps = [];
        const seenIds = new Set();

        required.forEach(req => {
            const parsedReq = parseSkillList(req);
            parsedReq.forEach(item => {
                const key = item.id || item.normalizedKey;
                if (!skillsMatch(item, known) && !seenIds.has(key)) {
                    seenIds.add(key);
                    gaps.push(item.name);
                }
            });
        });
        return gaps;
    }

    const currentNormalized = (currentSkillsList || [])
        .map(s => (typeof s === 'string' ? s : s?.name || '').toLowerCase().trim())
        .filter(Boolean);

    return required.filter(req => !currentNormalized.includes(req.toLowerCase()));
}

function getValidResourceUrl(res, fallbackTitle = '') {
    if (!res) return 'https://www.google.com';
    const platform = (res.platform || '').toLowerCase();
    const topic = (res.recommendedTopic || fallbackTitle || '').trim();
    const cleanTopic = encodeURIComponent(topic);

    if (platform.includes('youtube') || platform.includes('video')) {
        return `https://www.youtube.com/results?search_query=${encodeURIComponent(topic + ' tutorial full course')}`;
    }
    if (platform.includes('coursera')) {
        return `https://www.coursera.org/search?query=${cleanTopic}`;
    }
    if (platform.includes('freecodecamp')) {
        return `https://www.freecodecamp.org/news/search/?query=${cleanTopic}`;
    }
    if (platform.includes('udemy')) {
        return `https://www.udemy.com/courses/search/?q=${cleanTopic}`;
    }
    if (platform.includes('edx')) {
        return `https://www.edx.org/search?q=${cleanTopic}`;
    }
    if (platform.includes('docs') || platform.includes('documentation') || platform.includes('mdn')) {
        return `https://www.google.com/search?q=${encodeURIComponent(topic + ' official documentation tutorial')}`;
    }
    return `https://www.google.com/search?q=${encodeURIComponent(`${res.platform || ''} ${topic} tutorial course`)}`;
}

function shuffleArray(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function shuffleQuestionOptions(q) {
    const correctAnswerText = q.options[q.correctAnswerIndex];
    const shuffledOptions = shuffleArray(q.options);
    const newCorrectIndex = shuffledOptions.indexOf(correctAnswerText);
    return {
        ...q,
        options: shuffledOptions,
        correctAnswerIndex: newCorrectIndex,
        wasCorrect: false
    };
}

function showToast(message, type = 'info') {
    let container = document.getElementById('toastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toastContainer';
        container.className = 'fixed bottom-5 right-5 z-50 flex flex-col gap-2 pointer-events-none max-w-sm';
        document.body.appendChild(container);
    }

    const paletteMap = {
        success: {
            wrap: 'bg-white dark:bg-[#1e1a2e] border-emerald-200 dark:border-emerald-500/40 text-slate-800 dark:text-emerald-100 border-l-4 border-l-emerald-500',
            icon: 'fa-circle-check text-emerald-500'
        },
        error: {
            wrap: 'bg-white dark:bg-[#1e1a2e] border-red-200 dark:border-red-500/40 text-slate-800 dark:text-red-100 border-l-4 border-l-red-500',
            icon: 'fa-circle-exclamation text-red-500'
        },
        info: {
            wrap: 'bg-white dark:bg-[#1e1a2e] border-violet-200 dark:border-violet-500/40 text-slate-800 dark:text-violet-100 border-l-4 border-l-violet-500',
            icon: 'fa-circle-info text-violet-500'
        }
    };

    const style = paletteMap[type] || paletteMap.info;
    const toast = document.createElement('div');
    toast.setAttribute('role', 'status');
    toast.className = `pointer-events-auto px-4 py-3 rounded-xl border ${style.wrap} shadow-lg text-xs sm:text-sm font-medium flex items-center gap-2.5 transition-all duration-300 transform translate-y-6 opacity-0`;
    toast.innerHTML = `
        <i class="fa-solid ${style.icon} text-base flex-shrink-0"></i>
        <span class="flex-1">${escapeHtml(message)}</span>
        <button type="button" onclick="this.parentElement.remove()" class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 ml-1" aria-label="Dismiss notification">
            <i class="fa-solid fa-xmark text-xs"></i>
        </button>
    `;

    // Keep max 3 active toasts so rapid actions stay uncluttered
    while (container.children.length >= 3) {
        container.firstElementChild.remove();
    }

    container.appendChild(toast);
    setTimeout(() => toast.classList.remove('translate-y-6', 'opacity-0'), 10);
    setTimeout(() => {
        toast.classList.add('translate-y-6', 'opacity-0');
        setTimeout(() => toast.remove(), 300);
    }, 3400);
}
