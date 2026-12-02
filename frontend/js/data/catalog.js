/**
 * Static catalogs and data-driven UI definitions for SkillPath.
 * Centralizes role mappings, learning paths, skill domains, projects, and resources.
 */

const ROLE_CATALOG = {
    'Chemical Engineer': {
        defaultExisting: 'Chemistry, Mass Balance, Physics, MATLAB',
        requiredSkills: [
            'Chemical Thermodynamics',
            'Heat & Mass Transfer',
            'Chemical Reaction Engineering',
            'Process Dynamics & Control',
            'ASPEN Plus Simulation'
        ]
    },
    'Aerospace Engineer': {
        defaultExisting: 'CAD Modeling, Physics, Math, Fluid Dynamics',
        requiredSkills: [
            'Aerodynamics & CFD',
            'Propulsion Systems & Gas Turbines',
            'Avionics & Flight Controls',
            'Orbital Mechanics',
            'Flight Dynamics'
        ]
    },
    'AI Engineer': {
        defaultExisting: 'Python, PyTorch, Math, Machine Learning Basics',
        requiredSkills: [
            'Transformers & Attention Mechanisms',
            'RAG & Vector Databases',
            'LangChain & Autonomous AI Agents',
            'Model Fine-Tuning (PEFT/LoRA)',
            'MLOps & Deployment'
        ]
    },
    'Data Scientist': {
        defaultExisting: 'Python, SQL, Pandas, Statistics',
        requiredSkills: [
            'Exploratory Data Analysis',
            'Supervised & Unsupervised ML',
            'Feature Engineering',
            'Deep Learning Architectures',
            'Model Deployment'
        ]
    },
    'Frontend Developer': {
        defaultExisting: 'HTML5, CSS3, JavaScript, Git',
        requiredSkills: [
            'React Component Architecture',
            'Modern TypeScript',
            'Tailwind CSS & Responsive Layouts',
            'Next.js & Server Components',
            'Web Performance & Testing'
        ]
    },
    'Backend Developer': {
        defaultExisting: 'JavaScript, Python, Basic SQL, Git',
        requiredSkills: [
            'Node.js & Express',
            'PostgreSQL & Relational Modeling',
            'REST & GraphQL API Design',
            'Docker & Containerization',
            'System Design & Scalability'
        ]
    },
    'Full Stack Developer': {
        defaultExisting: 'HTML5, CSS3, JavaScript, Git',
        requiredSkills: [
            'React & Next.js Fullstack',
            'Node.js & Express Backend',
            'PostgreSQL & Database Design',
            'REST API Security',
            'Docker & CI/CD Pipelines'
        ]
    },
    'DevOps & Cloud Engineer': {
        defaultExisting: 'Linux, Bash, Git, Networking Basics',
        requiredSkills: [
            'Docker & Kubernetes Orchestration',
            'CI/CD Pipelines (GitHub Actions)',
            'Terraform Infrastructure as Code',
            'AWS / Cloud Architecture',
            'Monitoring & Observability'
        ]
    },
    'Data Analyst': {
        defaultExisting: 'Excel, SQL Basics, Statistics',
        requiredSkills: [
            'Advanced SQL Queries',
            'Python & Pandas Analysis',
            'Data Visualization (Power BI / Tableau)',
            'A/B Testing & Metrics',
            'Executive Storytelling & Reporting'
        ]
    },
    'Cybersecurity Engineer': {
        defaultExisting: 'Networking, Linux, Security Fundamentals',
        requiredSkills: [
            'Threat Modeling & Risk Assessment',
            'SIEM & Incident Response',
            'Network & Cloud Security',
            'Penetration Testing Basics',
            'Security Automation'
        ]
    },
    'UI/UX Designer': {
        defaultExisting: 'Visual Design Basics, Wireframing',
        requiredSkills: [
            'User Research & Personas',
            'Figma Design Systems',
            'Interactive Prototyping',
            'Accessibility (WCAG)',
            'Usability Testing'
        ]
    }
};

