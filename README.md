# 🎓 SkillPath AI

**AI-Powered Personalized Learning Roadmap & Skill-Gap Analysis Platform**

SkillPath AI is a full-stack learning platform that dynamically creates personalized study roadmaps based on a learner's **career goal, existing skills, skill gaps, available study time, and selected duration**.

Rather than using fixed curricula, SkillPath dynamically scopes an achievable learning path and guides users through a structured workflow:

**Learn → Complete Resources → Build Project → GitHub Verification → Pass Quiz → Unlock Next Week**

🌐 **Live Demo:** https://skillpath-frontend-ik2m.onrender.com

---

## ✨ Key Features

### 🧠 AI-Powered Adaptive Roadmaps

Generate personalized **4, 5, or 6-week learning roadmaps** based on:

- Target role or learning goal
- Current skills
- Skills the learner wants to acquire
- Available study hours per day
- Selected roadmap duration

Duration is treated as a **learning-budget constraint**, not simply a week count.

If a goal is too broad for the available time, SkillPath prioritizes essential foundations and practical outcomes while explicitly deferring material that cannot realistically fit.

> **The system compresses scope, not learning quality.**

---

### 🎯 Dynamic Skill-Gap Analysis

SkillPath compares the learner's existing knowledge against the skills required by the generated roadmap.

It supports:

- Covered skill detection
- Required skill-gap identification
- Skill-to-roadmap-week mapping
- Dynamic/previously unseen skills
- Duplicate normalization
- “Hide skills I already know” filtering

The architecture does not require maintaining a hardcoded dictionary for every possible technology or domain.

---

### ⏱️ Adaptive Scope Planning

The roadmap planner considers:

```text
Learning Goal
      +
Current Skills
      +
Missing Skills
      +
Duration
      +
Study Hours / Day
      ↓
Adaptive Scope Planner
      ↓
Achievable Outcome
      ↓
Weekly Learning Roadmap
```

For example, a learner studying for **4 weeks × 1 hour/day** receives a different achievable scope from someone studying **4 weeks × 4 hours/day**.

The planner dynamically determines:

- Included learning scope
- Deferred topics
- Prerequisite ordering
- Depth level
- Weekly objectives
- Practical project scope
- Achievable final outcome

---

## 📚 Structured Weekly Learning

Each roadmap week contains:

- Core learning objectives
- Focus skills
- Prerequisite-aware progression
- Estimated learning effort
- Curated learning resources
- Mini-project assignment
- GitHub submission
- Automated project review
- Checkpoint quiz

Weeks unlock progressively after completing the required workflow.

---

## 📖 AI-Powered Learning Resources

Resources are generated according to the actual scoped roadmap rather than from fixed resource lists.

The system supports:

- Topic-specific learning resources
- Progressive/lazy resource generation
- Resource completion tracking
- Per-week resource loading
- Resource caching
- Individual retry handling

Resources for future locked weeks are generated lazily to reduce unnecessary AI calls and latency.

---

## 💻 GitHub Project Verification

Each roadmap week contains a practical mini-project.

Learners submit a public GitHub repository URL, which SkillPath analyzes against the project's generated requirements.

The audit pipeline includes:

```text
GitHub Repository
       ↓
Repository Retrieval
       ↓
Static Repository Analysis
       ↓
Project-Specific Rubric
       ↓
AI-Assisted Semantic Review
       ↓
Evaluation / Report
```

Project evaluation is aligned with the concepts actually taught in the learner's roadmap.

Deferred or out-of-scope concepts are not used to unfairly evaluate the project.

---

## 📝 Adaptive Checkpoint Quizzes

After project verification, learners complete a checkpoint quiz before progressing.

Quiz generation is:

- Week-specific
- Based on concepts actually taught
- Scope-aware
- Generated lazily to reduce unnecessary AI usage

Advanced concepts intentionally deferred by the roadmap planner are excluded from assessment.

---

## 🧩 System Architecture

```text
                    ┌───────────────────────┐
                    │       User            │
                    └───────────┬───────────┘
                                │
                                ▼
                    ┌───────────────────────┐
                    │   Frontend            │
                    │ HTML / CSS / JS       │
                    └───────────┬───────────┘
                                │ HTTPS API
                                ▼
                    ┌───────────────────────┐
                    │   FastAPI Backend     │
                    └─────┬─────┬─────┬─────┘
                          │     │     │
              ┌───────────┘     │     └────────────┐
              ▼                 ▼                  ▼
        ┌──────────┐      ┌──────────┐      ┌──────────┐
        │ Gemini   │      │ GitHub   │      │ SQLite   │
        │   API    │      │   API    │      │ Database │
        └──────────┘      └──────────┘      └──────────┘
```

---

## 🛠️ Tech Stack

### Frontend

- HTML5
- CSS3
- Vanilla JavaScript
- Modular JavaScript architecture
- Runtime API configuration

### Backend

- Python
- FastAPI
- Pydantic
- Uvicorn
- HTTPX

### AI

- Google Gemini API
- Structured JSON generation
- Dynamic roadmap planning
- AI-assisted skill canonicalization
- Resource and quiz generation
- Semantic project evaluation

### Database

- SQLite
- WAL mode
- Persistent roadmap and progress storage
- Resource caching
- Skill canonicalization caching

### External Integration

- GitHub API
- GitHub repository analysis

