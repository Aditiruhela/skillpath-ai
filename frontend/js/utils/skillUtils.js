/**
 * Generic, Dictionary-Free Skill Formatting & Structured Identity Utility.
 *
 * Design rules:
 * - Zero hardcoded skill names, aliases, or platform lists.
 * - Supports arbitrary and previously unseen skills dynamically.
 * - Performs ONLY deterministic formatting operations locally:
 *   trim, collapse whitespace, casefold key, outer punctuation strip,
 *   safe separator spacing cleanup, and deduplication.
 * - Semantic equivalence & multi-skill ambiguity resolution come strictly
 *   from structured data `{ id, name, aliases }` (user chips or AI extraction/canonicalization).
 */

(function (globalScope) {
    function normalizeWhitespace(raw) {
        return String(raw || '')
            .replace(/[\u200B-\u200D\uFEFF]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * Generic formatting key for equality & deduplication.
     * Preserves semantic symbols (+, #, ., /, -, spaces, digits/versions)
     * so unseen skills remain distinct and lossless.
     */
    function normalizeSkillKey(raw) {
        let s = normalizeWhitespace(raw).toLowerCase();
        if (!s) return '';
        s = s.replace(/\s*([\/-])\s*/g, '$1');
        s = s.replace(/^[,;:|()\[\]{}"'`]+/, '').replace(/[,;:|()\[\]{}"'`]+$/, '').trim();
        return s;
    }

    function _cleanDisplayName(raw) {
        const s = normalizeWhitespace(raw).replace(/^[,;:|]+|[,;:|]+$/g, '').trim();
        return s;
    }

    /**
     * Expand dynamic alias groups returned by backend AI canonicalization if available.
     * Returns array of structured `{ id, name, label, normalizedKey, aliases }` items.
     */
    function _expandViaAliasMap(rawItem, canonicalAliasMap) {
        if (!canonicalAliasMap || typeof canonicalAliasMap !== 'object') return null;
        const lookupKey = typeof rawItem === 'string'
            ? normalizeSkillKey(rawItem)
            : normalizeSkillKey(rawItem?.normalizedKey || rawItem?.name || rawItem?.label || rawItem?.id || '');
        if (!lookupKey) return null;

        const mapped = canonicalAliasMap[lookupKey];
        if (Array.isArray(mapped) && mapped.length > 0) {
            return mapped.map(entry => toStructuredSkill(entry, null)).filter(Boolean);
        }
        return null;
    }

    /**
     * Convert a plain legacy string or structured skill object into canonical
     * `{ id, name, label, normalizedKey, aliases }`.
     */
    function toStructuredSkill(rawItem, canonicalAliasMap = null) {
        if (rawItem && typeof rawItem === 'object') {
            const name = _cleanDisplayName(rawItem.name || rawItem.label || rawItem.id || '');
            if (!name) return null;
            const normalizedKey = normalizeSkillKey(rawItem.normalizedKey || name);
            if (!normalizedKey) return null;
            const id = normalizeSkillKey(rawItem.id || '') || normalizedKey;
            const aliases = Array.isArray(rawItem.aliases)
                ? rawItem.aliases.map(a => normalizeSkillKey(a)).filter(Boolean)
                : [];
            return {
                id,
                name,
                label: name,
                normalizedKey,
                aliases: Array.from(new Set(aliases))
            };
        }

        if (typeof rawItem !== 'string') return null;
        const expanded = _expandViaAliasMap(rawItem, canonicalAliasMap);
        if (expanded && expanded.length === 1) {
            return expanded[0];
        }

        const name = _cleanDisplayName(rawItem);
        if (!name) return null;
        const normalizedKey = normalizeSkillKey(name);
        if (!normalizedKey) return null;
        return {
            id: normalizedKey,
            name,
            label: name,
            normalizedKey,
            aliases: []
        };
    }

    /**
     * Parse structured skill arrays, legacy string arrays, or explicitly delimited
     * text (split ONLY on list delimiters `, ; | newline`, NEVER guessing on space or `/`)
     * into deduplicated structured skill items.
     */
    function parseSkillList(rawInput, canonicalAliasMap = null) {
        const result = [];
        const seen = new Set();

        const pushItem = (candidate) => {
            const expanded = _expandViaAliasMap(candidate, canonicalAliasMap);
            if (expanded) {
                expanded.forEach(item => {
                    const dedupKey = item.id || item.normalizedKey;
                    if (dedupKey && !seen.has(dedupKey)) {
                        seen.add(dedupKey);
                        result.push(item);
                    }
                });
                return;
            }

            const structured = toStructuredSkill(candidate, null);
            if (!structured) return;
            const dedupKey = structured.id || structured.normalizedKey;
            if (!dedupKey || seen.has(dedupKey)) return;
            seen.add(dedupKey);
            result.push(structured);
        };

        const visit = (node) => {
            if (Array.isArray(node)) {
                node.forEach(visit);
                return;
            }
            if (node && typeof node === 'object') {
                pushItem(node);
                return;
            }
            if (typeof node !== 'string') return;

            const directExpanded = _expandViaAliasMap(node, canonicalAliasMap);
            if (directExpanded) {
                directExpanded.forEach(item => {
                    const dedupKey = item.id || item.normalizedKey;
                    if (dedupKey && !seen.has(dedupKey)) {
                        seen.add(dedupKey);
                        result.push(item);
                    }
                });
                return;
            }

            // Split ONLY on unambiguous list delimiters (, ; | \n), keeping spaces and '/' intact
            node.split(/[,;|\n]+/).forEach(part => {
                const cleaned = part.trim();
                if (cleaned) pushItem(cleaned);
            });
        };

        visit(rawInput);
        return result;
    }

    function _allIdentityKeys(skillItem, canonicalAliasMap = null) {
        const keys = new Set();
        const addKeysFor = (s) => {
            if (!s) return;
            if (s.id) keys.add(s.id);
            if (s.normalizedKey) keys.add(s.normalizedKey);
            (s.aliases || []).forEach(a => keys.add(a));
        };
        addKeysFor(skillItem);

        const mapped = canonicalAliasMap && typeof canonicalAliasMap === 'object'
            ? (canonicalAliasMap[skillItem.normalizedKey] || canonicalAliasMap[skillItem.id])
            : null;
        if (Array.isArray(mapped)) {
            mapped.forEach(m => addKeysFor(toStructuredSkill(m, null)));
        }
        return keys;
    }

    /**
     * Structured equality comparison using normalized keys, AI-assigned IDs,
     * and runtime aliases (zero substring .includes() matching).
     */
    function skillsMatch(skillA, skillB, canonicalAliasMap = null) {
        const listA = parseSkillList(skillA, canonicalAliasMap);
        const listB = parseSkillList(skillB, canonicalAliasMap);
        if (!listA.length || !listB.length) return false;

        const keysA = new Set();
        listA.forEach(item => _allIdentityKeys(item, canonicalAliasMap).forEach(k => keysA.add(k)));

        return listB.some(item => {
            for (const k of _allIdentityKeys(item, canonicalAliasMap)) {
                if (keysA.has(k)) return true;
            }
            return false;
        });
    }

    function _escapeRegExp(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function _textContainsBoundedSkillKey(text, key) {
        if (!text || !key) return false;
        const normText = normalizeSkillKey(text);
        if (normText === key) return true;
        const re = new RegExp(`(?:^|[^a-z0-9#+.])${_escapeRegExp(key)}(?:$|[^a-z0-9#+.])`, 'i');
        return re.test(normText);
    }

    /**
     * Determine whether a gap skill is mapped to any week in a roadmap using structured
     * identity matching and boundary-safe title checks (never substring overlap).
     */
    function isSkillInPlanWeeks(skillOrItem, weeks, canonicalAliasMap = null) {
        if (!Array.isArray(weeks) || !weeks.length) return false;
        const target = parseSkillList(skillOrItem, canonicalAliasMap);
        if (!target.length) return false;

        return weeks.some(week => {
            const weekSkills = parseSkillList(week?.focusSkills || [], canonicalAliasMap);
            if (skillsMatch(target, weekSkills, canonicalAliasMap)) return true;

            if (week?.title) {
                for (const t of target) {
                    for (const key of _allIdentityKeys(t, canonicalAliasMap)) {
                        if (_textContainsBoundedSkillKey(week.title, key)) return true;
                    }
                }
            }
            return false;
        });
    }

    /**
     * Determine whether a week's focus skills are all covered by the learner's known skills.
     */
    function isWeekCoveredBySkills(week, existingSkillsRaw, canonicalAliasMap = null) {
        if (!week) return false;
        const known = parseSkillList(existingSkillsRaw, canonicalAliasMap);
        if (!known.length) return false;

        const weekFocus = parseSkillList(week.focusSkills || [], canonicalAliasMap);
        if (weekFocus.length > 0) {
            return weekFocus.every(fs => skillsMatch(fs, known, canonicalAliasMap));
        }

        if (week.title) {
            return known.some(k => {
                for (const key of _allIdentityKeys(k, canonicalAliasMap)) {
                    if (_textContainsBoundedSkillKey(week.title, key)) return true;
                }
                return false;
            });
        }
        return false;
    }

    /**
     * Compute deterministic filtered Skill Gap Matrix state using structured skill identities.
     */
    function analyzeSkillMatrix({ existingRaw, missingRaw, weeks, hideKnown, canonicalAliasMap = null }) {
        const isHideKnown = Boolean(hideKnown);
        const coveredSkills = parseSkillList(existingRaw, canonicalAliasMap);
        const rawMissing = parseSkillList(missingRaw, canonicalAliasMap);

        const missingSkills = rawMissing
            .filter(item => !skillsMatch(item, coveredSkills, canonicalAliasMap))
            .map(item => ({
                ...item,
                inPlan: isSkillInPlanWeeks(item, weeks, canonicalAliasMap)
            }));

        const visibleCoveredSkills = isHideKnown ? [] : coveredSkills;
        const hiddenKnownCount = isHideKnown ? coveredSkills.length : 0;

        return {
            hideKnown: isHideKnown,
            coveredSkills,
            visibleCoveredSkills,
            hiddenKnownCount,
            missingSkills,
            coveredTotalCount: coveredSkills.length,
            visibleCoveredCount: visibleCoveredSkills.length,
            missingCount: missingSkills.length,
            inPlanCount: missingSkills.filter(s => s.inPlan).length
        };
    }

    function getHideKnownPreference() {
        try {
            if (typeof Storage !== 'undefined' && typeof CONFIG !== 'undefined' && CONFIG?.STORAGE_KEYS?.HIDE_KNOWN) {
                return Boolean(Storage.get(CONFIG.STORAGE_KEYS.HIDE_KNOWN, false));
            }
            if (typeof localStorage !== 'undefined') {
                return localStorage.getItem('skillpath_hide_known') === 'true';
            }
        } catch (err) {
            console.warn('Could not read hideKnown preference:', err);
        }
        return false;
    }

    function setHideKnownPreference(checked) {
        const val = Boolean(checked);
        try {
            if (typeof Storage !== 'undefined' && typeof CONFIG !== 'undefined' && CONFIG?.STORAGE_KEYS?.HIDE_KNOWN) {
                Storage.set(CONFIG.STORAGE_KEYS.HIDE_KNOWN, val);
                return true;
            }
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem('skillpath_hide_known', JSON.stringify(val));
                return true;
            }
        } catch (err) {
            console.warn('Could not persist hideKnown preference:', err);
        }
        return false;
    }

    const exported = {
        normalizeWhitespace,
        normalizeSkillKey,
        toStructuredSkill,
        parseSkillList,
        normalizeStructuredSkillList: parseSkillList,
        skillsMatch,
        isSkillInPlanWeeks,
        isWeekCoveredBySkills,
        analyzeSkillMatrix,
        getHideKnownPreference,
        setHideKnownPreference
    };

    if (typeof globalScope !== 'undefined') {
        globalScope.SkillUtils = exported;
        Object.assign(globalScope, exported);
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = exported;
    }
})(typeof window !== 'undefined' ? window : globalThis);