const ROLE_PRESETS = [
    {
        label: 'Chemical Eng',
        icon: '🧪',
        role: 'Chemical Engineer',
        existing: 'Chemistry, Math, CAD, Physics',
        missing: 'Chemical Thermodynamics, Heat & Mass Transfer, Chemical Reaction Engineering, Process Dynamics & Control, ASPEN Plus Simulation'
    },
    {
        label: 'Aerospace Eng',
        icon: '🚀',
        role: 'Aerospace Engineer',
        existing: 'CAD Modeling, Physics, Math, Fluid Dynamics',
        missing: 'Aerodynamics & CFD, Propulsion Systems, Avionics & Flight Controls, Orbital Mechanics'
    },
    {
        label: 'AI Engineer',
        icon: '🤖',
        role: 'AI Engineer',
        existing: 'Python, PyTorch, Math, Machine Learning Basics',
        missing: 'Transformers & Attention Mechanisms, RAG Architecture, LangChain & Autonomous Agents, Model Fine-Tuning, MLOps'
    },
    {
        label: 'Data Scientist',
        icon: '📊',
        role: 'Data Scientist',
        existing: 'Python, SQL, Pandas, Statistics',
        missing: 'Exploratory Data Analysis, Supervised & Unsupervised ML, Feature Engineering, Deep Learning, Model Deployment'
    },
    {
        label: 'Frontend Dev',
        icon: '💻',
        role: 'Frontend Developer',
        existing: 'HTML5, CSS3, JavaScript, Git',
        missing: 'React Component Architecture, TypeScript, Tailwind CSS, Next.js, Web Performance & Testing'
    }
];

const LEARNING_PATHS = [
    {
        id: 'data-science',
        title: 'Data Science',
        roleName: 'Data Scientist',
        subtitle: 'Beginner → Advanced',
        duration: '8 Weeks',
        projects: 5,
        accentClass: 'path-card-lavender',
        icon: 'fa-chart-column',
        iconColor: 'text-violet-600 dark:text-violet-300',
        iconBg: 'bg-violet-100 dark:bg-violet-500/20',
        existing: 'Python, SQL, Statistics',
        missing: 'Exploratory Data Analysis, Supervised & Unsupervised ML, Feature Engineering, Deep Learning, Model Deployment'
    },
    {
        id: 'ai-ml',
        title: 'AI / ML',
        roleName: 'AI Engineer',
        subtitle: 'Learn • Build • Deploy',
        duration: '10 Weeks',
        projects: 6,
        accentClass: 'path-card-blue',
        icon: 'fa-microchip',
        iconColor: 'text-blue-600 dark:text-blue-300',
        iconBg: 'bg-blue-100 dark:bg-blue-500/20',
        existing: 'Python, Math, ML Basics',
        missing: 'Transformers & Attention, RAG & Vector Databases, Autonomous AI Agents, Model Fine-Tuning, MLOps'
    },
    {
        id: 'full-stack',
        title: 'Full Stack Dev',
        roleName: 'Full Stack Developer',
        subtitle: 'Frontend • Backend',
        duration: '12 Weeks',
        projects: 7,
        accentClass: 'path-card-orange',
        icon: 'fa-code',
        iconColor: 'text-amber-600 dark:text-amber-300',
        iconBg: 'bg-amber-100 dark:bg-amber-500/20',
        existing: 'HTML5, CSS3, JavaScript, Git',
        missing: 'React & Next.js, Node.js & Express, PostgreSQL, REST API Security, Docker & CI/CD'
    },
    {
        id: 'devops',
        title: 'DevOps',
        roleName: 'DevOps & Cloud Engineer',
        subtitle: 'Tools • CI/CD • Cloud',
        duration: '8 Weeks',
        projects: 4,
        accentClass: 'path-card-purple',
        icon: 'fa-infinity',
        iconColor: 'text-purple-600 dark:text-purple-300',
        iconBg: 'bg-purple-100 dark:bg-purple-500/20',
        existing: 'Linux, Bash, Git',
        missing: 'Docker & Kubernetes, GitHub Actions CI/CD, Terraform IaC, AWS Architecture, Observability'
    },
    {
        id: 'data-analyst',
        title: 'Data Analyst',
        roleName: 'Data Analyst',
        subtitle: 'Analyze • Visualize • Report',
        duration: '6 Weeks',
        projects: 4,
        accentClass: 'path-card-green',
        icon: 'fa-chart-line',
        iconColor: 'text-emerald-600 dark:text-emerald-300',
        iconBg: 'bg-emerald-100 dark:bg-emerald-500/20',
        existing: 'Excel, Basic Math',
        missing: 'Advanced SQL, Python & Pandas, Power BI / Tableau, A/B Testing, Executive Reporting'
    },
    {
        id: 'cybersecurity',
        title: 'Cybersecurity',
        roleName: 'Cybersecurity Engineer',
        subtitle: 'Defend • Monitor • Secure',
        duration: '10 Weeks',
        projects: 5,
        accentClass: 'path-card-pink',
        icon: 'fa-shield-halved',
        iconColor: 'text-pink-600 dark:text-pink-300',
        iconBg: 'bg-pink-100 dark:bg-pink-500/20',
        existing: 'Networking Basics, Linux',
        missing: 'Threat Modeling, SIEM & Incident Response, Cloud Security, Penetration Testing, Security Automation'
    },
    {
        id: 'cloud-eng',
        title: 'Cloud Engineering',
        roleName: 'DevOps & Cloud Engineer',
        subtitle: 'AWS • Azure • GCP',
        duration: '8 Weeks',
        projects: 4,
        accentClass: 'path-card-blue',
        icon: 'fa-cloud',
        iconColor: 'text-sky-600 dark:text-sky-300',
        iconBg: 'bg-sky-100 dark:bg-sky-500/20',
        existing: 'Networking, Linux, Git',
        missing: 'Cloud IAM & VPC, Serverless Architectures, Terraform IaC, Container Services, Cost & Reliability'
    },
    {
        id: 'ui-ux',
        title: 'UI/UX Design',
        roleName: 'UI/UX Designer',
        subtitle: 'Research • Design • Test',
        duration: '8 Weeks',
        projects: 5,
        accentClass: 'path-card-orange',
        icon: 'fa-pen-nib',
        iconColor: 'text-orange-600 dark:text-orange-300',
        iconBg: 'bg-orange-100 dark:bg-orange-500/20',
        existing: 'Visual Design Basics',
        missing: 'User Research, Figma Design Systems, Interactive Prototyping, Accessibility WCAG, Usability Testing'
    }
];