### Deployment

- Render Static Site — Frontend
- Render Web Service — FastAPI Backend

---

## 🔐 Production & Reliability Features

SkillPath includes:

- Session-based API authentication
- Server-side rate limiting
- Production CORS restrictions
- Environment-based secret management
- Gemini quota-aware error handling
- Structured API errors
- Request timeout handling
- Lazy AI generation
- AI request deduplication
- SQLite health monitoring
- Graceful external API failure handling
- Single-worker deployment safeguards

---

## ⚡ AI Request Optimization

The initial roadmap flow is designed to minimize unnecessary AI usage.

Typical initial generation:

```text
1 Gemini call → Roadmap + Scope Plan

1 Gemini call → Week 1 Resources
```

Additional resources and quizzes are generated lazily as the learner progresses.

This prevents locked weeks from unnecessarily consuming AI quota.

---

## 🧪 Testing & Evaluation

The project contains automated backend tests covering:

- Roadmap validation
- Dynamic skill handling
- Duration-aware planning
- Learning-budget calculations
- Database compatibility
- Resource pipeline behavior
- Scope alignment
- Production security
- API rate limiting
- Gemini error handling

The current backend test suite contains **22 passing tests**.

SkillPath also includes an offline roadmap evaluation framework for testing:

- Duration compliance
- Duplicate-topic detection
- Prerequisite ordering
- Scope realism
- Personalization
- Time sensitivity
- Project alignment
- Unknown-skill robustness
- 4 vs 5 vs 6-week roadmap comparisons

Live AI quality metrics are intentionally kept separate from deterministic offline metrics.

---

## 🧠 Example Personalization

Two users requesting the same learning goal may receive significantly different roadmaps.

### Beginner

```text
Goal: Computer Science & Engineering
Current Skills: None

Week 1 → Computational Foundations & Algorithms
Week 2 → Systems Programming & Architecture
Week 3 → Data Modeling & Scalability
Week 4 → Distributed Engineering & Software Practices
```

### Experienced Learner

If the learner already knows many foundational technologies, SkillPath can skip known fundamentals and allocate the available learning budget toward deeper topics such as distributed systems, cloud-native engineering, performance, and advanced integration.

---

## 📂 Project Structure

```text
skillpath-ai/
│
├── frontend/
│   ├── index.html
│   ├── style.css
│   ├── script.js
│   ├── config.js
│   │
│   ├── assets/
│   └── js/
│       ├── components/
│       ├── data/
│       ├── services/
│       └── utils/
│
├── backend/
│   ├── main.py
│   ├── database.py
│   ├── requirements.txt
│   │
│   ├── models/
│   ├── routers/
│   ├── services/
│   ├── evals/
│   └── tests/
│
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── API.md
│   ├── DATABASE.md
│   ├── AI_PIPELINE.md
│   ├── DEPLOYMENT.md
│   └── RESUME_INTERVIEW_BRIEF.md
│
├── .gitignore
└── README.md
```

---

## 🚀 Running Locally

### Backend

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Backend health check:

```text
http://127.0.0.1:8000/health
```

### Frontend

```bash
cd frontend
python -m http.server 3000
```

Open:

```text
http://127.0.0.1:3000
```

---

## 🔑 Environment Configuration

Create a local `.env` inside `backend/` with the required configuration.

Example:

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=your_supported_gemini_model
GITHUB_TOKEN=your_github_token
```

Never commit real API keys or production secrets.

Production additionally supports environment-based configuration for CORS, session security, and persistent database paths.

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for deployment details.

---

## 📘 Technical Documentation

Detailed engineering documentation is available under [`docs/`](docs/):

- **PRD** — Product requirements and user flows
- **Architecture** — Frontend/backend architecture and request flows
- **API** — FastAPI endpoint contracts
- **Database** — SQLite schema and persistence model
- **AI Pipeline** — Gemini generation and optimization architecture
- **Deployment** — Production configuration and deployment
- **Resume & Interview Brief** — Engineering decisions and interview preparation

---

## ⚠️ Current Limitations

- Gemini API usage is subject to provider quota/rate limits.
- Render's free backend tier may introduce a cold-start delay after inactivity.
- Current SQLite/in-memory architecture is designed for a single-worker portfolio/demo deployment.
- Large-scale production deployment would require migration toward infrastructure such as PostgreSQL, distributed caching, and durable background workers.
- Live AI quality evaluation across large roadmap datasets is not yet automated.

---

## 🔮 Future Improvements

For larger-scale production usage:

- PostgreSQL persistence
- Redis caching and distributed rate limiting
- Durable background job queue
- Multi-worker backend deployment
- Prompt/version registry
- Large-scale roadmap quality evaluation
- Human curriculum-review calibration
- A/B testing across AI models/prompts
- Production telemetry and observability
- Custom domain and always-on backend hosting

---

## 💡 Engineering Philosophy

SkillPath does not assume that selecting a short duration means mastering an entire field.

Instead:

> **Duration defines the learning budget. The planner dynamically determines the best achievable outcome within that budget.**

This allows the same architecture to support arbitrary learning goals without maintaining hardcoded curricula for every possible domain.

---

## 👤 Author

**Divyanshu Kumar**

Built as a full-stack AI engineering project focused on personalized learning, adaptive curriculum planning, AI reliability, and practical skill verification.
