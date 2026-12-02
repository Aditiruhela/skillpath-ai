/**
 * Navbar behavior: scroll compact transition, dropdowns, search quick-jump,
 * notifications popover, profile popover, and mobile drawer toggle.
 */

function initNavbarInteractions() {
    const header = document.getElementById('siteNavbar');
    if (header) {
        const updateNavbarScroll = () => {
            if (window.scrollY > 24) {
                header.classList.add('navbar-scrolled');
            } else {
                header.classList.remove('navbar-scrolled');
            }
        };
        window.addEventListener('scroll', updateNavbarScroll, { passive: true });
        updateNavbarScroll();
    }

    // Close popovers when clicking outside
    document.addEventListener('click', (event) => {
        const notifWrapper = document.getElementById('navNotifWrapper');
        const notifMenu = document.getElementById('navNotifPopover');
        if (notifWrapper && notifMenu && !notifWrapper.contains(event.target)) {
            notifMenu.classList.add('hidden');
        }

        const profileWrapper = document.getElementById('navProfileWrapper');
        const profileMenu = document.getElementById('navProfilePopover');
        if (profileWrapper && profileMenu && !profileWrapper.contains(event.target)) {
            profileMenu.classList.add('hidden');
        }
    });
}

function toggleMobileMenu(forceState = null) {
    const menu = document.getElementById('mobileMenu');
    const btn = document.getElementById('mobileMenuBtn');
    if (!menu) return;

    const shouldOpen = forceState !== null ? forceState : menu.classList.contains('hidden');
    if (shouldOpen) {
        menu.classList.remove('hidden');
        if (btn) btn.setAttribute('aria-expanded', 'true');
    } else {
        menu.classList.add('hidden');
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }
}

function toggleNavPopover(popoverId) {
    const target = document.getElementById(popoverId);
    if (!target) return;
    const otherId = popoverId === 'navNotifPopover' ? 'navProfilePopover' : 'navNotifPopover';
    document.getElementById(otherId)?.classList.add('hidden');
    target.classList.toggle('hidden');
}

function focusPlannerSearch() {
    const input = document.getElementById('targetRole');
    if (typeof selectPlannerTab === 'function') selectPlannerTab('planner');
    scrollToSection('studyPlannerSection');
    setTimeout(() => {
        if (input) {
            input.focus();
            input.select();
        }
    }, 350);
}

function scrollToSection(sectionId) {
    toggleMobileMenu(false);
    const el = document.getElementById(sectionId);
    if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

function scrollToPlanner() {
    if (typeof selectPlannerTab === 'function') selectPlannerTab('planner');
    scrollToSection('studyPlannerSection');
}