const SKILL_EXPLORATION_CATEGORIES = [
    {
        category: 'Software & Web',
        roleTarget: 'Full Stack Developer',
        icon: 'fa-laptop-code',
        accent: 'text-violet-600 bg-violet-100 dark:bg-violet-500/20 dark:text-violet-300',
        skills: ['TypeScript', 'React Architecture', 'Next.js App Router', 'Node.js APIs', 'PostgreSQL', 'GraphQL', 'System Design', 'Web Performance']
    },
    {
        category: 'AI & Data',
        roleTarget: 'AI Engineer',
        icon: 'fa-brain',
        accent: 'text-blue-600 bg-blue-100 dark:bg-blue-500/20 dark:text-blue-300',
        skills: ['Transformers & LLMs', 'RAG Pipelines', 'Vector Databases', 'PyTorch', 'Feature Engineering', 'Model Evaluation', 'MLOps', 'SQL Analytics']
    },
    {
        category: 'Cloud & Security',
        roleTarget: 'DevOps & Cloud Engineer',
        icon: 'fa-server',
        accent: 'text-emerald-600 bg-emerald-100 dark:bg-emerald-500/20 dark:text-emerald-300',
        skills: ['Docker', 'Kubernetes', 'Terraform IaC', 'CI/CD Pipelines', 'AWS Networking', 'Observability', 'Threat Modeling', 'Zero Trust Auth']
    },
    {
        category: 'Core Engineering',
        roleTarget: 'Chemical Engineer',
        icon: 'fa-gears',
        accent: 'text-amber-600 bg-amber-100 dark:bg-amber-500/20 dark:text-amber-300',
        skills: ['Chemical Thermodynamics', 'Heat & Mass Transfer', 'ASPEN Plus Simulation', 'Aerodynamics & CFD', 'Flight Controls', 'CAD Modeling', 'Process Control']
    }
];

const SAMPLE_PROJECTS = [
    {
        id: 'proj-portfolio',
        title: 'Build a Personal Portfolio',
        description: 'Design and ship a responsive developer portfolio with interactive filtering, accessible navigation, and clean semantic HTML.',
        skills: ['HTML', 'CSS', 'JavaScript'],
        difficulty: 'Beginner',
        duration: '~4 hours',
        roleTarget: 'Frontend Developer',
        badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
        accentTop: 'from-emerald-500 to-teal-500'
    },
    {
        id: 'proj-rag-assistant',
        title: 'Document Q&A Knowledge Assistant',
        description: 'Build a retrieval-augmented study assistant that indexes lecture notes into embeddings and answers questions with citations.',
        skills: ['Python', 'RAG', 'Vector DB'],
        difficulty: 'Intermediate',
        duration: '~8 hours',
        roleTarget: 'AI Engineer',
        badgeColor: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
        accentTop: 'from-blue-500 to-indigo-500'
    },
    {
        id: 'proj-ml-dashboard',
        title: 'Predictive Analytics Dashboard',
        description: 'Train a regression and classification pipeline with feature importance charts and expose predictions through a FastAPI service.',
        skills: ['Python', 'Pandas', 'Scikit-learn'],
        difficulty: 'Advanced',
        duration: '~12 hours',
        roleTarget: 'Data Scientist',
        badgeColor: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30',
        accentTop: 'from-violet-500 to-purple-600'
    }
];

const CURATED_RESOURCES = [
    {
        title: 'CS50x & Web Programming Deep-Dive',
        type: 'Videos',
        provider: 'YouTube / Harvard',
        difficulty: 'Beginner',
        duration: '6 hrs',
        topicQuery: 'CS50 web programming tutorial full course',
        icon: 'fa-circle-play',
        iconColor: 'text-rose-600 bg-rose-50 dark:bg-rose-500/15 dark:text-rose-300'
    },
    {
        title: 'System Design Primer & Trade-offs',
        type: 'Articles',
        provider: 'Engineering Guides',
        difficulty: 'Intermediate',
        duration: '45 min read',
        topicQuery: 'System design primer scalability architecture article',
        icon: 'fa-newspaper',
        iconColor: 'text-blue-600 bg-blue-50 dark:bg-blue-500/15 dark:text-blue-300'
    },
    {
        title: 'MDN Web Docs & TypeScript Handbook',
        type: 'Documentation',
        provider: 'Official Docs',
        difficulty: 'All Levels',
        duration: 'Reference',
        topicQuery: 'MDN Web Docs TypeScript handbook official documentation',
        icon: 'fa-book',
        iconColor: 'text-violet-600 bg-violet-50 dark:bg-violet-500/15 dark:text-violet-300'
    },
    {
        title: 'SQL & Python Interactive Coding Labs',
        type: 'Practice',
        provider: 'freeCodeCamp / Kaggle',
        difficulty: 'Beginner → Int.',
        duration: '4 hrs',
        topicQuery: 'freeCodeCamp Kaggle interactive python sql exercises',
        icon: 'fa-terminal',
        iconColor: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-500/15 dark:text-emerald-300'
    },
    {
        title: 'End-to-End Portfolio Capstone Lab',
        type: 'Projects',
        provider: 'SkillPath Studio',
        difficulty: 'Intermediate',
        duration: '8 hrs',
        topicQuery: 'full stack capstone project walkthrough github',
        icon: 'fa-hammer',
        iconColor: 'text-amber-600 bg-amber-50 dark:bg-amber-500/15 dark:text-amber-300'
    },
    {
        title: 'Machine Learning Specialization Track',
        type: 'Courses',
        provider: 'Coursera / DeepLearning.AI',
        difficulty: 'Intermediate',
        duration: '4 Weeks',
        topicQuery: 'Machine Learning Specialization Coursera',
        icon: 'fa-graduation-cap',
        iconColor: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-500/15 dark:text-indigo-300'
    }
];

const SIDEBAR_TABS = [
    { id: 'planner', label: 'Study Planner', icon: 'fa-calendar-check' },
    { id: 'roadmaps', label: 'Roadmaps', icon: 'fa-route' },
    { id: 'skills', label: 'Skill Library', icon: 'fa-book-open' },
    { id: 'projects', label: 'Projects', icon: 'fa-laptop-code' },
    { id: 'resources', label: 'Resources', icon: 'fa-folder-open' },
    { id: 'progress', label: 'Progress', icon: 'fa-chart-pie' },
    { id: 'notes', label: 'My Notes', icon: 'fa-note-sticky' }
];

const LOADING_STEPS = [
    { text: 'Understanding your goal...', icon: 'fa-bullseye', delay: 0 },
    { text: 'Analyzing your current skills...', icon: 'fa-magnifying-glass', delay: 1100 },
    { text: 'Finding skill gaps...', icon: 'fa-puzzle-piece', delay: 2200 },
    { text: 'Building your roadmap...', icon: 'fa-road', delay: 3400 },
    { text: 'Selecting learning resources...', icon: 'fa-book-open', delay: 4700 }
];
